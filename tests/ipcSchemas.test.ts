import { describe, expect, it } from 'vitest';
import {
  adminGalleryQuerySchema,
  globalSettingsPatchSchema,
  oauthClientConfigInputSchema,
  upsertApprovedUserInputSchema,
} from '../src/shared/schemas';
import {
  isAllowedAppNavigationUrl,
  isAllowedExternalUrl,
} from '../src/main/security/urlValidator';

describe('IPC Validation & URL Security Guards', () => {
  it('validates OAuth, user upsert, settings, and gallery query IPC inputs strictly', () => {
    expect(
      oauthClientConfigInputSchema.safeParse({
        clientId: '1234567890-abc.apps.googleusercontent.com',
        rootFolderId: '18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM',
      }).success,
    ).toBe(true);

    expect(
      oauthClientConfigInputSchema.safeParse({
        clientId: 'short',
        rootFolderId: '../evil',
      }).success,
    ).toBe(false);

    expect(
      globalSettingsPatchSchema.safeParse({
        screenshot_interval_seconds: 5, // too small (< 30)
      }).success,
    ).toBe(false);

    expect(
      globalSettingsPatchSchema.safeParse({
        screenshot_interval_seconds: 300,
        timezone: 'Invalid/Zone',
      }).success,
    ).toBe(false);

    const parsedUser = upsertApprovedUserInputSchema.parse({
      user_id: 'EMP001',
      name: 'John',
      email: 'JOHN@Example.com',
      role: 'employee',
      status: 'active',
    });
    expect(parsedUser.email).toBe('john@example.com');

    expect(
      adminGalleryQuerySchema.safeParse({
        userId: 'EMP001',
        date: '2026-12-15',
        startTime: '09:00',
        endTime: '18:00',
      }).success,
    ).toBe(true);
  });

  it('allows only Google Drive / Accounts external URLs and safe app origins', () => {
    expect(
      isAllowedExternalUrl(
        'https://drive.google.com/drive/folders/18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM',
      ),
    ).toBe(true);
    expect(isAllowedExternalUrl('https://accounts.google.com/o/oauth2/v2/auth')).toBe(true);
    expect(isAllowedExternalUrl('https://evil.example.com/phish')).toBe(false);
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('file:///C:/Windows/System32/cmd.exe')).toBe(false);

    expect(isAllowedAppNavigationUrl('file:///app/dist/renderer/index.html')).toBe(true);
    expect(
      isAllowedAppNavigationUrl('http://localhost:5173/index.html', 'http://localhost:5173'),
    ).toBe(true);
    expect(
      isAllowedAppNavigationUrl('https://evil.com', 'http://localhost:5173'),
    ).toBe(false);
  });
});
