import { expect, it } from 'vitest';
import { browserBlockPatterns, normalizeBlockedUrls } from '../supabase/functions/_shared/blockedUrls';

it('normalizes duplicates and builds domain and exact-host path rules', () => {
  const rules = normalizeBlockedUrls([' Example.com ', 'example.com/', 'https://EXAMPLE.org/games/']);
  expect(rules).toEqual(['example.com', 'https://example.org/games/']);
  expect(browserBlockPatterns(rules)).toEqual({
    chromium: ['example.com', 'https://.example.org/games/'],
    firefox: ['*://*.example.com/*', 'https://example.org/games/*'],
  });
});

it.each(['*', 'example.com/games', 'https://example.com:8443/', 'https://example.com/?q=games',
  'https://user@example.com', 'file:///C:/file', 'https://example.com/*'])('rejects unsupported rule %s', rule => {
  expect(() => normalizeBlockedUrls([rule])).toThrow();
});
