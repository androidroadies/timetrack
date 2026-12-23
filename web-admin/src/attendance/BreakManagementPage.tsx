import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import { api, type User } from '../api';
import { AlertBanner, Badge, EmptyState, LoadingState, PanelHeader, SegmentedControl, StatCard } from '../components';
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
  employees?: User[];
  onSelectEmployee?: (user: User, date?: string) => void;
}

export function BreakManagementPage({ token, organizationId, initialTab = 'daily', employees = [], onSelectEmployee }: Props) {
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.user_id, e])), [employees]);
  const [tab, setTab] = useState<'settings' | 'daily' | 'monthly'>(initialTab);
  const [breakTypes, setBreakTypes] = useState<BreakType[]>([]);
  const [sessions, setSessions] = useState<BreakSession[]>([]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // New break type form
  const [btName, setBtName] = useState('');
  const [btPaid, setBtPaid] = useState(false);
  const [btMax, setBtMax] = useState(30);

  async function load() {
    setLoading(true);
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
    } finally {
      setLoading(false);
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
          <SegmentedControl
            ariaLabel="Break report view"
            options={[
              { value: 'daily', label: 'Daily Report' },
              { value: 'monthly', label: 'Monthly Report' },
              { value: 'settings', label: 'Break Settings' },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
      />

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {success && <AlertBanner tone="success">{success}</AlertBanner>}

      {tab === 'settings' && (
        <div className="space-y-4">
          <form onSubmit={saveBreakType} className="panel max-w-xl">
            <div className="fields-grid">
              <label className="field">
                <span className="field-label">Break Type Name</span>
                <input type="text" value={btName} onChange={e => setBtName(e.target.value)} placeholder="e.g. Lunch Break" className="input" required />
              </label>
              <label className="field">
                <span className="field-label">Allowed Minutes</span>
                <input type="number" value={btMax} onChange={e => setBtMax(Number(e.target.value))} className="input" required />
              </label>
            </div>
            <label className="checkbox-row">
              <input type="checkbox" checked={btPaid} onChange={e => setBtPaid(e.target.checked)} />
              Paid Break
            </label>
            <div className="flex justify-end">
              <button type="submit" className="btn btn-primary">Save Break Type</button>
            </div>
          </form>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {breakTypes.map(bt => (
              <div key={bt.id} className="panel">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm">{bt.name}</span>
                  <Badge tone={bt.is_paid ? 'positive' : 'neutral'}>{bt.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                </div>
                <p className="mt-1 text-xs muted">Allowed: {bt.max_duration_minutes} mins</p>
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

          <div className="toolbar">
            {tab === 'daily' ? (
              <input aria-label="Break report date" type="date" value={date} onChange={e => setDate(e.target.value)} className="input toolbar-select" />
            ) : (
              <>
                <select aria-label="Break report month" value={month} onChange={e => setMonth(Number(e.target.value))} className="select toolbar-select">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                    <option key={m} value={m}>{new Date(2000, m - 1, 1).toLocaleString('en-US', { month: 'long' })}</option>
                  ))}
                </select>
                <input aria-label="Break report year" type="number" value={year} onChange={e => setYear(Number(e.target.value))} className="input toolbar-select" />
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
              className="btn btn-secondary btn-sm ml-auto"
            >
              <Download size={13} /> Export CSV
            </button>
          </div>

          {loading ? <LoadingState message="Loading break report…" /> : !error && sessions.length === 0 ? <EmptyState title="No break sessions for this period" /> : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Break Type</th>
                    <th>Status</th>
                    <th>Duration</th>
                    <th>Allowed</th>
                    <th>Excess</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map(s => (
                    <tr key={s.id}>
                      <td className="font-medium">
                        {(() => {
                          const emp = employeeById.get(s.user_id);
                          return emp && onSelectEmployee ? (
                            <button type="button" className="emp-link-btn user-cell-name" onClick={() => onSelectEmployee(emp, date)}>
                              {s.user?.name || s.user_id}
                            </button>
                          ) : (
                            s.user?.name || s.user_id
                          );
                        })()}
                      </td>
                      <td>{s.break_type_name}</td>
                      <td><Badge tone={s.is_paid ? 'positive' : 'neutral'}>{s.is_paid ? 'Paid' : 'Unpaid'}</Badge></td>
                      <td>{s.duration_minutes}m</td>
                      <td>{s.allowed_minutes}m</td>
                      <td>{s.excess_minutes > 0 ? <Badge tone="danger">{s.excess_minutes}m</Badge> : '0m'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
