import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isChunkLoadError, tryReloadForChunkError } from '../web-admin/src/utils/lazyWithRetry';

describe('admin chunk load recovery and Pages asset consistency', () => {
  it('recognizes dynamic import and CSS preload failures across browsers', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://example.com/SettingsPage.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module: https://example.com/SettingsPage.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for https://example.com/index.css'))).toBe(true);
    expect(isChunkLoadError(new Error('Regular application error'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it('reloads once on chunk error and suppresses reload loops within the cooldown window', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
    };
    const reload = vi.fn();

    expect(tryReloadForChunkError(storage, reload, 100_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    // Within 15s cooldown: do not loop
    expect(tryReloadForChunkError(storage, reload, 105_000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // After 15s cooldown: allow recovery again
    expect(tryReloadForChunkError(storage, reload, 120_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('keeps root index.html, admin/index.html, and admin-site/assets aligned', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const rootHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const adminHtml = fs.readFileSync(path.join(root, 'admin', 'index.html'), 'utf8');

    const rootMatches = [...rootHtml.matchAll(/\.\/admin-site\/assets\/([^"']+)/g)].map(m => m[1]);
    const adminMatches = [...adminHtml.matchAll(/\.\.\/admin-site\/assets\/([^"']+)/g)].map(m => m[1]);

    expect(rootMatches.length).toBeGreaterThanOrEqual(2);
    expect(adminMatches).toEqual(rootMatches);
    for (const file of rootMatches) {
      expect(fs.existsSync(path.join(root, 'admin-site', 'assets', file))).toBe(true);
    }
  });
});
