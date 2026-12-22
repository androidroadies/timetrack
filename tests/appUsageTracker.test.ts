import { expect, it } from 'vitest';
import { normalizeBrowserAddress } from '../src/main/input/appUsageTracker';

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
