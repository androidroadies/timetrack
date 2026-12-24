import { expect, it } from 'vitest';
import { AppUsageTracker, normalizeBrowserAddress } from '../src/main/input/appUsageTracker';

it.each([
  ['example.com/projects/42?token=secret#details', 'https://example.com/projects/42'],
  ['http://localhost:5174/reports', 'http://localhost:5174/reports'],
  ['https://example.com/', 'https://example.com/'],
])('stores the web address from %s without query or fragment', (input, expected) => {
  expect(normalizeBrowserAddress(input)).toBe(expected);
});

it.each([
  'Search Google or type a URL',
  'Report example.com - Google Chrome',
  'chrome://settings',
  'about:blank',
  'https://user:secret@example.com/',
])('does not store %s as a website visit', input => {
  expect(normalizeBrowserAddress(input)).toBeNull();
});

it('aggregates streamed foreground samples in 5-minute buckets and ignores invalid lines', () => {
  const tracker = new AppUsageTracker();
  const baseMs = Date.parse('2026-01-15T10:00:10.000Z');
  tracker.recordRawLine('not-json', baseMs);
  tracker.recordRawLine(JSON.stringify({ appName: 'chrome', windowTitle: 'Docs', address: 'https://example.com/docs?q=1' }), baseMs);
  tracker.recordRawLine(JSON.stringify({ appName: 'chrome', windowTitle: 'Docs', address: 'https://example.com/docs?q=2' }), baseMs + 5000);
  tracker.recordRawLine(JSON.stringify({ appName: 'Code', windowTitle: 'index.ts', address: null }), baseMs + 10000);

  const entries = tracker.snapshot();
  expect(entries).toHaveLength(2);
  const chrome = entries.find((e) => e.appName === 'chrome');
  const code = entries.find((e) => e.appName === 'Code');
  expect(chrome).toMatchObject({
    windowStart: '2026-01-15T10:00:00.000Z',
    windowEnd: '2026-01-15T10:05:00.000Z',
    url: 'https://example.com/docs',
    durationSeconds: 10,
  });
  expect(code).toMatchObject({
    windowTitle: 'index.ts',
    url: null,
    durationSeconds: 5,
  });

  tracker.acknowledge(entries);
  expect(tracker.snapshot()).toHaveLength(0);
});
