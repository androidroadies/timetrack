import { useEffect, useState } from 'react';
import { Globe, ListPlus, Plus, X } from 'lucide-react';
import type { AlertRuleWebsite, WebsiteMatchType } from '../api';
import { Badge } from './Badge';

interface WebsiteTagInputProps {
  websites: AlertRuleWebsite[];
  onChange: (next: AlertRuleWebsite[]) => void;
  defaultMatchType: WebsiteMatchType;
  onDefaultMatchTypeChange?: (next: WebsiteMatchType) => void;
  placeholder?: string;
  bulkPlaceholder?: string;
  disabled?: boolean;
}

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const MATCH_TYPE_LABELS: Record<WebsiteMatchType, string> = {
  exact_domain: 'Exact domain',
  domain_and_subdomains: 'Domain & subdomains',
  specific_url_path: 'Specific URL path',
};

function normalizeEntry(
  rawUrl: string,
  matchType: WebsiteMatchType,
  websiteName?: string,
): AlertRuleWebsite | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 300) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || !HOST_RE.test(host) || host.length > 253) return null;
    const rawPath = parsed.pathname.replace(/\/+$/, '');
    const hasPath = Boolean(rawPath && rawPath !== '/');
    let effectiveMatch = matchType;
    if (hasPath && matchType === 'domain_and_subdomains') {
      effectiveMatch = 'specific_url_path';
    } else if (matchType === 'specific_url_path' && !hasPath) {
      effectiveMatch = 'domain_and_subdomains';
    }
    const urlPattern = effectiveMatch === 'specific_url_path' ? `${host}${rawPath.toLowerCase()}` : host;
    return {
      website_name: (websiteName?.trim() || host.replace(/^www\./, '')).slice(0, 120),
      url_pattern: urlPattern,
      match_type: effectiveMatch,
    };
  } catch {
    return null;
  }
}

/**
 * Reusable tag-based website URL configuration component supporting single-entry
 * and bulk comma/newline-separated URL addition with match-type selection.
 */
export function WebsiteTagInput({
  websites,
  onChange,
  defaultMatchType,
  onDefaultMatchTypeChange,
  placeholder = 'e.g. facebook.com or linkedin.com/jobs',
  bulkPlaceholder = 'Enter multiple domains or URLs separated by commas or new lines…',
  disabled = false,
}: WebsiteTagInputProps) {
  const [siteName, setSiteName] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [matchType, setMatchType] = useState<WebsiteMatchType>(defaultMatchType);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [inlineError, setInlineError] = useState('');

  useEffect(() => {
    setMatchType(defaultMatchType);
  }, [defaultMatchType]);

  const appendNormalized = (items: AlertRuleWebsite[]) => {
    const seen = new Set(websites.map((w) => `${w.url_pattern}|${w.match_type}`));
    const merged = [...websites];
    for (const item of items) {
      const key = `${item.url_pattern}|${item.match_type}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(item);
      }
    }
    onChange(merged);
  };

  const handleAddSingle = () => {
    setInlineError('');
    if (!urlInput.trim()) return;
    // Allow pasting comma-separated values directly into the single input too
    if (urlInput.includes(',') || urlInput.includes('\n')) {
      const tokens = urlInput.split(/[\r\n,]+/).map((t) => t.trim()).filter(Boolean);
      const valid: AlertRuleWebsite[] = [];
      const invalid: string[] = [];
      for (const token of tokens) {
        const entry = normalizeEntry(token, matchType);
        if (entry) valid.push(entry);
        else invalid.push(token);
      }
      if (valid.length > 0) appendNormalized(valid);
      if (invalid.length > 0) {
        setInlineError(`Skipped invalid URL(s): ${invalid.slice(0, 3).join(', ')}${invalid.length > 3 ? '…' : ''}`);
      } else {
        setUrlInput('');
        setSiteName('');
      }
      return;
    }

    const entry = normalizeEntry(urlInput, matchType, siteName);
    if (!entry) {
      setInlineError('Enter a valid domain or URL (e.g. example.com or example.com/path).');
      return;
    }
    appendNormalized([entry]);
    setUrlInput('');
    setSiteName('');
  };

  const handleAddBulk = () => {
    setInlineError('');
    const tokens = bulkText.split(/[\r\n,]+/).map((t) => t.trim()).filter(Boolean);
    if (tokens.length === 0) return;
    const valid: AlertRuleWebsite[] = [];
    const invalid: string[] = [];
    for (const token of tokens) {
      const entry = normalizeEntry(token, matchType);
      if (entry) valid.push(entry);
      else invalid.push(token);
    }
    if (valid.length > 0) appendNormalized(valid);
    if (invalid.length > 0) {
      setInlineError(`Invalid entries skipped: ${invalid.slice(0, 4).join(', ')}${invalid.length > 4 ? '…' : ''}`);
      setBulkText(invalid.join('\n'));
    } else {
      setBulkText('');
      setBulkMode(false);
    }
  };

  const removeAt = (idx: number) => {
    onChange(websites.filter((_, i) => i !== idx));
  };

  return (
    <div className="flex flex-col gap-[10px]">
      <div className="flex flex-wrap items-center justify-between gap-[8px]">
        <span className="field-label">Websites ({websites.length})</span>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={disabled}
          onClick={() => {
            setBulkMode((prev) => !prev);
            setInlineError('');
          }}
        >
          <ListPlus size={14} />
          <span>{bulkMode ? 'Single Entry' : 'Bulk Add URLs'}</span>
        </button>
      </div>

      {!bulkMode ? (
        <div className="grid grid-cols-1 gap-[8px] sm:grid-cols-12">
          <input
            type="text"
            className="input sm:col-span-3"
            placeholder="Website Name (optional)"
            aria-label="Website name"
            value={siteName}
            disabled={disabled}
            onChange={(e) => setSiteName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddSingle();
              }
            }}
          />
          <input
            type="text"
            className="input sm:col-span-4"
            placeholder={placeholder}
            aria-label="Website URL or domain"
            value={urlInput}
            disabled={disabled}
            onChange={(e) => {
              setUrlInput(e.target.value);
              if (inlineError) setInlineError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddSingle();
              }
            }}
          />
          <select
            className="select sm:col-span-3"
            aria-label="Website match type"
            value={matchType}
            disabled={disabled}
            onChange={(e) => {
              const next = e.target.value as WebsiteMatchType;
              setMatchType(next);
              onDefaultMatchTypeChange?.(next);
            }}
          >
            <option value="domain_and_subdomains">Domain &amp; subdomains</option>
            <option value="exact_domain">Exact domain</option>
            <option value="specific_url_path">Specific URL path</option>
          </select>
          <button
            type="button"
            className="btn btn-secondary sm:col-span-2"
            disabled={disabled || !urlInput.trim()}
            onClick={handleAddSingle}
          >
            <Plus size={14} />
            <span>Add</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-[8px]">
          <div className="flex flex-wrap items-center gap-[8px]">
            <select
              className="select toolbar-select"
              aria-label="Bulk URL match type"
              value={matchType}
              disabled={disabled}
              onChange={(e) => {
                const next = e.target.value as WebsiteMatchType;
                setMatchType(next);
                onDefaultMatchTypeChange?.(next);
              }}
            >
              <option value="domain_and_subdomains">Domain &amp; subdomains</option>
              <option value="exact_domain">Exact domain</option>
              <option value="specific_url_path">Specific URL path</option>
            </select>
            <span className="field-hint">
              URLs containing a path (e.g. <code>domain.com/path</code>) automatically use Specific URL path matching.
            </span>
          </div>
          <textarea
            className="input"
            aria-label="Bulk website URLs or domains"
            rows={4}
            style={{ minHeight: 96, resize: 'vertical' }}
            placeholder={bulkPlaceholder}
            value={bulkText}
            disabled={disabled}
            onChange={(e) => {
              setBulkText(e.target.value);
              if (inlineError) setInlineError('');
            }}
          />
          <div className="flex items-center justify-end gap-[8px]">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setBulkMode(false);
                setInlineError('');
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={disabled || !bulkText.trim()}
              onClick={handleAddBulk}
            >
              <Plus size={14} />
              <span>Add Websites</span>
            </button>
          </div>
        </div>
      )}

      {inlineError && (
        <p className="text-[12px]" style={{ color: 'var(--danger-text)' }}>
          {inlineError}
        </p>
      )}

      {websites.length > 0 ? (
        <div
          className="flex flex-wrap gap-[6px] rounded-[8px] p-[10px]"
          style={{ background: 'var(--bg-input)', border: '1px solid var(--border)' }}
        >
          {websites.map((w, idx) => (
            <span
              key={`${w.url_pattern}-${w.match_type}-${idx}`}
              className="inline-flex items-center gap-[6px] rounded-[6px] px-[8px] py-[4px] text-[12px]"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-strong)',
              }}
            >
              <Globe size={12} className="muted shrink-0" />
              <span className="font-medium">
                {w.website_name && w.website_name.toLowerCase() !== w.url_pattern.toLowerCase()
                  ? `${w.website_name} (${w.url_pattern})`
                  : w.url_pattern}
              </span>
              <Badge tone="neutral">{MATCH_TYPE_LABELS[w.match_type]}</Badge>
              {!disabled && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  style={{ height: 20, width: 20, padding: 0 }}
                  aria-label={`Remove ${w.url_pattern}`}
                  onClick={() => removeAt(idx)}
                >
                  <X size={12} />
                </button>
              )}
            </span>
          ))}
        </div>
      ) : (
        <p className="field-hint">
          No websites added yet. Alerts are generated only when an employee visits a matching website.
        </p>
      )}
    </div>
  );
}
