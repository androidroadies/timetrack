import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ChatTransferProgress, ChatUploadRequest } from '@shared/chat';
import { encodeChatError, isRetryableChatStatus, parseChatError } from '@shared/chatErrors';

export const MAX_CHAT_TRANSFER_BYTES = 100 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
const STALL_TIMEOUT_MS = 45_000;
const RETRY_DELAYS_MS = [1000, 3000];

type ChatRequest = <T>(operation: string, payload: Record<string, unknown>) => Promise<T>;
type Notify = (progress: ChatTransferProgress) => void;

/** PUTs the file in chunks and reports bytes the socket has actually accepted. Resolves with the HTTP status. */
export function putFile(
  url: string, contentType: string, data: Buffer, signal: AbortSignal, onProgress: (sent: number) => void,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = (target.protocol === 'http:' ? http : https).request(target, {
      method: 'PUT',
      headers: { 'Content-Type': contentType, 'Content-Length': data.length, 'x-upsert': 'false', 'cache-control': 'max-age=3600' },
      signal,
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
      res.on('error', reject);
    });
    req.setTimeout(STALL_TIMEOUT_MS, () => req.destroy(new Error('Upload stalled')));
    req.on('error', reject);
    let offset = 0;
    const writeNext = (err?: Error | null) => {
      if (err || req.destroyed) return;
      onProgress(offset);
      if (offset >= data.length) {
        req.end();
        return;
      }
      const chunk = data.subarray(offset, offset + CHUNK_BYTES);
      offset += chunk.length;
      req.write(chunk, writeNext);
    };
    writeNext();
  });
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(new Error('Cancelled')); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

/** Runs chat uploads and downloads outside the window, so they continue while the user does something else. */
export class ChatTransferService {
  private readonly active = new Map<string, AbortController>();

  constructor(private readonly deps: {
    chat: ChatRequest;
    isAllowedUrl: (url: string) => boolean;
    notify: Notify;
    retryDelaysMs?: number[];
  }) {}

  cancel(id: string): void {
    this.active.get(id)?.abort();
  }

  cancelAll(): void {
    for (const controller of this.active.values()) controller.abort();
  }

  private begin(id: string): AbortController {
    if (this.active.has(id)) throw new Error(encodeChatError(409, 'This transfer is already running.'));
    const controller = new AbortController();
    this.active.set(id, controller);
    return controller;
  }

  private progress(id: string, total: number) {
    let lastPercent = -1;
    return (loaded: number) => {
      const percent = total > 0 ? Math.min(100, Math.floor((loaded / total) * 100)) : 0;
      if (percent === lastPercent) return;
      lastPercent = percent;
      this.deps.notify({ id, percent });
    };
  }

  private async withRetry<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    const delays = this.deps.retryDelaysMs ?? RETRY_DELAYS_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        return await run();
      } catch (err) {
        if (signal.aborted || attempt >= delays.length || !isRetryableChatStatus(parseChatError(err).status)) throw err;
        await wait(delays[attempt]!, signal);
      }
    }
  }

  async upload(id: string, request: ChatUploadRequest, data: Buffer): Promise<{ cancelled: boolean; message?: unknown }> {
    if (data.length <= 0 || data.length > MAX_CHAT_TRANSFER_BYTES) {
      throw new Error(encodeChatError(413, 'This file is empty or too large to send.'));
    }
    const { signal } = this.begin(id);
    const { conversationId, clientMessageId } = request;
    let uploadId: string | null = null;
    try {
      const started = await this.withRetry(signal, () =>
        this.deps.chat<{ uploadId?: string; uploadUrl?: string; contentType?: string; idempotent?: boolean; message?: unknown }>(
          'create_upload', { ...request, fileSize: data.length },
        ));
      if (started.idempotent) return { cancelled: false, message: started.message };
      if (!started.uploadId || !started.uploadUrl) throw new Error(encodeChatError(502, 'Could not start the upload.'));
      uploadId = started.uploadId;
      const uploadUrl = started.uploadUrl;
      if (!this.deps.isAllowedUrl(uploadUrl)) throw new Error(encodeChatError(400, 'Blocked upload URL outside configured storage origin.'));
      if (signal.aborted) throw new Error('Cancelled');

      const report = this.progress(id, data.length);
      let attempt = 0;
      await this.withRetry(signal, async () => {
        attempt += 1;
        let status: number;
        try {
          status = await putFile(uploadUrl, request.mimeType, data, signal, report);
        } catch {
          throw new Error(encodeChatError(0, 'The connection was lost while uploading.'));
        }
        // A retry can find that the previous attempt had already stored the file
        if ((status === 409 || status === 400) && attempt > 1) return;
        if (status < 200 || status >= 300) throw new Error(encodeChatError(status, 'The file could not be stored.'));
      });
      // Safe to repeat: the server returns the same message for the same client message ID
      const done = await this.withRetry(signal, () =>
        this.deps.chat<{ message?: unknown }>('complete_upload', { uploadId, conversationId, clientMessageId }));
      uploadId = null;
      return { cancelled: false, message: done.message };
    } catch (err) {
      if (uploadId) void this.deps.chat('cancel_upload', { uploadId }).catch(() => undefined);
      if (signal.aborted) return { cancelled: true };
      throw err;
    } finally {
      this.active.delete(id);
    }
  }

  /** Downloads next to the chosen file and renames at the end, so a failure never damages an existing file. */
  async download(id: string, url: string, filePath: string, expectedSize?: number): Promise<{ cancelled: boolean }> {
    const controller = this.begin(id);
    const partial = `${filePath}.${randomUUID().slice(0, 8)}.part`;
    let stall: NodeJS.Timeout | undefined;
    let stalled = false;
    const touch = () => {
      clearTimeout(stall);
      stall = setTimeout(() => { stalled = true; controller.abort(); }, STALL_TIMEOUT_MS);
    };
    try {
      touch();
      const res = await fetch(url, { redirect: 'error', signal: controller.signal });
      if (!res.ok || !res.body) throw new Error('Failed to download attachment.');
      const total = Number(res.headers.get('content-length') || expectedSize || 0);
      if (total > MAX_CHAT_TRANSFER_BYTES) throw new Error('Attachment exceeds maximum allowed download size.');
      const report = this.progress(id, total);
      let received = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length;
          if (received > MAX_CHAT_TRANSFER_BYTES) return done(new Error('Attachment exceeds maximum allowed download size.'));
          touch();
          report(received);
          done(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream),
        meter,
        fs.createWriteStream(partial, { flags: 'wx' }),
        { signal: controller.signal },
      );
      if (total > 0 && received !== total) throw new Error('The download was incomplete. Please try again.');
      await fs.promises.rename(partial, filePath);
      return { cancelled: false };
    } catch (err) {
      await fs.promises.unlink(partial).catch(() => undefined);
      if (stalled) throw new Error('The download stalled. Please try again.');
      if (controller.signal.aborted) return { cancelled: true };
      throw err;
    } finally {
      clearTimeout(stall);
      this.active.delete(id);
    }
  }
}
