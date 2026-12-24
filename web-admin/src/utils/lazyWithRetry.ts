import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const CHUNK_RELOAD_KEY = 'skytrack.admin.chunkReloadAt';
const CHUNK_RELOAD_WINDOW_MS = 15_000;

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /unable to preload css/i,
  /loading chunk [\d\w-]+ failed/i,
  /chunkloaderror/i,
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name = error instanceof Error ? error.name : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String(error);
  return (
    name === 'ChunkLoadError' ||
    CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(message))
  );
}

export function tryReloadForChunkError(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  reload: () => void = () => window.location.reload(),
  now: number = Date.now(),
): boolean {
  try {
    const previous = Number(storage?.getItem(CHUNK_RELOAD_KEY) ?? '0');
    if (Number.isFinite(previous) && previous > 0 && now - previous < CHUNK_RELOAD_WINDOW_MS) {
      return false;
    }
    storage?.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // Ignore storage errors and still attempt a reload once via normal navigation.
  }
  reload();
  return true;
}

export function lazyWithRetry<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await loader();
    } catch (error) {
      if (isChunkLoadError(error) && tryReloadForChunkError()) {
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });
}
