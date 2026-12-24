import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { AlertBanner, Badge, LoadingState, PanelHeader } from '../components';
import { isValidIanaTimezone } from '../formatters';
import { useReportDirty } from '../hooks/useReportDirty';

interface Props {
  token: string;
  organizationId?: string | null;
  onDirtyChange?: (dirty: boolean) => void;
}

interface PolicySnapshot {
  timezone: string;
  lateGrace: number;
  earlyGrace: number;
  overtimeEnabled: boolean;
  overtimeMin: number;
}

export function AttendanceSettingsPage({ token, organizationId, onDirtyChange }: Props) {
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [lateGrace, setLateGrace] = useState(15);
  const [earlyGrace, setEarlyGrace] = useState(15);
  const [overtimeEnabled, setOvertimeEnabled] = useState(true);
  const [overtimeMin, setOvertimeMin] = useState(30);
  const [savedSnapshot, setSavedSnapshot] = useState<PolicySnapshot | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoaded(false);
    setError('');
    void api<{ settings: Record<string, unknown> }>('get_attendance_settings', token, { organization_id: organizationId })
      .then(res => {
        if (!active) return;
        const snap: PolicySnapshot = {
          timezone: String(res.settings.timezone ?? 'Asia/Kolkata'),
          lateGrace: Number(res.settings.late_grace_minutes ?? 15),
          earlyGrace: Number(res.settings.early_departure_grace_minutes ?? 15),
          overtimeEnabled: res.settings.overtime_enabled !== false,
          overtimeMin: Number(res.settings.overtime_min_minutes ?? 30),
        };
        setTimezone(snap.timezone);
        setLateGrace(snap.lateGrace);
        setEarlyGrace(snap.earlyGrace);
        setOvertimeEnabled(snap.overtimeEnabled);
        setOvertimeMin(snap.overtimeMin);
        setSavedSnapshot(snap);
        setLoaded(true);
      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Failed to load settings'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, organizationId]);

  const isDirty = savedSnapshot !== null && (
    timezone !== savedSnapshot.timezone ||
    lateGrace !== savedSnapshot.lateGrace ||
    earlyGrace !== savedSnapshot.earlyGrace ||
    overtimeEnabled !== savedSnapshot.overtimeEnabled ||
    overtimeMin !== savedSnapshot.overtimeMin
  );

  useReportDirty(isDirty, onDirtyChange);

  function resetForm() {
    if (!savedSnapshot) return;
    setTimezone(savedSnapshot.timezone);
    setLateGrace(savedSnapshot.lateGrace);
    setEarlyGrace(savedSnapshot.earlyGrace);
    setOvertimeEnabled(savedSnapshot.overtimeEnabled);
    setOvertimeMin(savedSnapshot.overtimeMin);
    setError('');
    setSuccess('');
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const trimmedTz = timezone.trim();
    if (!isValidIanaTimezone(trimmedTz)) {
      setError('Enter a valid IANA timezone (for example: Asia/Kolkata, UTC, America/New_York).');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api('save_attendance_settings', token, {
        organization_id: organizationId,
        timezone: trimmedTz,
        late_grace_minutes: lateGrace,
        early_departure_grace_minutes: earlyGrace,
        overtime_enabled: overtimeEnabled,
        overtime_min_minutes: overtimeMin,
      });
      setTimezone(trimmedTz);
      setSavedSnapshot({ timezone: trimmedTz, lateGrace, earlyGrace, overtimeEnabled, overtimeMin });
      setSuccess('Attendance settings saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <PanelHeader
        title="Attendance & Working Hours Policy"
        subtitle="Configure timezone, grace periods, and overtime rules."
        actions={isDirty ? <Badge tone="warning" dot>Unsaved changes</Badge> : undefined}
      />
      {error && <AlertBanner tone="error" onDismiss={() => setError('')}>{error}</AlertBanner>}
      {success && <AlertBanner tone="success" onDismiss={() => setSuccess('')}>{success}</AlertBanner>}
      {loading && <LoadingState message="Loading attendance policy…" />}
      {loaded && <form onSubmit={save} className="panel max-w-xl">
        <label className="field">
          <span className="field-label">Organization Timezone <span className="required-mark" aria-hidden="true">*</span></span>
          <input
            type="text"
            value={timezone}
            onChange={e => setTimezone(e.target.value)}
            placeholder="Asia/Kolkata"
            className="input"
            disabled={saving}
            required
          />
          <span className="field-hint">IANA timezone identifier, e.g. Asia/Kolkata, UTC, America/New_York, Europe/London.</span>
        </label>
        <div className="fields-grid">
          <label className="field">
            <span className="field-label">Late Grace Period (mins)</span>
            <input
              type="number"
              min={0}
              max={240}
              value={lateGrace}
              onChange={e => setLateGrace(Number(e.target.value))}
              className="input tabular"
              disabled={saving}
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Early Departure Grace (mins)</span>
            <input
              type="number"
              min={0}
              max={240}
              value={earlyGrace}
              onChange={e => setEarlyGrace(Number(e.target.value))}
              className="input tabular"
              disabled={saving}
              required
            />
          </label>
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={overtimeEnabled} onChange={e => setOvertimeEnabled(e.target.checked)} disabled={saving} />
          Enable Overtime Calculation
        </label>
        <label className="field">
          <span className="field-label">Overtime Threshold (mins)</span>
          <input
            type="number"
            min={0}
            max={480}
            value={overtimeMin}
            onChange={e => setOvertimeMin(Number(e.target.value))}
            className="input tabular"
            disabled={saving || !overtimeEnabled}
          />
          <span className="field-hint">Minimum minutes beyond shift duration before overtime is counted.</span>
        </label>
        <div className="flex items-center justify-end gap-2">
          <button type="button" className="btn btn-secondary" disabled={saving || !isDirty} onClick={resetForm}>
            Reset
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save Policy'}
          </button>
        </div>
      </form>}
    </div>
  );
}
