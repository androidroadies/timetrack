import { browserBlockPatterns, normalizeBlockedUrls } from '../../supabase/functions/_shared/blockedUrls';

type PlistValue = string | number | boolean | PlistValue[] | { [key: string]: PlistValue };

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function plist(value: PlistValue): string {
  if (typeof value === 'string') return `<string>${escapeXml(value)}</string>`;
  if (typeof value === 'boolean') return value ? '<true/>' : '<false/>';
  if (typeof value === 'number') return `<integer>${value}</integer>`;
  if (Array.isArray(value)) return `<array>${value.map(plist).join('\n')}</array>`;
  return `<dict>${Object.entries(value).map(([key, item]) => `<key>${escapeXml(key)}</key>${plist(item)}`).join('\n')}</dict>`;
}

async function payloadMetadata(identifier: string, type: string, name: string) {
  // Stable identifiers let MDM replace the profile when the saved blocklist changes.
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identifier))).slice(0, 16);
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x80;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  return {
    PayloadType: type,
    PayloadVersion: 1,
    PayloadIdentifier: identifier,
    PayloadUUID: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toUpperCase(),
    PayloadDisplayName: name,
  };
}

export async function macWebsiteBlockProfile(workspaceId: string, savedRules: string[]): Promise<string> {
  if (!/^[a-z0-9_-]+$/i.test(workspaceId)) throw new Error('Cannot identify the workspace for this profile.');
  const rules = normalizeBlockedUrls(savedRules);
  const { chromium, firefox } = browserBlockPatterns(rules);
  const identifier = `com.timetrack.employeemonitor.website-blocking.${workspaceId}`;
  const settings = {
    'com.google.Chrome': { Forced: [{ mcx_preference_settings: { URLBlocklist: chromium } }] },
    'com.microsoft.Edge': { Forced: [{ mcx_preference_settings: { URLBlocklist: chromium } }] },
    'org.mozilla.firefox': {
      Forced: [{ mcx_preference_settings: { EnterprisePoliciesEnabled: true, WebsiteFilter: { Block: firefox } } }],
    },
  };
  const payloads: PlistValue[] = [{
    ...await payloadMetadata(`${identifier}.browsers`, 'com.apple.ManagedClient.preferences', 'Chrome, Edge and Firefox blocklists'),
    PayloadContent: settings,
  }];
  if (rules.length) {
    const safari = rules.flatMap(rule => {
      if (rule.includes('://')) return [rule];
      const hosts = rule.startsWith('www.') ? [rule] : [rule, `www.${rule}`];
      return hosts.flatMap(host => [`https://${host}/`, `http://${host}/`]);
    });
    payloads.push({
      ...await payloadMetadata(`${identifier}.safari`, 'com.apple.familycontrols.contentfilter', 'Safari website filter'),
      restrictWeb: true,
      useContentFilter: true,
      allowListEnabled: false,
      filterDenyList: [...new Set(safari)],
    });
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${plist({
    ...await payloadMetadata(identifier, 'Configuration', 'Sky Track Website Blocking'),
    PayloadScope: 'System',
    PayloadOrganization: 'Sky Track',
    PayloadDescription: 'Website blocking from the saved Sky Track workspace blocklist.',
    PayloadContent: payloads,
  })}
</plist>
`;
}
