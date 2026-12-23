import { useEffect, useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import { api } from '../api';
import { AlertBanner, Badge, PanelHeader, StatCard } from '../components';
import { exportToCsv } from './exportUtils';

interface BreakType {
  id: string;
  name: string;
  code: string;
  is_paid: boolean;
  max_duration_minutes: number;
}

interface BreakSession {
  id: string;
  user_id: string;
  break_type_name: string;
  is_paid: boolean;
  allowed_minutes: number;
  start_at: string;
  end_at: string | null;
  duration_minutes: number;
  excess_minutes: number;
  user?: { name: string; email: string; department?: string };
}

interface Props {
  token: string;
  organizationId?: string | null;
  initialTab?: 'settings' | 'daily' | 'monthly';
}

export function BreakManagementPage({ token, organizationId, initialTab = 'daily' }: Props) {
  const [tab, setTab] = useState<'settings' | 'daily' | 'monthly'>(initialTab);
  const [breakTypes, setBreakTypes] = useState<BreakType[]>([]);
  const [sessions, setSessions] = useState<BreakSession[]>([]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // New break type form
  const [btName, setBtName] = useState('');
  const [btPaid, setBtPaid] = useState(false);
  const [btMax, setBtMax] = useState(30);

  async function load() {
    setError('');
    try {
      if (tab === 'settings') {
        const res = await api<{ breakTypes: BreakType[] }>('list_break_types', token, { organization_id: organizationId });
        setBreakTypes(res.breakTypes);
      } else if (tab === 'daily') {
        const res = await api<{ sessions: BreakSession[] }>('daily_break_report', token, { organization_id: organizationId, date });
        setSessions(res.sessions);
      } else {
        const res = await api<{ sessions: BreakSession[] }>('monthly_break_report', token, { organization_id: organizationId, year, month });
        setSessions(res.sessions);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load break data');
    }
  }

  useEffect(() => {
    void load();
  }, [tab, date, year, month, token, organizationId]);

  async function saveBreakType(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api('save_break_type', token, {
        organization_id: organizationId,
        name: btName,
        is_paid: btPaid,
        max_duration_minutes: btMax,
      });
      setBtName('');
      setSuccess('Break type saved.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save break type');
    }
  }

  const totalMins = sessions.reduce((s, b) => s + (b.duration_minutes || 0), 0);
  const excessMins = sessions.reduce((s, b) => s + (b.excess_minutes || 0), 0);
  const paidMins = sessions.reduce((s, b) => s + (b.is_paid ? b.duration_minutes || 0 : 0), 0);
  const unpaidMins = totalMins - paidMins;

  return (
    <div className="space-y-4">
      <PanelHeader
        title="Break Management"
        subtitle="Configure paid/unpaid break types and review daily or monthly break reports."
        actions={
          <div className="flex gap-2">
            {(['daily', 'monthly', 'settings'] as const).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                  tab === t ? 'bg-blue-600 text-white' : 'border border-slate-300 dark:border-slate-700'
                }`}
              >
                {t === 'settings' ? 'Break Settings' : `${t} Report`}
              </button>
            ))}
          </div>
        }
      />

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {success && <AlertBanner tone="success">{success}</AlertBanner>}

      {tab === 'settings' && (
        <div className="space-y-4">
          <form onSubmit={saveBreakType} className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <label className="mb-1 block text-xs font-medium">Break Type Name</label>
              <input type="text" value={btName} onChange={e => setBtName(e.target.value)} placeholder="e.g. Lunch Break" className="rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Allowed Minutes</label>
              <input type="number" value={btMax} onChange={e => setBtMax(Number(e.target.value))} className="w-28 rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" required />
            </div>
            <label className="flex items-center gap-2 pb-2 text-xs">
              <input type="checkbox" checked={btPaid} onChange={e => setBtPaid(e.target.checked)} />
              Paid Break
            </label>
            <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white">Save Break Type</button>
          </form>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {breakTypes.map(bt => (
              <div key={bt.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm">{bt.name}</span>
                  <Badge tone={bt.is_paid ? 'positive' : 'neutral'}>{bt.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                </div>
                <p className="mt-1 text-xs text-slate-500">Allowed: {bt.max_duration_minutes} mins</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {(tab === 'daily' || tab === 'monthly') && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Total Breaks" value={sessions.length} />
            <StatCard label="Total Break Mins" value={`${totalMins}m`} />
            <StatCard label="Paid / Unpaid" value={`${paidMins}m / ${unpaidMins}m`} />
            <StatCard label="Excess Break Mins" value={`${excessMins}m`} />
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            {tab === 'daily' ? (
              <input type="date" value={date} onChange={e => setDate(e.target.value)} className="rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            ) : (
              <>
                <select value={month} onChange={e => setMonth(Number(e.target.value))} className="rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                    <option key={m} value={m}>{new Date(2000, m - 1, 1).toLocaleString('en-US', { month: 'long' })}</option>
                  ))}
                </select>
                <input type="number" value={year} onChange={e => setYear(Number(e.target.value))} className="w-24 rounded-lg border p-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
              </>
            )}
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  `break-report-${tab}.csv`,
                  ['Employee', 'Break Type', 'Paid/Unpaid', 'Start', 'End', 'Duration (m)', 'Excess (m)'],
                  sessions.map(s => [
                    s.user?.name || s.user_id,
                    s.break_type_name,
                    s.is_paid ? 'Paid' : 'Unpaid',
                    s.start_at,
                    s.end_at || 'Active',
                    s.duration_minutes,
                    s.excess_minutes,
                  ]),
                )
              }
              className="ml-auto inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs"
            >
              <Download size={13} /> Export CSV
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                <tr>
                  <th className="p-3">Employee</th>
                  <th className="p-3">Break Type</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Duration</th>
                  <th className="p-3">Allowed</th>
                  <th className="p-3">Excess</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map(s => (
                  <tr key={s.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="p-3 font-medium">{s.user?.name || s.user_id}</td>
                    <td className="p-3">{s.break_type_name}</td>
                    <td className="p-3"><Badge tone={s.is_paid ? 'positive' : 'neutral'}>{s.is_paid ? 'Paid' : 'Unpaid'}</Badge></td>
                    <td className="p-3">{s.duration_minutes}m</td>
                    <td className="p-3">{s.allowed_minutes}m</td>
                    <td className="p-3">{s.excess_minutes > 0 ? <Badge tone="danger">{s.excess_minutes}m</Badge> : '0m'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
