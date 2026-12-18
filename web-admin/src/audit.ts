import type { Log, User } from './api';

export function formatActionLabel(action: string) {
  return action
    .split('_')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function auditDevice(log: Log, devices: ReadonlyMap<string, string>) {
  return log.device_name ?? (log.device_id ? devices.get(log.device_id) : undefined) ?? log.device_id;
}

export function auditDeviceKey(log: Log) {
  if (log.device_id) return `id:${log.device_id}`;
  if (log.device_name) return `name:${log.device_name}`;
}

export function filterAuditLogs(
  logs: Log[], action: string, search: string,
  users: ReadonlyMap<string, Pick<User, 'name' | 'email'>>,
  devices: ReadonlyMap<string, string>,
  deviceKey = '',
) {
  const query = search.trim().toLowerCase().replace(/\s+/g, ' ');
  return logs.filter(log => {
    // Keep exact matching when connected to an older admin API.
    if (action !== 'all' && log.action !== action) return false;
    if (deviceKey && auditDeviceKey(log) !== deviceKey) return false;
    if (!query) return true;
    const user = users.get(log.user_id);
    return [
      log.user_id, user?.name, user?.email, log.device_id, auditDevice(log, devices),
      log.action, formatActionLabel(log.action), log.details,
    ].some(value => value?.toLowerCase().includes(query));
  });
}
