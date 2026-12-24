import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { atomicWriteJson, readJsonFile } from '../storage/atomicFs';

export type MouseAuditEvent = { minute: string; timestamp: string };

export class WindowsMouseAudit {
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending: MouseAuditEvent[] = [];
  private writes: Promise<void> = Promise.resolve();
  private file: string | null = null;
  private lastMinute: string | null = null;
  private retryAfter = 0;

  async load(directory: string) {
    await this.writes.catch(() => undefined);
    this.file = path.join(directory, 'pending-mouse-audit.json');
    this.pending = (await readJsonFile<MouseAuditEvent[]>(this.file)) ?? [];
    this.lastMinute = this.pending.at(-1)?.minute ?? null;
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
      if (this.child !== child || line.trim() !== 'injected') return;
      const timestamp = new Date().toISOString();
      const minute = timestamp.slice(0, 16);
      if (this.lastMinute === minute) return;
      this.lastMinute = minute;
      this.pending.push({ minute, timestamp });
      if (this.pending.length > 240) this.pending.splice(0, this.pending.length - 240);
      void this.persist();
    });
    child.stderr.resume();
    const closed = () => {
      lines.close();
      if (this.child === child) {
        this.child = null;
        this.retryAfter = Date.now() + 60000;
        console.warn('Windows mouse input monitoring stopped or could not start.');
      }
    };
    child.once('error', closed);
    child.once('exit', closed);
    child.stdin.on('error', () => undefined);
  }

  stop() {
    const child = this.child;
    this.child = null;
    if (child) {
      child.stdin.end();
      child.kill();
    }
  }

  snapshot() { return this.pending.slice(0, 120); }

  async acknowledge(events: MouseAuditEvent[]) {
    const minutes = new Set(events.map(event => event.minute));
    this.pending = this.pending.filter(event => !minutes.has(event.minute));
    await this.persist();
  }

  private persist() {
    const file = this.file;
    const data = [...this.pending];
    if (!file) return this.writes;
    this.writes = this.writes.catch(() => undefined).then(() => atomicWriteJson(file, data));
    // Keep the queue usable if a disk write fails.
    void this.writes.catch(() => console.warn('Could not save mouse audit events.'));
    return this.writes;
  }
}
