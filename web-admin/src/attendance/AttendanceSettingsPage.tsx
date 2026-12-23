import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { AlertBanner, PanelHeader } from '../components';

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

  useEffect(() => {
    void api<{ settings: Record<string, unknown> }>('get_attendance_settings', token, { organization_id: organizationId })
      .then(res => {
        setTimezone(String(res.settings.timezone ?? 'Asia/Kolkata'));
        setLateGrace(Number(res.settings.late_grace_minutes ?? 15));
        setEarlyGrace(Number(res.settings.early_departure_grace_minutes ?? 15));
        setOvertimeEnabled(res.settings.overtime_enabled !== false);
        setOvertimeMin(Number(res.settings.overtime_min_minutes ?? 30));
      })
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load settings'));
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
      <form onSubmit={save} className="max-w-xl space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs dark:border-slate-800 dark:bg-slate-900">
        <div>
          <label className="mb-1 block font-medium">Organization Timezone</label>
          <input type="text" value={timezone} onChange={e => setTimezone(e.target.value)} className="w-full rounded-lg border p-2 dark:border-slate-700 dark:bg-slate-950" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block font-medium">Late Grace Period (mins)</label>
            <input type="number" value={lateGrace} onChange={e => setLateGrace(Number(e.target.value))} className="w-full rounded-lg border p-2 dark:border-slate-700 dark:bg-slate-950" />
          </div>
          <div>
            <label className="mb-1 block font-medium">Early Departure Grace (mins)</label>
            <input type="number" value={earlyGrace} onChange={e => setEarlyGrace(Number(e.target.value))} className="w-full rounded-lg border p-2 dark:border-slate-700 dark:bg-slate-950" />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={overtimeEnabled} onChange={e => setOvertimeEnabled(e.target.checked)} />
            Enable Overtime Calculation
          </label>
          <input type="number" value={overtimeMin} onChange={e => setOvertimeMin(Number(e.target.value))} className="w-24 rounded-lg border p-2 dark:border-slate-700 dark:bg-slate-950" />
          <span className="text-slate-500">min threshold (mins)</span>
        </div>
        <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white">Save Policy</button>
      </form>
    </div>
  );
}
