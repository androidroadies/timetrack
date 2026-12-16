import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Save } from 'lucide-react';
import type { CombinedSettingsPayload, Weekday } from '@shared/types';
import { getDesktopApi } from '../../services/desktopApi';

const WEEKDAYS: Array<{ id: Weekday; label: string }> = [
  { id: 'mon', label: 'Mon' },
  { id: 'tue', label: 'Tue' },
  { id: 'wed', label: 'Wed' },
  { id: 'thu', label: 'Thu' },
  { id: 'fri', label: 'Fri' },
  { id: 'sat', label: 'Sat' },
  { id: 'sun', label: 'Sun' },
];

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
];

interface SettingsPageProps {
  settings: CombinedSettingsPayload | null;
  onSettingsUpdated: (next: CombinedSettingsPayload) => void;
}

export function SettingsPage({ settings, onSettingsUpdated }: SettingsPageProps) {
  const [busy, setBusy] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [intervalSec, setIntervalSec] = useState(300);
  const [quality, setQuality] = useState(75);
  const [maxWidth, setMaxWidth] = useState(1920);
  const [workStart, setWorkStart] = useState('09:00');
  const [workEnd, setWorkEnd] = useState('18:00');
  const [workDays, setWorkDays] = useState<Weekday[]>(['mon', 'tue', 'wed', 'thu', 'fri']);
  const [enforceWorkHours, setEnforceWorkHours] = useState(false);
  const [syncIntervalSec, setSyncIntervalSec] = useState(60);
  const [retentionDays, setRetentionDays] = useState(7);
  const [localMaxMb, setLocalMaxMb] = useState(500);
  const [localRetentionDays, setLocalRetentionDays] = useState(7);
  const [exclusionsText, setExclusionsText] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');

  useEffect(() => {
    if (!settings) return;
    const g = settings.global;
    setIntervalSec(g.screenshot_interval_seconds);
    setQuality(g.screenshot_quality);
    setMaxWidth(g.screenshot_max_width);
    setWorkStart(g.working_hours_start);
    setWorkEnd(g.working_hours_end);
    setWorkDays(g.working_days);
    setEnforceWorkHours(g.enforce_working_hours);
    setSyncIntervalSec(g.drive_sync_interval_seconds);
    setRetentionDays(g.retention_days);
    setLocalMaxMb(g.local_queue_max_mb);
    setLocalRetentionDays(g.local_queue_retention_days);
    setExclusionsText(g.sensitive_app_exclusions.join('\n'));
    setTimezone(g.timezone);
  }, [settings]);

  if (!settings) return null;

  const updateLocal = async (
    patch: Parameters<ReturnType<typeof getDesktopApi>['settings']['updateLocal']>[0],
  ) => {
    setBusy(true);
    setSavedMsg(null);
    setErrMsg(null);
    try {
      const next = await getDesktopApi().settings.updateLocal(patch);
      onSettingsUpdated(next);
      setSavedMsg('Local device preferences updated.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update preferences.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGlobal = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setSavedMsg(null);
    setErrMsg(null);
    try {
      const exclusions = exclusionsText
        .split(/\r?\n|,/)
        .map((s) => s.trim())
        .filter(Boolean);

      const next = await getDesktopApi().settings.updateGlobal({
        screenshot_interval_seconds: intervalSec,
        screenshot_quality: quality,
        screenshot_max_width: maxWidth,
        working_hours_start: workStart,
        working_hours_end: workEnd,
        working_days: workDays,
        enforce_working_hours: enforceWorkHours,
        drive_sync_interval_seconds: syncIntervalSec,
        retention_days: retentionDays,
        local_queue_max_mb: localMaxMb,
        local_queue_retention_days: localRetentionDays,
        sensitive_app_exclusions: exclusions,
        timezone,
      });
      onSettingsUpdated(next);
      setSavedMsg('Workspace settings saved to Google Drive (Config/settings.json).');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save workspace settings.');
    } finally {
      setBusy(false);
    }
  };

  const toggleDay = (day: Weekday) => {
    if (!settings.canEditGlobal) return;
    setWorkDays((prev) =>
      prev.includes(day)
        ? prev.length > 1
          ? prev.filter((d) => d !== day)
          : prev
        : [...prev, day],
    );
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          Application Settings
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Device preferences and workspace monitoring configuration.
        </p>
      </div>

      {savedMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4" />
          {savedMsg}
        </div>
      )}

      {errMsg && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          {errMsg}
        </div>
      )}

      {/* Local User Preferences */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
          This Computer (Local Preferences)
        </h2>
        <div className="mt-4 space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-medium">Appearance Theme</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Choose Light, Dark, or follow your OS theme.
              </div>
            </div>
            <select
              value={settings.local.theme}
              disabled={busy}
              onChange={(e) =>
                void updateLocal({
                  theme: e.target.value as 'light' | 'dark' | 'system',
                })
              }
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="system">System Default</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div>
              <div className="font-medium">Auto-start on system login</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Launch Employee Monitor automatically at OS startup (with your authorization; never
                auto-starts monitoring without session start).
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.local.auto_start}
              disabled={busy}
              onChange={(e) => void updateLocal({ auto_start: e.target.checked })}
              className="h-4 w-4 accent-sky-600"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div>
              <div className="font-medium">Minimize to System Tray / Menu Bar</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Keep tray status indicator visible when closing the main window.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.local.minimize_to_tray}
              disabled={busy}
              onChange={(e) => void updateLocal({ minimize_to_tray: e.target.checked })}
              className="h-4 w-4 accent-sky-600"
            />
          </label>
        </div>
      </div>

      {/* Global Organization Settings */}
      <form
        onSubmit={(e) => void handleSaveGlobal(e)}
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Workspace Policy (Google Drive Config/settings.json)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {settings.canEditGlobal
                ? 'Administrator editable — synced across all approved devices.'
                : 'Read-only policy configured by your Administrator.'}
            </p>
          </div>
          {settings.canEditGlobal && (
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Save Policy
            </button>
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Screenshot Capture Interval (seconds, default 300 = 5m)
            </label>
            <input
              type="number"
              min={30}
              max={3600}
              disabled={!settings.canEditGlobal}
              value={intervalSec}
              onChange={(e) => setIntervalSec(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              JPEG Image Quality (30–100)
            </label>
            <input
              type="number"
              min={30}
              max={100}
              disabled={!settings.canEditGlobal}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Max Screenshot Width (px)
            </label>
            <input
              type="number"
              min={800}
              max={3840}
              disabled={!settings.canEditGlobal}
              value={maxWidth}
              onChange={(e) => setMaxWidth(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Drive Synchronization Interval (seconds)
            </label>
            <input
              type="number"
              min={15}
              max={1800}
              disabled={!settings.canEditGlobal}
              value={syncIntervalSec}
              onChange={(e) => setSyncIntervalSec(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Working Hours Start (24h)
            </label>
            <input
              type="time"
              disabled={!settings.canEditGlobal}
              value={workStart}
              onChange={(e) => setWorkStart(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Working Hours End (24h)
            </label>
            <input
              type="time"
              disabled={!settings.canEditGlobal}
              value={workEnd}
              onChange={(e) => setWorkEnd(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Display Timezone
            </label>
            <select
              disabled={!settings.canEditGlobal}
              value={COMMON_TIMEZONES.includes(timezone) ? timezone : 'Asia/Kolkata'}
              onChange={(e) => setTimezone(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Screenshot and Activity Retention (days)
            </label>
            <input
              type="number"
              min={1}
              max={3650}
              disabled={!settings.canEditGlobal}
              value={retentionDays}
              onChange={(e) => setRetentionDays(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Offline Queue Storage Limit (MB)
            </label>
            <input
              type="number"
              min={50}
              max={10240}
              disabled={!settings.canEditGlobal}
              value={localMaxMb}
              onChange={(e) => setLocalMaxMb(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Offline Queue Local Retention (days)
            </label>
            <input
              type="number"
              min={1}
              max={90}
              disabled={!settings.canEditGlobal}
              value={localRetentionDays}
              onChange={(e) => setLocalRetentionDays(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="mt-4">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Working Days
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {WEEKDAYS.map((d) => {
              const active = workDays.includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  disabled={!settings.canEditGlobal}
                  onClick={() => toggleDay(d.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'border-sky-600 bg-sky-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>
        </div>

        <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            disabled={!settings.canEditGlobal}
            checked={enforceWorkHours}
            onChange={(e) => setEnforceWorkHours(e.target.checked)}
            className="h-4 w-4 accent-sky-600"
          />
          Enforce working hours/days (automatically pause monitoring outside schedule)
        </label>

        <div className="mt-4">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
            Sensitive Application Exclusions (one app or window title keyword per line — capture
            is skipped when matched)
          </label>
          <textarea
            rows={4}
            disabled={!settings.canEditGlobal}
            value={exclusionsText}
            onChange={(e) => setExclusionsText(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
      </form>
    </div>
  );
}
