import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Globe, RefreshCw, Search, Usb } from 'lucide-react';
import type { User } from './api';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';

export interface AlertItem {
  id: string;
  type: 'usb_connected' | 'new_website';
  timestamp: string;
  userId: string;
  employeeName: string;
  employeeEmail: string;
  title: string;
  detail: string;
  appName: string | null;
  url: string | null;
  driveLetter: string | null;
  deviceName: string | null;
}

interface AlertsPageProps {
  users: User[];
  today: string;
  call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>;
}

function formatAlertTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function AlertsPage({ users, today, call }: AlertsPageProps) {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'new_website' | 'usb_connected'>('all');
  const [userFilter, setUserFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>(today);
  const [search, setSearch] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await call<{ alerts: AlertItem[] }>('alerts', {
        date: dateFilter || undefined,
        userId: userFilter !== 'all' ? userFilter : undefined,
      });
      setAlerts(res.alerts ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load alerts');
    } finally {
      setLoading(false);
    }
  }, [call, dateFilter, userFilter]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void loadAlerts();
    }, 30000);
    return () => window.clearInterval(id);
  }, [autoRefresh, loadAlerts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const seen = new Set<string>();
    return alerts.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      const key = `${item.userId}:${item.type}:${item.title.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.detail.toLowerCase().includes(q) ||
        item.employeeName.toLowerCase().includes(q) ||
        item.employeeEmail.toLowerCase().includes(q) ||
        (item.url ?? '').toLowerCase().includes(q)
      );
    });
  }, [alerts, search, typeFilter]);

  const counts = useMemo(() => {
    let websites = 0;
    let usb = 0;
    for (const item of alerts) {
      if (item.type === 'new_website') websites++;
      else if (item.type === 'usb_connected') usb++;
    }
    return { total: alerts.length, websites, usb };
  }, [alerts]);

  const pagination = useTablePage(
    filtered,
    typeFilter,
    userFilter,
    dateFilter,
    search,
  );

  return (
    <div className="flex flex-col gap-[12px]">
      <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-3">
        <div className="panel" style={{ padding: '10px 14px' }}>
          <div className="flex items-center justify-between gap-[8px]">
            <span className="muted text-[12px]">Total Alerts</span>
            <Bell size={14} className="muted" />
          </div>
          <div className="mt-[2px] flex items-baseline gap-[8px]">
            <span className="text-[18px] font-semibold tabular">{counts.total}</span>
            <span className="muted text-[11px]">Website &amp; USB</span>
          </div>
        </div>
        <div className="panel" style={{ padding: '10px 14px' }}>
          <div className="flex items-center justify-between gap-[8px]">
            <span className="muted text-[12px]">New Websites</span>
            <Globe size={14} className="muted" />
          </div>
          <div className="mt-[2px] flex items-baseline gap-[8px]">
            <span className="text-[18px] font-semibold tabular">{counts.websites}</span>
            <span className="muted text-[11px]">Any browser</span>
          </div>
        </div>
        <div className="panel" style={{ padding: '10px 14px' }}>
          <div className="flex items-center justify-between gap-[8px]">
            <span className="muted text-[12px]">USB Connected</span>
            <Usb size={14} className="muted" />
          </div>
          <div className="mt-[2px] flex items-baseline gap-[8px]">
            <span className="text-[18px] font-semibold tabular">{counts.usb}</span>
            <span className="muted text-[11px]">New devices</span>
          </div>
        </div>
      </div>

      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-[12px]">
          <div className="flex flex-wrap items-center gap-[8px]">
            <button
              type="button"
              className={`btn btn-sm ${typeFilter === 'all' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTypeFilter('all')}
            >
              All ({counts.total})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${typeFilter === 'new_website' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTypeFilter('new_website')}
            >
              <Globe size={14} /> Websites ({counts.websites})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${typeFilter === 'usb_connected' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTypeFilter('usb_connected')}
            >
              <Usb size={14} /> USB Connected ({counts.usb})
            </button>

            <select
              className="select"
              style={{ width: 'auto', minWidth: 160 }}
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              aria-label="Filter by employee"
            >
              <option value="all">All employees</option>
              {users.map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.name}
                </option>
              ))}
            </select>

            <input
              type="date"
              className="input"
              style={{ width: 'auto' }}
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              aria-label="Filter by date"
            />
            {dateFilter && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDateFilter('')}>
                All dates
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-[8px]">
            <div className="input-with-icon">
              <Search size={14} />
              <input
                type="search"
                className="input"
                placeholder="Search URL, USB, employee..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <label className="flex items-center gap-[6px] text-[13px] cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              Live (30s)
            </label>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadAlerts()}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
            </button>
          </div>
        </div>

        {error && <p className="mt-[12px] text-[13px] text-red-500">{error}</p>}

        <div className="mt-[14px]">
          <TableFrame label="alerts" pagination={pagination}>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Type</th>
                    <th>Employee</th>
                    <th>Alert</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="muted py-[16px] text-center text-[13px]">
                        {loading ? 'Loading alerts...' : 'No website or USB alerts found for the selected filters.'}
                      </td>
                    </tr>
                  ) : (
                    pagination.items.map((item) => (
                      <tr key={item.id}>
                        <td className="tabular" style={{ whiteSpace: 'nowrap' }}>{formatAlertTime(item.timestamp)}</td>
                        <td>
                          <span className={`badge ${item.type === 'usb_connected' ? 'badge-warning' : 'badge-accent'}`}>
                            {item.type === 'usb_connected' ? <Usb size={12} /> : <Globe size={12} />}
                            {item.type === 'usb_connected' ? 'USB Connected' : 'New Website'}
                          </span>
                        </td>
                        <td>
                          <div>{item.employeeName}</div>
                          {item.employeeEmail && (
                            <div className="muted text-[12px]">{item.employeeEmail}</div>
                          )}
                        </td>
                        <td>
                          <strong>{item.title}</strong>
                          {item.url && (
                            <div className="muted text-[12px]" style={{ wordBreak: 'break-all' }}>
                              {item.url}
                            </div>
                          )}
                        </td>
                        <td className="muted">{item.detail}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </TableFrame>
        </div>
      </section>
    </div>
  );
}
