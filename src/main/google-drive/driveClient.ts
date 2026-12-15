import crypto from 'node:crypto';
import { GOOGLE_DRIVE_API_BASE, GOOGLE_DRIVE_UPLOAD_BASE } from '@shared/constants';
import type { DrivePermissionPrincipal } from '@shared/types';
import { AuthRevokedError, NetworkUnavailableError, type FetchLike } from '../auth/oauthService';

export class DriveNotFoundError extends Error {
  constructor(message = 'Google Drive resource not found or inaccessible') {
    super(message);
    this.name = 'DriveNotFoundError';
  }
}

export class DrivePermissionError extends Error {
  constructor(message = 'Insufficient Google Drive permissions') {
    super(message);
    this.name = 'DrivePermissionError';
  }
}

export interface DriveFileCapabilities {
  canEdit?: boolean;
  canAddChildren?: boolean;
  canShare?: boolean;
  canDelete?: boolean;
}

export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  trashed?: boolean;
  modifiedTime?: string;
  createdTime?: string;
  size?: string;
  webViewLink?: string;
  appProperties?: Record<string, string>;
  capabilities?: DriveFileCapabilities;
  ownedByMe?: boolean;
  shared?: boolean;
  permissions?: DrivePermissionPrincipal[];
}

export interface TokenProvider {
  getValidAccessToken(forceRefresh?: boolean): Promise<string>;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function isNetworkErr(err: unknown): boolean {
  if (err instanceof NetworkUnavailableError) return true;
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  const code = (err as NodeJS.ErrnoException & { cause?: { code?: string } }).cause?.code ?? '';
  return (
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('enotfound') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    ['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNRESET'].includes(code)
  );
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';

export class GoogleDriveClient {
  private readonly tokenProvider: TokenProvider;
  private readonly fetchImpl: FetchLike;

  constructor(tokenProvider: TokenProvider, fetchImpl: FetchLike = fetch) {
    this.tokenProvider = tokenProvider;
    this.fetchImpl = fetchImpl;
  }

  private async request(
    url: string,
    init: RequestInit = {},
    retryAuth = true,
    attempt = 0,
  ): Promise<Response> {
    const token = await this.tokenProvider.getValidAccessToken(false);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);

    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, headers });
    } catch (err) {
      if (isNetworkErr(err)) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          return this.request(url, init, retryAuth, attempt + 1);
        }
        throw new NetworkUnavailableError();
      }
      throw err;
    }

    if (res.status === 401 && retryAuth) {
      // Force refresh once and retry
      try {
        const refreshedToken = await this.tokenProvider.getValidAccessToken(true);
        const retryHeaders = new Headers(init.headers);
        retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
        res = await this.fetchImpl(url, { ...init, headers: retryHeaders });
      } catch (err) {
        if (err instanceof AuthRevokedError || err instanceof NetworkUnavailableError) throw err;
        throw new AuthRevokedError();
      }
    }

    if (res.status === 401) {
      throw new AuthRevokedError();
    }

    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const jitter = Math.floor(Math.random() * 250);
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt + jitter));
      return this.request(url, init, retryAuth, attempt + 1);
    }

    if (res.status >= 500) {
      throw new NetworkUnavailableError(`Google Drive service temporarily unavailable (${res.status})`);
    }

    if (res.status === 404) {
      throw new DriveNotFoundError();
    }

    if (res.status === 403) {
      const text = await res.text().catch(() => '');
      throw new DrivePermissionError(text || 'Google Drive denied permission for this operation.');
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Drive API error (${res.status}): ${text}`);
    }

    return res;
  }

  async getFile(
    fileId: string,
    fields = 'id,name,mimeType,parents,trashed,modifiedTime,createdTime,size,webViewLink,appProperties,capabilities,ownedByMe,shared',
  ): Promise<DriveFileMetadata> {
    const url = new URL(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set('fields', fields);
    url.searchParams.set('supportsAllDrives', 'true');
    const res = await this.request(url.toString());
    return (await res.json()) as DriveFileMetadata;
  }

  async listFiles(params: {
    q: string;
    fields?: string;
    pageSize?: number;
    pageToken?: string;
    orderBy?: string;
  }): Promise<{ files: DriveFileMetadata[]; nextPageToken?: string }> {
    const url = new URL(`${GOOGLE_DRIVE_API_BASE}/files`);
    url.searchParams.set('q', params.q);
    url.searchParams.set(
      'fields',
      params.fields ??
        'nextPageToken,files(id,name,mimeType,parents,trashed,modifiedTime,createdTime,size,webViewLink,appProperties,capabilities,ownedByMe,shared)',
    );
    url.searchParams.set('pageSize', String(params.pageSize ?? 100));
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set('includeItemsFromAllDrives', 'true');
    if (params.pageToken) url.searchParams.set('pageToken', params.pageToken);
    if (params.orderBy) url.searchParams.set('orderBy', params.orderBy);

    const res = await this.request(url.toString());
    return (await res.json()) as { files: DriveFileMetadata[]; nextPageToken?: string };
  }

  async listAllFiles(params: {
    q: string;
    fields?: string;
    orderBy?: string;
  }): Promise<DriveFileMetadata[]> {
    const results: DriveFileMetadata[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.listFiles({
        q: params.q,
        fields: params.fields,
        orderBy: params.orderBy,
        pageSize: 200,
        pageToken,
      });
      results.push(...page.files);
      pageToken = page.nextPageToken;
    } while (pageToken);
    return results;
  }

  async findChildFolderByName(parentId: string, name: string): Promise<DriveFileMetadata | null> {
    const q = `'${escapeDriveQueryValue(parentId)}' in parents and name = '${escapeDriveQueryValue(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`;
    const res = await this.listFiles({ q, pageSize: 10, orderBy: 'createdTime asc' });
    return res.files[0] ?? null;
  }

  async findChildFileByName(parentId: string, name: string): Promise<DriveFileMetadata | null> {
    const q = `'${escapeDriveQueryValue(parentId)}' in parents and name = '${escapeDriveQueryValue(name)}' and mimeType != '${FOLDER_MIME}' and trashed = false`;
    const res = await this.listFiles({ q, pageSize: 10, orderBy: 'modifiedTime desc' });
    return res.files[0] ?? null;
  }

  async findChildByAppProperty(
    parentId: string,
    key: string,
    value: string,
    onlyFolders = false,
  ): Promise<DriveFileMetadata | null> {
    const mimeClause = onlyFolders ? ` and mimeType = '${FOLDER_MIME}'` : '';
    const q = `'${escapeDriveQueryValue(parentId)}' in parents and trashed = false${mimeClause} and appProperties has { key='${escapeDriveQueryValue(key)}' and value='${escapeDriveQueryValue(value)}' }`;
    const res = await this.listFiles({ q, pageSize: 10 });
    return res.files[0] ?? null;
  }

  async findSharedFolderByAppProperty(
    key: string,
    value: string,
  ): Promise<DriveFileMetadata | null> {
    const q = `sharedWithMe = true and mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='${escapeDriveQueryValue(key)}' and value='${escapeDriveQueryValue(value)}' }`;
    const res = await this.listFiles({ q, pageSize: 10 });
    return res.files[0] ?? null;
  }

  async findSharedFoldersByName(name: string): Promise<DriveFileMetadata[]> {
    const q = `sharedWithMe = true and mimeType = '${FOLDER_MIME}' and trashed = false and name = '${escapeDriveQueryValue(name)}'`;
    const res = await this.listFiles({ q, pageSize: 25 });
    return res.files;
  }

  async createFolder(params: {
    name: string;
    parentId: string;
    appProperties?: Record<string, string>;
  }): Promise<DriveFileMetadata> {
    const url = new URL(`${GOOGLE_DRIVE_API_BASE}/files`);
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set(
      'fields',
      'id,name,mimeType,parents,webViewLink,appProperties,capabilities',
    );
    const res = await this.request(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: params.name,
        mimeType: FOLDER_MIME,
        parents: [params.parentId],
        ...(params.appProperties ? { appProperties: params.appProperties } : {}),
      }),
    });
    return (await res.json()) as DriveFileMetadata;
  }

  async ensureChildFolder(params: {
    parentId: string;
    name: string;
    appProperties?: Record<string, string>;
  }): Promise<DriveFileMetadata> {
    const existing = await this.findChildFolderByName(params.parentId, params.name);
    if (existing) return existing;
    return this.createFolder(params);
  }

  async downloadJson<T>(fileId: string): Promise<T> {
    const url = new URL(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set('alt', 'media');
    url.searchParams.set('supportsAllDrives', 'true');
    const res = await this.request(url.toString());
    return (await res.json()) as T;
  }

  async downloadBinary(fileId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const url = new URL(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set('alt', 'media');
    url.searchParams.set('supportsAllDrives', 'true');
    const res = await this.request(url.toString());
    const arrayBuf = await res.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuf),
      mimeType: res.headers.get('content-type') || 'image/jpeg',
    };
  }

  async uploadJsonFile(params: {
    parentId: string;
    name: string;
    data: unknown;
    existingFileId?: string;
    appProperties?: Record<string, string>;
  }): Promise<DriveFileMetadata> {
    const jsonString = JSON.stringify(params.data, null, 2);
    return this.uploadMultipart({
      existingFileId: params.existingFileId,
      metadata: params.existingFileId
        ? {
            name: params.name,
            ...(params.appProperties ? { appProperties: params.appProperties } : {}),
          }
        : {
            name: params.name,
            parents: [params.parentId],
            ...(params.appProperties ? { appProperties: params.appProperties } : {}),
          },
      contentType: 'application/json; charset=UTF-8',
      bodyBuffer: Buffer.from(jsonString, 'utf8'),
    });
  }

  async uploadBinaryFile(params: {
    parentId: string;
    name: string;
    mimeType: string;
    buffer: Buffer;
    appProperties?: Record<string, string>;
  }): Promise<DriveFileMetadata> {
    return this.uploadMultipart({
      metadata: {
        name: params.name,
        parents: [params.parentId],
        ...(params.appProperties ? { appProperties: params.appProperties } : {}),
      },
      contentType: params.mimeType,
      bodyBuffer: params.buffer,
    });
  }

  private async uploadMultipart(params: {
    existingFileId?: string;
    metadata: Record<string, unknown>;
    contentType: string;
    bodyBuffer: Buffer;
  }): Promise<DriveFileMetadata> {
    const boundary = `em_${crypto.randomBytes(12).toString('hex')}`;
    const metaPart = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(params.metadata)}\r\n`,
      'utf8',
    );
    const dataHeader = Buffer.from(
      `--${boundary}\r\nContent-Type: ${params.contentType}\r\n\r\n`,
      'utf8',
    );
    const closing = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const multipartBody = Buffer.concat([metaPart, dataHeader, params.bodyBuffer, closing]);

    const endpoint = params.existingFileId
      ? `${GOOGLE_DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(params.existingFileId)}`
      : `${GOOGLE_DRIVE_UPLOAD_BASE}/files`;
    const url = new URL(endpoint);
    url.searchParams.set('uploadType', 'multipart');
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set('fields', 'id,name,mimeType,parents,webViewLink,appProperties,size');

    const res = await this.request(url.toString(), {
      method: params.existingFileId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });
    return (await res.json()) as DriveFileMetadata;
  }

  async listPermissions(fileId: string): Promise<DrivePermissionPrincipal[]> {
    const url = new URL(
      `${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions`,
    );
    url.searchParams.set('fields', 'permissions(id,type,role,emailAddress,displayName)');
    url.searchParams.set('supportsAllDrives', 'true');
    const res = await this.request(url.toString());
    const data = (await res.json()) as { permissions?: DrivePermissionPrincipal[] };
    return data.permissions ?? [];
  }

  async ensureUserPermission(
    fileId: string,
    email: string,
    role: 'reader' | 'writer',
  ): Promise<void> {
    const normalizedEmail = email.toLowerCase();
    const existing = await this.listPermissions(fileId);
    const match = existing.find(
      (p) => p.type === 'user' && p.emailAddress?.toLowerCase() === normalizedEmail,
    );

    if (match) {
      if (match.role === 'owner' || match.role === role) return;
      const updateUrl = new URL(
        `${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(match.id)}`,
      );
      updateUrl.searchParams.set('supportsAllDrives', 'true');
      await this.request(updateUrl.toString(), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      return;
    }

    const createUrl = new URL(
      `${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions`,
    );
    createUrl.searchParams.set('supportsAllDrives', 'true');
    createUrl.searchParams.set('sendNotificationEmail', 'false');
    await this.request(createUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'user',
        role,
        emailAddress: normalizedEmail,
      }),
    });
  }

  async deleteFile(fileId: string): Promise<void> {
    const url = new URL(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set('supportsAllDrives', 'true');
    await this.request(url.toString(), { method: 'DELETE' });
  }
}
