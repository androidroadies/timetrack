const ALLOWED_HTTPS_HOSTS = new Set([
  'drive.google.com',
  'docs.google.com',
  'accounts.google.com',
  'support.google.com',
]);

export function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') {
      return ALLOWED_HTTPS_HOSTS.has(parsed.hostname.toLowerCase());
    }
    if (
      process.platform === 'darwin' &&
      rawUrl === 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isAllowedAppNavigationUrl(rawUrl: string, devServerUrl?: string): boolean {
  try {
    if (rawUrl.startsWith('file://')) {
      return true;
    }
    if (devServerUrl) {
      const target = new URL(rawUrl);
      const allowedDev = new URL(devServerUrl);
      return target.origin === allowedDev.origin;
    }
    return false;
  } catch {
    return false;
  }
}
