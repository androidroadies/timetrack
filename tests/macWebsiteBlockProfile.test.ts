import { expect, it } from 'vitest';
import { macWebsiteBlockProfile } from '../web-admin/src/macWebsiteBlockProfile';

it('exports the saved blocklist for all four macOS browsers', async () => {
  const profile = await macWebsiteBlockProfile('org_001', ['example.com', 'https://example.org/games&scores/']);
  expect(profile).toContain('<key>PayloadScope</key><string>System</string>');
  expect(profile).toContain('<key>com.google.Chrome</key>');
  expect(profile).toContain('<key>com.microsoft.Edge</key>');
  expect(profile).toContain('<key>org.mozilla.firefox</key>');
  expect(profile).toContain('<key>EnterprisePoliciesEnabled</key><true/>');
  expect(profile).toContain('<string>https://.example.org/games&amp;scores/</string>');
  expect(profile).toContain('<string>*://*.example.com/*</string>');
  expect(profile).toContain('<string>com.apple.familycontrols.contentfilter</string>');
  expect(profile).toContain('<key>filterDenyList</key><array>');
  expect(profile).toContain('<string>http://example.com/</string>');
  expect(profile).toContain('<string>https://www.example.com/</string>');
  expect(profile).toContain('<string>https://example.org/games&amp;scores/</string>');
});

it('replaces the same workspace profile after edits and removes the Safari payload when cleared', async () => {
  const first = await macWebsiteBlockProfile('org_001', ['example.com']);
  const updated = await macWebsiteBlockProfile('org_001', ['other.example.com']);
  const cleared = await macWebsiteBlockProfile('org_001', []);
  const another = await macWebsiteBlockProfile('org_002', ['example.com']);
  const ids = (profile: string) => [...profile.matchAll(/<key>PayloadUUID<\/key><string>(.*?)<\/string>/g)].map(match => match[1]);
  expect(ids(first)).toEqual(ids(updated));
  expect(ids(cleared)).toEqual(ids(first).slice(0, 2));
  expect(ids(another)[0]).not.toBe(ids(first)[0]);
  expect(cleared).not.toContain('com.apple.familycontrols.contentfilter');
});
