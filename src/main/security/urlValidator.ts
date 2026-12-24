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

function normalizeFilePathname(pathname: string): string {
  const decoded = decodeURIComponent(pathname).replace(/\\/g, '/');
  return process.platform === 'win32' ? decoded.toLowerCase() : decoded;
}

export function isAllowedAppNavigationUrl(
  rawUrl: string,
  devServerUrl?: string,
  allowedFileUrl?: string,
): boolean {
  try {
    const target = new URL(rawUrl);
    if (target.protocol === 'file:') {
      if (allowedFileUrl) {
        const allowed = new URL(allowedFileUrl);
        return (
          allowed.protocol === 'file:' &&
          normalizeFilePathname(target.pathname) === normalizeFilePathname(allowed.pathname)
        );
      }
      return normalizeFilePathname(target.pathname).endsWith('/renderer/index.html');
    }
    if (devServerUrl) {
      const allowedDev = new URL(devServerUrl);
      return target.origin === allowedDev.origin;
    }
    return false;
  } catch {
    return false;
  }
}

export function isAllowedSupabaseStorageUrl(rawUrl: string, supabaseBaseUrl: string): boolean {
  try {
    const target = new URL(rawUrl);
    const base = new URL(supabaseBaseUrl);
    // Plain HTTP only when the configured backend itself is a local development server on this computer
    const localDevelopment = base.protocol === 'http:' && (base.hostname === 'localhost' || base.hostname === '127.0.0.1');
    return (
      (target.protocol === 'https:' || localDevelopment) &&
      target.origin === base.origin &&
      target.pathname.startsWith('/storage/v1/')
    );
  } catch {
    return false;
  }
}
