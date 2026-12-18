import { describe, expect, it } from 'vitest';
import { auditDeviceKey, filterAuditLogs } from '../web-admin/src/audit';

describe('Employee audit filters', () => {
  const users = new Map([['u', { name: 'Amal', email: 'amal@example.com' }]]);
  const devices = new Map([['d', 'Office laptop']]);
  const logs = ['employee_active', 'idle_started', 'check_in'].map(action => ({
    id: action, action, timestamp: '2026-12-15T10:00:00Z', user_id: 'u', device_id: 'd',
  }));
  const filter = (action: string, query = '') => filterAuditLogs(logs, action, query, users, devices);

  it('restricts results to the selected event and restores all events', () => {
    expect(filter('idle_started')).toEqual([logs[1]]);
    expect(filter('check_out')).toEqual([]);
    expect(filter('all')).toEqual(logs);
  });

  it('combines the event with employee and displayed device searches', () => {
    expect(filter('idle_started', 'AMAL')).toEqual([logs[1]]);
    expect(filter('idle_started', 'laptop')).toEqual([logs[1]]);
    expect(filter('idle_started', 'check in')).toEqual([]);
  });

  it('matches displayed labels and stored event names', () => {
    expect(filter('all', ' Idle   Started ')).toEqual([logs[1]]);
    expect(filter('all', 'check_in')).toEqual([logs[2]]);
  });

  it('combines the device, event, and search filters using device identity', () => {
    const selected = { ...logs[2], device_name: 'Office laptop' };
    const sameName = { ...selected, device_id: 'other' };
    const nameOnly = { ...selected, device_id: null };
    const entries = [...logs.slice(0, 2), selected, sameName, nameOnly];

    expect(filterAuditLogs(entries, 'check_in', 'amal', users, devices, auditDeviceKey(selected)))
      .toEqual([selected]);
    expect(filterAuditLogs(entries, 'all', 'laptop', users, devices, auditDeviceKey(nameOnly)))
      .toEqual([nameOnly]);
  });
});
