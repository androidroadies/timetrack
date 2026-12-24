import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Globe, RefreshCw, Usb } from 'lucide-react';
import type { User } from './api';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import { AlertBanner, Badge, EmptyState, LoadingState, SearchInput, SegmentedControl, StatCard } from './components';
import { formatTimestampWithSeconds } from './formatters';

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
  timezone?: string;
  call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>;
  onSelectEmployee?: (user: User, date?: string) => void;
}

export function AlertsPage({ users, today, timezone = 'Asia/Kolkata', call, onSelectEmployee }: AlertsPageProps) {
  const userById = useMemo(() => new Map(users.map((u) => [u.user_id, u])), [users]);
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

  // Deduplicate alerts first so KPI totals, tab counters, and visible rows match accurately.
  const deduplicatedAlerts = useMemo(() => {
    const seen = new Set<string>();
    return alerts.filter((item) => {
      const key = `${item.userId}:${item.type}:${item.title.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [alerts]);

  const counts = useMemo(() => {
    let websites = 0;
    let usb = 0;
    for (const item of deduplicatedAlerts) {
      if (item.type === 'new_website') websites++;
      else if (item.type === 'usb_connected') usb++;
    }
    return { total: deduplicatedAlerts.length, websites, usb };
  }, [deduplicatedAlerts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deduplicatedAlerts.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.detail.toLowerCase().includes(q) ||
        item.employeeName.toLowerCase().includes(q) ||
        item.employeeEmail.toLowerCase().includes(q) ||
        (item.url ?? '').toLowerCase().includes(q)
      );
    });
  }, [deduplicatedAlerts, search, typeFilter]);

  const pagination = useTablePage(
    filtered,
    typeFilter,
    userFilter,
    dateFilter,
    search,
  );

  const hasFilters = typeFilter !== 'all' || userFilter !== 'all' || dateFilter !== today || search !== '';

  return (
    <div className="flex flex-col gap-[12px]">
      <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-3">
        <StatCard
          label="Total Alerts"
          value={counts.total}
          sublabel="Website & USB"
          icon={<Bell size={15} className="muted" />}
        />
        <StatCard
          label="New Websites"
          value={counts.websites}
          sublabel="Any browser"
          icon={<Globe size={15} className="muted" />}
        />
        <StatCard
          label="USB Connected"
          value={counts.usb}
          sublabel="New devices"
          icon={<Usb size={15} className="muted" />}
        />
      </div>

      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-[12px]">
          <div className="toolbar">
            <SegmentedControl
              ariaLabel="Filter alerts by type"
              value={typeFilter}
              onChange={setTypeFilter}
              options={[
                { value: 'all', label: `All (${counts.total})` },
                { value: 'new_website', label: `Websites (${counts.websites})`, icon: <Globe size={14} /> },
                { value: 'usb_connected', label: `USB Connected (${counts.usb})`, icon: <Usb size={14} /> },
              ]}
            />

            <select
              className="select toolbar-select"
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
              className="input toolbar-select"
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

          <div className="toolbar">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search URL, USB, employee..."
              iconSize={14}
              className="toolbar-grow"
            />

            <label className="auto-refresh-toggle">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              <span>Live (30s)</span>
            </label>

            {hasFilters && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setTypeFilter('all');
                  setUserFilter('all');
                  setDateFilter(today);
                  setSearch('');
                }}
              >
                Reset filters
              </button>
            )}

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

        {error && (
          <AlertBanner tone="error" onDismiss={() => setError(null)}>
            {error}
          </AlertBanner>
        )}

        {loading && deduplicatedAlerts.length === 0 ? (
          <LoadingState message="Loading alerts…" />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Bell size={24} />}
            title="No matching alerts"
            description="No website or USB alerts were recorded for the selected filters."
            action={
              hasFilters ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setTypeFilter('all');
                    setUserFilter('all');
                    setDateFilter(today);
                    setSearch('');
                  }}
                >
                  Reset filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <TableFrame label="Alerts" pagination={pagination}>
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
                {pagination.items.map((item) => (
                  <tr key={item.id}>
                    <td className="tabular">{formatTimestampWithSeconds(item.timestamp, timezone)}</td>
                    <td>
                      <Badge tone={item.type === 'usb_connected' ? 'warning' : 'accent'}>
                        {item.type === 'usb_connected' ? <Usb size={12} aria-hidden="true" /> : <Globe size={12} aria-hidden="true" />}
                        {item.type === 'usb_connected' ? 'USB Connected' : 'New Website'}
                      </Badge>
                    </td>
                    <td>
                      <div className="user-cell-text">
                        {(() => {
                          const user = userById.get(item.userId);
                          return user && onSelectEmployee ? (
                            <button
                              type="button"
                              className="emp-link-btn user-cell-name"
                              onClick={() => onSelectEmployee(user, dateFilter || today)}
                            >
                              {item.employeeName}
                            </button>
                          ) : (
                            <span className="user-cell-name">{item.employeeName}</span>
                          );
                        })()}
                        {item.employeeEmail && (
                          <span className="user-cell-sub">{item.employeeEmail}</span>
                        )}
                      </div>
                    </td>
                    <td className="table-wrap-cell">
                      <strong>{item.title}</strong>
                      {item.url && (
                        <div className="muted text-[12px] break-all">
                          {item.url}
                        </div>
                      )}
                    </td>
                    <td className="muted table-wrap-cell">{item.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
        )}
      </section>
    </div>
  );
}
