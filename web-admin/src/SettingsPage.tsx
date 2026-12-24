import { useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import type { Dashboard } from './api';
import { Badge } from './components';
import { useReportDirty } from './hooks/useReportDirty';
import { macWebsiteBlockProfile } from './macWebsiteBlockProfile';

const WEEK_DAYS = [
  { id: 'mon', label: 'Mon' },
  { id: 'tue', label: 'Tue' },
  { id: 'wed', label: 'Wed' },
  { id: 'thu', label: 'Thu' },
  { id: 'fri', label: 'Fri' },
  { id: 'sat', label: 'Sat' },
  { id: 'sun', label: 'Sun' },
];

interface SettingsPageProps {
  settings: Dashboard['settings'];
  zone: string;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  call: <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;
  onSaved: () => Promise<void>;
  onNavigateWorkSchedule: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function SettingsPage({
  settings,
  zone,
  busy,
  run,
  call,
  onSaved,
  onNavigateWorkSchedule,
  onDirtyChange,
}: SettingsPageProps) {
  const [settingsDirty, setSettingsDirty] = useState(false);
  useReportDirty(settingsDirty, onDirtyChange);

  async function saveSettings(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const numericKeys = [
      'screenshot_interval_seconds',
      'screenshot_quality',
      'screenshot_max_width',
      'sync_interval_seconds',
      'retention_days',
      'idle_timeout_seconds',
    ];
    const nextSettings = {
      ...Object.fromEntries(numericKeys.map(k => [k, Number(f.get(k))])),
      working_hours_start: f.get('working_hours_start'),
      working_hours_end: f.get('working_hours_end'),
      working_days: f.getAll('working_days'),
      enforce_working_hours: f.has('enforce_working_hours'),
      ...(f.has('blocked_urls') && {
        blocked_urls: String(f.get('blocked_urls')).split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      }),
    };
    await run(async () => {
      await call('save_settings', { settings: nextSettings });
      setSettingsDirty(false);
      await onSaved();
    });
  }

  async function downloadMacWebsiteBlockProfile() {
    await run(async () => {
      const { settings: latest } = await call<{ settings: Dashboard['settings'] }>('settings');
      if (!Array.isArray(latest?.blocked_urls)) throw new Error('The workspace blocklist is unavailable.');
      const profile = await macWebsiteBlockProfile(latest.organization_id, latest.blocked_urls);
      const url = URL.createObjectURL(new Blob([profile], { type: 'application/x-apple-aspen-config' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'sky-track-website-blocking.mobileconfig';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  return (
    <form
      onSubmit={saveSettings}
      onChange={() => setSettingsDirty(true)}
      onReset={() => setSettingsDirty(false)}
      className="flex flex-col gap-[16px]"
    >
      <div className="settings-grid">
        <section className="settings-card">
          <div className="settings-card-head">
            <h2>Capture &amp; quality</h2>
            <p>Configure how frequently screenshots are captured and compressed.</p>
          </div>
          <div className="fields-grid">
            <label className="field">
              <span className="field-label">Screenshot interval (sec)</span>
              <input
                className="input tabular"
                type="number"
                name="screenshot_interval_seconds"
                min={30}
                max={3600}
                defaultValue={settings.screenshot_interval_seconds}
                required
              />
              <span className="field-hint">30 – 3600 seconds (recommended: 300)</span>
            </label>
            <label className="field">
              <span className="field-label">JPEG quality</span>
              <input
                className="input tabular"
                type="number"
                name="screenshot_quality"
                min={30}
                max={100}
                defaultValue={settings.screenshot_quality}
                required
              />
              <span className="field-hint">30 – 100 (recommended: 70)</span>
            </label>
            <label className="field">
              <span className="field-label">Maximum width (px)</span>
              <input
                className="input tabular"
                type="number"
                name="screenshot_max_width"
                min={800}
                max={3840}
                defaultValue={settings.screenshot_max_width}
                required
              />
              <span className="field-hint">800 – 3840 px (recommended: 1280)</span>
            </label>
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <h2>Activity, sync &amp; retention</h2>
            <p>Control idle detection thresholds, heartbeat interval, and storage retention.</p>
          </div>
          <div className="fields-grid">
            <label className="field">
              <span className="field-label">Idle timeout (sec)</span>
              <input
                className="input tabular"
                type="number"
                name="idle_timeout_seconds"
                min={60}
                max={3600}
                defaultValue={settings.idle_timeout_seconds ?? 60}
                required
              />
              <span className="field-hint">60 – 3600 seconds (recommended: 300)</span>
            </label>
            <label className="field">
              <span className="field-label">Sync interval (sec)</span>
              <input
                className="input tabular"
                type="number"
                name="sync_interval_seconds"
                min={15}
                max={1800}
                defaultValue={settings.sync_interval_seconds}
                required
              />
              <span className="field-hint">15 – 1800 seconds (recommended: 60)</span>
            </label>
            <label className="field">
              <span className="field-label">Screenshot and activity retention (days)</span>
              <input
                className="input tabular"
                type="number"
                name="retention_days"
                min={1}
                max={3650}
                defaultValue={settings.retention_days}
                required
              />
              <span className="field-hint">1 – 3650 days</span>
            </label>
          </div>
        </section>

        {Array.isArray(settings.blocked_urls) && (
          <section className="settings-card full-span">
            <div className="settings-card-head">
              <h2>Website blocking</h2>
              <p>Windows applies the saved rules to Chrome, Edge, and Firefox after Sky Track syncs. Firefox may need a restart.</p>
            </div>
            <label className="field">
              <span className="field-label">Blocked sites</span>
              <textarea
                className="input"
                name="blocked_urls"
                rows={5}
                style={{ minHeight: 120, resize: 'vertical' }}
                defaultValue={settings.blocked_urls.join('\n')}
                placeholder={'example.com\nhttps://example.org/games/'}
              />
              <span className="field-hint">
                Enter up to 40 lines. A domain includes its subdomains. An HTTP(S) URL blocks the matching path prefix on that host.
              </span>
            </label>
            <button type="button" className="btn btn-secondary btn-sm self-start" disabled={busy} onClick={() => void downloadMacWebsiteBlockProfile()}>
              <Download size={15} />
              Download macOS profile
            </button>
            <p className="field-hint">
              Deploy the profile to managed Macs on macOS 15.2 or later for Chrome, Edge, Firefox, and Safari.
              Save your changes before downloading and redeploy the profile after edits. Safari’s filter can also block adult content.
              For Safari, add non-www subdomains as separate entries. If Macs already have an Apple web filter profile, combine the rules in MDM.
            </p>
          </section>
        )}

        <section className="settings-card full-span">
          <div className="settings-card-head">
            <h2>Monitoring schedule</h2>
            <p>Desktop monitoring uses each employee’s active assigned shift, or the workspace’s default shift. The hours and days below apply when neither is available.</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm self-start" onClick={onNavigateWorkSchedule}>
            Manage attendance shifts
          </button>

          <div className="fields-grid three-col">
            <label className="field">
              <span className="field-label">Fallback start</span>
              <input
                className="input tabular"
                type="time"
                name="working_hours_start"
                defaultValue={settings.working_hours_start}
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Fallback end</span>
              <input
                className="input tabular"
                type="time"
                name="working_hours_end"
                defaultValue={settings.working_hours_end}
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Workspace timezone</span>
              <input className="input" type="text" aria-label="Workspace timezone" value={zone} disabled readOnly />
            </label>
          </div>

          <div className="field">
            <span className="field-label">Fallback days</span>
            <div className="days-grid">
              {WEEK_DAYS.map(d => (
                <label key={d.id} className="day-chip">
                  <input
                    type="checkbox"
                    name="working_days"
                    value={d.id}
                    defaultChecked={Array.isArray(settings.working_days) && settings.working_days.includes(d.id)}
                  />
                  <span>{d.label}</span>
                </label>
              ))}
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              name="enforce_working_hours"
              defaultChecked={settings.enforce_working_hours}
            />
            <span>Restrict monitoring to each employee’s effective schedule</span>
          </label>
        </section>
      </div>

      <div className="settings-footer settings-footer-sticky">
        {settingsDirty && <Badge tone="warning" dot className="mr-auto">Unsaved changes</Badge>}
        <button type="reset" className="btn btn-secondary" disabled={busy}>
          Reset
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </form>
  );
}
