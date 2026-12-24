/**
 * Electron passes only an error's message between processes, so the HTTP status travels inside it.
 * Status 0 means the request never reached the server (offline, timeout).
 */
export function encodeChatError(status: number, message: string): string {
  return `[chat-${status}] ${message}`;
}

export function parseChatError(err: unknown, fallback = 'Chat request failed'): { status: number | null; message: string } {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const text = raw.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(?:[A-Za-z]*Error:\s*)+/, '');
  const match = /^\[chat-(\d+)\]\s*([\s\S]*)$/.exec(text);
  if (match) return { status: Number(match[1]), message: match[2] || fallback };
  return { status: null, message: text || fallback };
}

/** Worth sending again unchanged: no connection, rate limit, or a server-side failure. Policy errors are final. */
export function isRetryableChatStatus(status: number | null): boolean {
  return status === null || status === 0 || status === 408 || status === 429 || status >= 500;
}
