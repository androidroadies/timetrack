import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { atomicWriteJson, readJsonFile } from '../storage/atomicFs';

export type UsbAuditEvent = {
  eventType: 'connected' | 'disconnected';
  driveLetter: string;
  volumeLabel: string;
  serialNumber: string;
  sizeBytes: number;
  timestamp: string;
};

export class WindowsUsbAudit {
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending: UsbAuditEvent[] = [];
  private writes: Promise<void> = Promise.resolve();
  private file: string | null = null;
  private retryAfter = 0;

  async load(directory: string) {
    await this.writes.catch(() => undefined);
    this.file = path.join(directory, 'pending-usb-audit.json');
    this.pending = (await readJsonFile<UsbAuditEvent[]>(this.file)) ?? [];
  }

  start(script: string) {
    if (process.platform !== 'win32' || this.child || !this.file || Date.now() < this.retryAfter) return;
    const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
      windowsHide: true, stdio: 'pipe',
    });
    this.child = child;
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      if (this.child !== child) return;
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      try {
        const parsed = JSON.parse(trimmed) as Partial<UsbAuditEvent>;
        if (parsed.eventType !== 'connected' && parsed.eventType !== 'disconnected') return;
        const event: UsbAuditEvent = {
          eventType: parsed.eventType,
          driveLetter: typeof parsed.driveLetter === 'string' ? parsed.driveLetter : '',
          volumeLabel: typeof parsed.volumeLabel === 'string' ? parsed.volumeLabel : 'USB Drive',
          serialNumber: typeof parsed.serialNumber === 'string' ? parsed.serialNumber : '',
          sizeBytes: typeof parsed.sizeBytes === 'number' && Number.isFinite(parsed.sizeBytes) ? parsed.sizeBytes : 0,
          timestamp: typeof parsed.timestamp === 'string' && Number.isFinite(Date.parse(parsed.timestamp))
            ? new Date(parsed.timestamp).toISOString()
            : new Date().toISOString(),
        };
        this.pending.push(event);
        if (this.pending.length > 240) this.pending.splice(0, this.pending.length - 240);
        this.persist();
      } catch {
        // Ignore malformed lines from PowerShell stdout.
      }
    });
    child.stderr.resume();
    child.stdin.on('error', () => undefined);
    child.once('error', () => {
      lines.close();
      if (this.child === child) this.child = null;
      this.retryAfter = Date.now() + 60_000;
    });
    child.once('exit', () => {
      lines.close();
      if (this.child === child) {
        this.child = null;
        this.retryAfter = Date.now() + 15_000;
        console.warn('Windows USB storage monitoring stopped or could not start.');
      }
    });
  }

  stop() {
    const child = this.child;
    this.child = null;
    if (child) {
      try {
        child.stdin.end();
      } catch {
        // Ignore broken pipe errors during shutdown.
      }
      if (!child.killed) child.kill();
    }
  }

  snapshot(): UsbAuditEvent[] {
    return this.pending.slice(0, 120);
  }

  async acknowledge(events: UsbAuditEvent[]) {
    if (!events.length) return;
    const keys = new Set(events.map(e => `${e.timestamp}|${e.eventType}|${e.driveLetter}|${e.serialNumber}`));
    this.pending = this.pending.filter(e => !keys.has(`${e.timestamp}|${e.eventType}|${e.driveLetter}|${e.serialNumber}`));
    await this.persist();
  }

  private persist() {
    if (!this.file) return Promise.resolve();
    const target = this.file;
    const data = [...this.pending];
    const next = this.writes.then(() => atomicWriteJson(target, data), () => atomicWriteJson(target, data));
    this.writes = next.catch(() => undefined);
    return next;
  }
}
