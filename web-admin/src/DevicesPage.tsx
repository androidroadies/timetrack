import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Monitor } from 'lucide-react';
import { TableFrame, useTablePage } from '../../src/shared/TableFrame';
import { type BadgeTone, EmptyState, PanelHeader, SearchInput } from './components';
import type { Device, User } from './api';

type DeviceStatus = {
  label: string;
  tone: BadgeTone;
  key: string;
  reason?: string | null;
};

type DevicesPageProps = {
  devices: Device[];
  users: User[];
  onlineWindow: number;
  deviceStatusInfo: (device: Device, onlineWindowMs: number) => DeviceStatus;
  onSelectEmployee?: (user: User) => void;
};

type UserDeviceGroup = {
  userId: string;
  user?: User;
  devices: { device: Device; status: DeviceStatus }[];
  onlineCount: number;
  lastSeenMs: number;
  lastSeenIso: string;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

function formatTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '—';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DevicesPage({
  devices,
  users,
  onlineWindow,
  deviceStatusInfo,
  onSelectEmployee,
}: DevicesPageProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const userMap = useMemo(() => new Map(users.map(u => [u.user_id, u])), [users]);

  const groups = useMemo<UserDeviceGroup[]>(() => {
    const q = query.trim().toLowerCase();
    const byUser = new Map<string, { device: Device; status: DeviceStatus }[]>();

    for (const device of devices) {
      const user = userMap.get(device.user_id);
      const status = deviceStatusInfo(device, onlineWindow);

      if (statusFilter === 'online' && status.key === 'offline') continue;
      if (statusFilter !== 'all' && statusFilter !== 'online' && status.key !== statusFilter) continue;

      if (q) {
        const matches = [
          user?.name,
          user?.email,
          device.device_name,
          device.device_id,
          device.os,
          status.label,
        ].some(value => value?.toLowerCase().includes(q));
        if (!matches) continue;
      }

      const list = byUser.get(device.user_id) ?? [];
      list.push({ device, status });
      byUser.set(device.user_id, list);
    }

    const result: UserDeviceGroup[] = [];
    for (const [userId, items] of byUser.entries()) {
      items.sort((a, b) => Date.parse(b.device.last_seen) - Date.parse(a.device.last_seen));
      const latest = items[0]?.device.last_seen ?? '';
      result.push({
        userId,
        user: userMap.get(userId),
        devices: items,
        onlineCount: items.filter(i => i.status.key !== 'offline').length,
        lastSeenMs: Date.parse(latest) || 0,
        lastSeenIso: latest,
      });
    }

    return result.sort((a, b) => b.lastSeenMs - a.lastSeenMs);
  }, [devices, userMap, deviceStatusInfo, onlineWindow, query, statusFilter]);

  const totalDevices = useMemo(
    () => groups.reduce((sum, g) => sum + g.devices.length, 0),
    [groups],
  );

  const onlineCount = useMemo(
    () => devices.filter(d => Date.now() - Date.parse(d.last_seen) < onlineWindow).length,
    [devices, onlineWindow],
  );

  const pagination = useTablePage(groups, query, statusFilter);

  const toggleUser = (userId: string) => {
    setExpanded(prev => ({ ...prev, [userId]: !prev[userId] }));
  };

  const allExpanded = groups.length > 0 && groups.every(g => Boolean(expanded[g.userId]));
  const toggleAll = () => {
    if (allExpanded) {
      setExpanded({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of groups) next[g.userId] = true;
      setExpanded(next);
    }
  };
  const hasFilters = Boolean(query.trim() || statusFilter !== 'all');

  return (
    <section className="panel">
      <PanelHeader
        title="Devices"
        subtitle={`${groups.length} users · ${totalDevices} devices (${onlineCount} online)`}
        actions={
          <div className="toolbar">
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Search user, device, ID, or OS…"
              className="toolbar-grow"
            />
            <select
              className="input"
              aria-label="Filter by device status"
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
            >
              <option value="all">All statuses</option>
              <option value="online">Online only</option>
              <option value="active">Active</option>
              <option value="idle">Idle</option>
              <option value="paused">Paused</option>
              <option value="checked_out">Checked out</option>
              <option value="offline">Offline</option>
            </select>
            {groups.length > 0 && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={toggleAll}>
                {allExpanded ? 'Collapse all' : 'Expand all'}
              </button>
            )}
          </div>
        }
      />

      {groups.length === 0 ? (
        <EmptyState
          icon={<Monitor size={28} />}
          title="No devices found"
          description="Try adjusting your search or status filter."
          action={
            hasFilters ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setQuery('');
                  setStatusFilter('all');
                }}
              >
                Clear filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <TableFrame label="Devices" pagination={pagination}>
          <table>
            <thead>
              <tr>
                <th style={{ width: 36 }} aria-label="Expand" />
                <th>Employee</th>
                <th>Devices</th>
                <th>Last seen</th>
              </tr>
            </thead>
            <tbody>
              {pagination.items.map(group => {
                const isExpanded = Boolean(expanded[group.userId]);
                const displayName = group.user?.name ?? group.userId;
                return (
                  <Fragment key={group.userId}>
                    <tr
                      onClick={() => toggleUser(group.userId)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `Collapse ${displayName}` : `Expand ${displayName}`}
                          onClick={e => {
                            e.stopPropagation();
                            toggleUser(group.userId);
                          }}
                        >
                          {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        </button>
                      </td>
                      <td>
                        <div className="user-cell">
                          <span className="avatar">{initials(displayName)}</span>
                          <div className="user-cell-text">
                            {group.user && onSelectEmployee ? (
                              <button
                                type="button"
                                className="emp-link-btn user-cell-name"
                                onClick={() => onSelectEmployee(group.user!)}
                              >
                                {displayName}
                              </button>
                            ) : (
                              <span className="user-cell-name">{displayName}</span>
                            )}
                            {group.user?.email && (
                              <span className="user-cell-sub">{group.user.email}</span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="badge neutral">
                          {group.devices.length} {group.devices.length === 1 ? 'device' : 'devices'}
                          {group.onlineCount > 0 ? ` · ${group.onlineCount} online` : ''}
                        </span>
                      </td>
                      <td className="tabular">{formatTime(group.lastSeenIso)}</td>
                    </tr>

                    {isExpanded && (
                      <tr className="devices-subrow">
                        <td colSpan={4}>
                          <table className="devices-subtable">
                            <thead>
                              <tr>
                                <th>Device</th>
                                <th>OS</th>
                                <th>Status</th>
                                <th>Monitored today</th>
                                <th>Screenshots</th>
                                <th>Last seen</th>
                              </tr>
                            </thead>
                            <tbody>
                              {group.devices.map(({ device, status }) => (
                                <tr key={`${device.user_id}:${device.device_id}`}>
                                  <td>
                                    <div className="user-cell-text">
                                      <span className="user-cell-name">
                                        {device.device_name || 'Unnamed device'}
                                      </span>
                                      <span className="user-cell-sub tabular">{device.device_id}</span>
                                    </div>
                                  </td>
                                  <td>{device.os || '—'}</td>
                                  <td>
                                    <span
                                      className={`badge ${status.tone}`}
                                      title={status.reason ?? undefined}
                                    >
                                      <span className="badge-dot" />
                                      {status.label}
                                    </span>
                                  </td>
                                  <td className="tabular">
                                    {typeof device.monitored_seconds === 'number'
                                      ? formatDuration(device.monitored_seconds)
                                      : '—'}
                                  </td>
                                  <td className="tabular">
                                    {typeof device.screenshots_today === 'number'
                                      ? device.screenshots_today
                                      : '—'}
                                  </td>
                                  <td className="tabular">{formatTime(device.last_seen)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </TableFrame>
      )}
    </section>
  );
}
