import type { Activity, User } from './api';

export function validReportRange(start: string, end: string): boolean {
  const valid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  return valid(start) && valid(end) && end >= start && Date.parse(end) - Date.parse(start) <= 89 * 86400000;
}

export function reportCsv(rows: Activity[], users: User[]): string {
  const names = new Map(users.map(user => [user.user_id, user]));
  const cell = (value: unknown) => {
    const text = String(value ?? '');
    // Prevent spreadsheet applications from interpreting untrusted text as formulas.
    const safe = /^[\s]*[=+@\-\t\r]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const records: unknown[][] = [
    ['Date', 'Employee', 'Email', 'Device', 'Active seconds', 'Idle seconds', 'Manual pause seconds', 'System pause seconds', 'Screenshots'],
    ...rows.map(row => {
      const user = names.get(row.user_id);
      return [row.local_date, row.employee_name ?? user?.name ?? row.user_id, row.employee_email ?? user?.email ?? '', row.device_name ?? row.device_id ?? '',
        row.monitored_seconds, row.idle_seconds ?? 0, row.manual_pause_seconds, row.system_pause_seconds ?? 0, row.screenshots_count];
    }),
  ];
  return records.map(record => record.map(cell).join(',')).join('\r\n');
}
