import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { AlertBanner, LoadingState, PanelHeader } from '../components';

interface Props {
  token: string;
  organizationId?: string | null;
}

export function AttendanceSettingsPage({ token, organizationId }: Props) {
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [lateGrace, setLateGrace] = useState(15);
  const [earlyGrace, setEarlyGrace] = useState(15);
  const [overtimeEnabled, setOvertimeEnabled] = useState(true);
  const [overtimeMin, setOvertimeMin] = useState(30);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoaded(false);
    setError('');
    void api<{ settings: Record<string, unknown> }>('get_attendance_settings', token, { organization_id: organizationId })
      .then(res => {
        if (!active) return;
        setTimezone(String(res.settings.timezone ?? 'Asia/Kolkata'));
        setLateGrace(Number(res.settings.late_grace_minutes ?? 15));
        setEarlyGrace(Number(res.settings.early_departure_grace_minutes ?? 15));
        setOvertimeEnabled(res.settings.overtime_enabled !== false);
        setOvertimeMin(Number(res.settings.overtime_min_minutes ?? 30));
        setLoaded(true);
      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Failed to load settings'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, organizationId]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api('save_attendance_settings', token, {
        organization_id: organizationId,
        timezone,
        late_grace_minutes: lateGrace,
        early_departure_grace_minutes: earlyGrace,
        overtime_enabled: overtimeEnabled,
        overtime_min_minutes: overtimeMin,
      });
      setSuccess('Attendance settings saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save settings');
    }
  }

  return (
    <div className="space-y-4">
      <PanelHeader title="Attendance & Working Hours Policy" subtitle="Configure timezone, grace periods, and overtime rules." />
      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {success && <AlertBanner tone="success">{success}</AlertBanner>}
      {loading && <LoadingState message="Loading attendance policy…" />}
      {loaded && <form onSubmit={save} className="panel max-w-xl">
        <label className="field">
          <span className="field-label">Organization Timezone</span>
          <input type="text" value={timezone} onChange={e => setTimezone(e.target.value)} className="input" />
        </label>
        <div className="fields-grid">
          <label className="field">
            <span className="field-label">Late Grace Period (mins)</span>
            <input type="number" value={lateGrace} onChange={e => setLateGrace(Number(e.target.value))} className="input" />
          </label>
          <label className="field">
            <span className="field-label">Early Departure Grace (mins)</span>
            <input type="number" value={earlyGrace} onChange={e => setEarlyGrace(Number(e.target.value))} className="input" />
          </label>
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={overtimeEnabled} onChange={e => setOvertimeEnabled(e.target.checked)} />
          Enable Overtime Calculation
        </label>
        <label className="field">
          <span className="field-label">Overtime Threshold (mins)</span>
          <input type="number" value={overtimeMin} onChange={e => setOvertimeMin(Number(e.target.value))} className="input" />
        </label>
        <div className="flex justify-end">
          <button type="submit" className="btn btn-primary">Save Policy</button>
        </div>
      </form>}
    </div>
  );
}
