export const MAX_BLOCKED_URLS = 40;

const domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeBlockedUrls(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_BLOCKED_URLS) {
    throw new Error(`Enter at most ${MAX_BLOCKED_URLS} blocked sites.`);
  }
  const normalized = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string') throw new Error('Enter a domain or an HTTP(S) URL per line.');
    const rule = entry.trim();
    const parts = /^(https?:\/\/)?([^/:]+)(\/[^\s?#*@\\]*)?$/i.exec(rule);
    const domain = parts?.[2]?.toLowerCase();
    if (rule.length > 300 || !parts || !domain || !domainPattern.test(domain) || domain.length > 253 ||
        (!parts[1] && parts[3] && parts[3] !== '/')) {
      throw new Error('Enter a domain or an HTTP(S) URL without a port, query, fragment, or wildcard.');
    }
    const url = parts[1] ? new URL(rule) : null;
    const canonical = url ? url.origin + url.pathname : domain;
    if (canonical.length > 300) throw new Error('Blocked sites must be 300 characters or fewer.');
    normalized.add(canonical);
  }
  return [...normalized];
}

export function browserBlockPatterns(rules: string[]) {
  const chromium: string[] = [];
  const firefox: string[] = [];
  for (const rule of rules) {
    if (!rule.includes('://')) {
      chromium.push(rule);
      firefox.push(`*://*.${rule}/*`);
      continue;
    }
    const url = new URL(rule);
    chromium.push(`${url.protocol}//.${url.hostname}${url.pathname}`);
    firefox.push(`${url.origin}${url.pathname}*`);
  }
  return { chromium, firefox };
}
