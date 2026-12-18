import { describe, expect, it } from 'vitest';
import { employeeDailyActivity, reportCsv, validReportRange } from '../web-admin/src/reportUtils';

describe('activity reports', () => {
  it('totals devices per employee and date and exports the same totals', () => {
    const first = { user_id: 'u1', local_date: '2026-12-01', device_id: 'd1',
      monitored_seconds: 60, manual_pause_seconds: 0, screenshots_count: 1 };
    const rows = employeeDailyActivity([
      first,
      { ...first, device_id: 'd2', monitored_seconds: 30, idle_seconds: 15 },
      { ...first, user_id: 'u2' },
      { ...first, local_date: '2026-12-02' },
    ]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ monitored_seconds: 90, idle_seconds: 15, screenshots_count: 2 });
    expect(rows[1].monitored_seconds).toBe(60);
    expect(rows[2].monitored_seconds).toBe(60);
    expect(first.monitored_seconds).toBe(60);
    const csv = reportCsv(rows, [], false);
    expect(csv).not.toContain('"Device"');
    expect(csv).toContain('"2026-12-01","u1","","90","15"');
  });
  it('validates real calendar dates and inclusive 90-day ranges', () => {
    expect(validReportRange('2026-01-01', '2026-03-31')).toBe(true);
    expect(validReportRange('2026-01-01', '2026-04-01')).toBe(false);
    expect(validReportRange('2026-02-30', '2026-03-01')).toBe(false);
    expect(validReportRange('2026-12-02', '2026-12-01')).toBe(false);
  });
  it('escapes CSV fields and neutralizes spreadsheet formulas', () => {
    const csv = reportCsv([{ user_id: 'u1', local_date: '2026-12-01', device_name: 'PC "A"',
      monitored_seconds: 60, manual_pause_seconds: 0, screenshots_count: 1 }],
    [{ user_id: 'u1', name: '=1+1', email: 'a@example.com', role: 'employee', status: 'active' }]);
    expect(csv).toContain('"\'=1+1"');
    expect(csv).toContain('"PC ""A"""');
  });
});
