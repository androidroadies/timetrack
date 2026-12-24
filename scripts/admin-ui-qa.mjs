import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const { chromium, firefox, webkit } = await import(process.env.QA_PLAYWRIGHT || 'playwright');
const origin = process.env.QA_URL || 'http://localhost:5174';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname), 'Run the QA fixtures against a local TimeTrack server.');
const output = resolve(process.env.QA_OUTPUT || 'qa-results');
const channel = process.env.QA_CHANNEL || 'chrome';
const browserType = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium;
const browser = await browserType.launch(browserType === chromium ? { channel } : {});
const cases = [];
const errors = [];
const unexpected = new Set();
const viewports = [[1920,1080],[1440,900],[1366,768],[1280,720],[1024,768],[768,1024],[390,844],[375,667]];
const settings = { organization_id:'qa-org', timezone:'UTC', working_hours_start:'10:30', working_hours_end:'19:30', working_days:['Mon'], blocked_urls:[], screenshot_interval_seconds:300 };
const employee = { user_id:'qa-employee', name:'Synthetic Employee', email:'employee@example.test', role:'employee', status:'active' };
const additionalEmployees = Array.from({ length:24 }, (_, index) => ({
  ...employee, user_id:`qa-employee-${index}`, name:`Calendar Employee ${String(index + 1).padStart(2, '0')}`,
}));
const reportEmployees = [employee, { ...employee, user_id:'qa-other', name:'No Overtime' }, ...additionalEmployees];
const organization = { id:'qa-second-org', name:'Second QA Workspace', slug:'qa-second', status:'active',
  storage_provider:'supabase', created_at:'2025-12-01', admins:[], total_employees:1, active_employees:1, active_tracking_users:0 };
const shifts = [
  { name:'Day Shift', start_time:'10:30:00', end_time:'19:30:00' },
  { name:'Afternoon Shift', start_time:'12:00:00', end_time:'21:00:00' },
  { name:'Custom Shift', start_time:'07:45:00', end_time:'16:15:00' },
].map((shift, index) => ({
  id:`qa-shift-${index}`, ...shift, scheduled_duration_minutes:540, break_duration_minutes:60,
  paid_break_minutes:0, unpaid_break_minutes:60, late_grace_minutes:10, early_departure_grace_minutes:5,
  working_days:['mon','tue','wed','thu','fri'], is_default:index === 0,
}));
function sessionFor(role) {
  return {
    token:'qa-only', expires:new Date(Date.now() + 3600000).toISOString(),
    user:{ role, user_id:'qa-user', name:'QA Administrator', email:'admin@example.test',
      organization_id:'qa-org', organization_name:'QA Workspace' },
  };
}
const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAFCAIAAAD38zoCAAAADklEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const nowIso = new Date().toISOString();
const todayIso = nowIso.slice(0, 10);
const adminChatFixture = {
  settings: {
    organization_id: 'qa-org',
    chat_enabled: true,
    allow_group_creation: true,
    allow_file_sharing: true,
    allow_calls: true,
    allow_video_calls: true,
    max_file_size_bytes: 26214400,
    allowed_file_types: ['png', 'pdf', 'docx'],
    message_retention_days: 365,
    allow_after_hours: false,
    notification_policy: 'all',
    moderation_enabled: true,
  },
  stats: {
    totalEmployees: 2,
    chatEnabledEmployees: 2,
    onlineEmployees: 1,
    totalGroups: 2,
    activeGroups: 1,
    totalMessages: 1284,
    totalAttachments: 1,
    totalStorageBytes: 2_340_000,
    openReports: 1,
    totalCalls: 12,
    activeCalls: 1,
  },
  employees: [
    { id: 'qa-employee', user_id: 'qa-employee', name: 'Synthetic Employee', email: 'employee@example.test', role: 'employee', status: 'active', presence: 'online', chat_enabled: true, can_create_groups: true, can_share_files: true, can_make_calls: true },
    { id: 'qa-long', user_id: 'qa-long', name: 'Priya Venkataramanan-Krishnamurthy', email: 'priya.long.email@enterprise-example.test', role: 'employee', status: 'active', presence: 'away', chat_enabled: true, can_create_groups: false, can_share_files: true, can_make_calls: false },
  ],
  groups: [
    { id: 'qa-group-1', name: 'Engineering Core', description: 'Daily standups and release checks', created_by: 'employee@example.test', archived_at: null, last_message_at: nowIso, created_at: nowIso, member_count: 8 },
    { id: 'qa-group-2', name: 'Q4 Launch Planning & Operations Coordination', description: 'Archived coordination channel', created_by: 'admin@example.test', archived_at: nowIso, last_message_at: null, created_at: nowIso, member_count: 5 },
  ],
  sharedFiles: [
    { id: 'qa-file-1', file_name: 'Q4-Attendance-Policy-Final-v3.pdf', file_size: 2_340_000, file_ext: 'pdf', mime_type: 'application/pdf', uploader_email: 'admin@example.test', uploader_name: 'QA Administrator', created_at: nowIso },
  ],
  reports: [
    { id: 'qa-report-1', message_id: 'm1', conversation_id: 'qa-group-1', reported_by: 'employee@example.test', reason: 'Off-topic spam link', status: 'open', created_at: nowIso },
  ],
  auditEvents: [
    { id: 'qa-audit-1', actor_email: 'admin@example.test', action: 'update_settings', target_type: 'organization', target_id: 'qa-org', created_at: nowIso },
  ],
};
const fixture = {
  dashboard:{ users:[employee], devices:[], activities:[], settings },
  logout:{ ok:true },
  gallery:{ items:[], count:0, page:0, activities:[], segments:[] },
  logs:{ logs:[] }, alerts:{ alerts:[] }, report:{ rows:[] },
  admin_chat: adminChatFixture,
  list_shifts:{ shifts }, list_shift_assignments:{ assignments:[] }, list_holidays:{ holidays:[] },
  list_break_types:{ breakTypes:[] }, daily_break_report:{ sessions:[] }, monthly_break_report:{ sessions:[] },
  list_leave_types:{ leaveTypes:[] }, list_leave_requests:{ requests:[] },
  daily_attendance_report:{
    summary:{ total_employees:reportEmployees.length, present:reportEmployees.length, absent:0, late_arrivals:0, early_departures:0, on_leave:0, currently_working:0, currently_on_break:0, missing_checkouts:0 },
    rows:reportEmployees.map((user, index) => ({
      ...user, department:'QA', shift_name:'Day Shift', status:'present',
      check_in_at:'2026-12-23T10:30:00Z', check_out_at:'2026-12-23T19:30:00Z',
      gross_minutes:540, total_break_minutes:30, net_minutes:510, late_minutes:0,
      overtime_minutes:index === 0 ? 30 : 0,
    })),
  },
  get_attendance_settings:{ settings }, settings:{ settings },
  super_dashboard:{ organizations:[organization, { ...organization, id:'qa-org', name:'QA Workspace', slug:'qa-first' }],
    summary:{ total_organizations:2, active_organizations:2, inactive_organizations:0, total_employees:2, active_tracking_users:0 } },
  super_audit_logs:{ logs:[] },
};
function getFixture(body) {
  if (body.action === 'admin_chat') {
    if (body.operation === 'overview') return adminChatFixture;
    return { ok: true };
  }
  if (body.action === 'login') {
    assert.equal(body.email, 'admin@example.test');
    return sessionFor('admin');
  }
  if (body.action === 'override_attendance') {
    assert.equal(body.organization_id, 'qa-org');
    assert.equal(body.user_id, employee.user_id);
    assert.equal(body.reason, 'Synthetic correction');
    return { record:{ status:body.status } };
  }
  if (body.action === 'monthly_attendance_report') {
    const prefix = `${body.year}-${String(body.month).padStart(2, '0')}`;
    const records = [[1,'present'], [2,'absent'], [3,'half_day'], [4,'missing_checkout']].map(([day, status]) => ({
      attendance_date:`${prefix}-0${day}`, user_id:employee.user_id, status,
    }));
    return {
      employees:reportEmployees, daysInMonth:new Date(body.year, body.month, 0).getDate(), records, weeklyOffs:['sun'],
      holidays:[{ holiday_date:`${prefix}-05`, name:'QA Holiday' }],
      leaves:[{ user_id:employee.user_id, from_date:`${prefix}-06`, to_date:`${prefix}-06`, is_half_day:false }],
    };
  }
  return fixture[body.action];
}
await mkdir(output, { recursive:true });
async function check(name, callback) {
  try { await callback(); cases.push({ name, status:'pass' }); }
  catch (error) {
    cases.push({ name, status:'fail', detail:error.message });
    console.error(name, error.message.split('\n')[0]);
  }
}
async function setup(role, theme, width, height, { pinned = true, expired = false, failAttendance = false } = {}) {
  const page = await browser.newPage({ viewport:{width,height}, serviceWorkers:'block' });
  page.setDefaultNavigationTimeout(15000);
  page.setDefaultTimeout(process.env.QA_MOBILE ? 5000 : 2500);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (failAttendance && /503|service unavailable/i.test(message.text())) return;
    errors.push(message.text());
  });
  page.on('response', response => {
    if (response.status() < 400) return;
    if (failAttendance && response.status() === 503 && response.request().postDataJSON()?.action === 'daily_attendance_report') return;
    errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/functions/v1/admin-api')) {
      const body = route.request().postDataJSON();
      if (failAttendance && body.action === 'daily_attendance_report' && body.date === '2025-12-01') {
        await new Promise(resolve => setTimeout(resolve, 350));
        return route.fulfill({ status:503, json:{ error:'Synthetic attendance service unavailable' } });
      }
      let response;
      try { response = getFixture(body); }
      catch (error) { errors.push(`${body.action}: ${error.message}`); }
      if (!response) unexpected.add(body.action);
      return route.fulfill({ json:response ?? { error:'Unconfigured QA fixture' }, status:response ? 200 : 501 });
    }
    if (url.origin === new URL(origin).origin) return route.continue();
    if (route.request().resourceType() === 'stylesheet') return route.fulfill({ contentType:'text/css', body:'' });
    return route.fulfill({ json:{} });
  });
  const session = role ? sessionFor(role) : null;
  if (session && expired) session.expires = new Date(0).toISOString();
  await page.addInitScript(({session,theme,pinned}) => {
    if (!sessionStorage.getItem('qa-initialized')) {
      sessionStorage.setItem('qa-initialized', 'yes');
      localStorage.setItem('skytrack.admin.theme', theme);
      localStorage.setItem('skytrack.sidebarPinned', String(pinned));
      if (session) sessionStorage.setItem('timetrack.admin.session', JSON.stringify(session));
    }
  }, {session,theme,pinned});
  await page.goto(origin);
  return page;
}
async function layout(page) {
  await page.evaluate(() => document.fonts.ready);
  const dimensions = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(dimensions[0] <= dimensions[1] + 1, 'Document overflow ' + dimensions.join(' / '));
}
const runs = viewports.flatMap(([width,height]) => ['light','dark'].map(theme => ({width,height,theme})));
if (process.env.QA_QUICK) runs.splice(0, runs.length, {width:375,height:667,theme:'dark'}, {width:1440,height:900,theme:'light'});
if (process.env.QA_MOBILE) runs.splice(0, runs.length, ...[[390,844],[375,667],[320,568]]
  .flatMap(([width,height]) => ['light','dark'].map(theme => ({width,height,theme}))));
const captureMobile = (width, theme) => process.env.QA_MOBILE && width === 375 && theme === 'dark';
for (const {width,height,theme} of runs) {
  const size = width + 'x' + height + ' ' + theme;
  const page = await setup('admin', theme, width, height);
  const nav = page.getByRole('navigation', { name:'Primary navigation' });
  const destinations = page.locator('#workspace-sidebar .sidebar-nav button[title]:not(.nav-item-parent)');
  await destinations.first().waitFor({state:'attached'});
  const pages = await destinations.evaluateAll(buttons => buttons.map(button => button.title));
  for (const label of pages) {
    await check(size + ' ' + label, async () => {
      if (await page.locator('[aria-controls="workspace-sidebar"]').isVisible() && !(await page.locator('#workspace-sidebar').evaluate(el => el.classList.contains('open')))) {
        await page.locator('[aria-controls="workspace-sidebar"]').click();
      }
      const button = nav.getByRole('button', {name:label, exact:true});
      if (!(await button.count())) await nav.getByRole('button', {name:'Reports',exact:true}).click();
      await button.click();
      assert.equal(await page.locator('#workspace-sidebar [aria-current="page"]').getAttribute('title'), label);
      await page.getByRole('heading', {level:1, name:label, exact:true}).waitFor();
      await layout(page);
      if (captureMobile(width, theme) || [375,1440].includes(width) && ['Overview','Monthly Attendance','Break Report','Leave Report','Work Schedule','Attendance Policy','Settings'].includes(label)) {
        await page.screenshot({ path:resolve(output, width + '-' + theme + '-' + label.replaceAll(/[^a-zA-Z0-9-]+/g,'-') + '.png'), animations:'disabled', fullPage:Boolean(captureMobile(width, theme)) });
      }
    });
  }
  await page.close();
  const auth = await setup(null, theme, width, height);
  await check(size + ' Login', async () => {
    await auth.getByRole('heading', {name:'Admin Console', exact:true}).waitFor();
    await layout(auth);
    if (captureMobile(width, theme)) await auth.screenshot({path:resolve(output, '375-dark-Login.png'), animations:'disabled', fullPage:true});
  });
  await check(size + ' Create Organization', async () => {
    await auth.getByRole('tab', { name:/create organization/i }).click();
    await auth.getByRole('heading', {name:'Create Organization', exact:true}).waitFor();
    await layout(auth);
    if (captureMobile(width, theme)) await auth.screenshot({path:resolve(output, '375-dark-Create-Organization.png'), animations:'disabled', fullPage:true});
  });
  await auth.close();
  const superAdmin = await setup('super_admin', theme, width, height);
  await check(size + ' Super Admin', async () => {
    await superAdmin.getByRole('button', {name:/create organization/i}).first().waitFor();
    await layout(superAdmin);
    if (captureMobile(width, theme)) await superAdmin.screenshot({path:resolve(output, '375-dark-Super-Admin.png'), animations:'disabled', fullPage:true});
  });
  await superAdmin.close();
}
const regression = await setup('admin', 'dark', 1440, 900);
await check('Direct report URL and refresh', async () => {
  await regression.goto(origin + '/#' + encodeURIComponent('Reports/Overtime Report'));
  await regression.getByRole('cell', {name:'Synthetic Employee', exact:true}).waitFor();
  assert.equal(await regression.getByRole('cell', {name:'No Overtime', exact:true}).count(), 0);
  await regression.reload();
  assert.equal(await regression.getByRole('button', {name:'Overtime Report', exact:true}).first().getAttribute('aria-current'), 'page');
});
await check('Check-in results and correction dialog keyboard dismissal', async () => {
  await regression.getByRole('button', {name:'Check-In / Check-Out Report', exact:true}).click();
  await regression.getByRole('cell', {name:'10:30 AM', exact:true}).first().waitFor();
  const action = regression.getByRole('button', {name:'Correct', exact:true}).first();
  await action.press('Enter');
  await regression.getByRole('dialog', {name:/correct attendance/i}).waitFor();
  await regression.keyboard.press('Escape');
  await regression.getByRole('dialog', {name:/correct attendance/i}).waitFor({state:'hidden'});
  assert.ok(await action.evaluate(element => document.activeElement === element));
});
await check('Attendance search resets pagination and CSV follows the filter', async () => {
  const main = regression.locator('main');
  await main.getByRole('button', {name:'Next', exact:true}).click();
  await main.getByText(/Page 2 of 2/).waitFor();
  await main.getByRole('searchbox', {name:'Search employee...'}).fill('Synthetic Employee');
  await main.getByRole('cell', {name:'Synthetic Employee', exact:true}).waitFor();
  assert.equal(await main.getByRole('cell', {name:'No Overtime', exact:true}).count(), 0);
  const downloadResult = regression.waitForEvent('download');
  await main.getByRole('button', {name:'CSV', exact:true}).click();
  const download = await downloadResult;
  assert.match(download.suggestedFilename(), /^daily-attendance-.+\.csv$/);
  const csv = await readFile(await download.path(), 'utf8');
  assert.match(csv, /Synthetic Employee,QA,Day Shift,10:30 AM,07:30 PM/);
  assert.doesNotMatch(csv, /No Overtime/);
  await main.getByRole('searchbox', {name:'Search employee...'}).fill('No fixture matches this');
  await main.getByText('No matching attendance records').waitFor();
  await main.getByRole('button', {name:'Reset', exact:true}).click();
  await main.getByRole('cell', {name:'No Overtime', exact:true}).waitFor();
});
await check('Attendance correction validates the reason and submits synthetic data', async () => {
  await regression.getByRole('button', {name:'Correct', exact:true}).first().press('Enter');
  const dialog = regression.getByRole('dialog', {name:/correct attendance/i});
  await dialog.getByLabel('Status', {exact:true}).selectOption('half_day');
  await dialog.getByLabel('Mandatory Reason').fill('   ');
  await dialog.getByRole('button', {name:'Save Correction'}).click();
  await dialog.getByRole('alert').getByText('Enter a reason for the attendance correction.').waitFor();
  await dialog.getByLabel('Mandatory Reason').fill('Synthetic correction');
  const correctionRequest = regression.waitForRequest(request => request.postDataJSON()?.action === 'override_attendance');
  await dialog.getByRole('button', {name:'Save Correction'}).click();
  assert.equal((await correctionRequest).postDataJSON().status, 'half_day');
  await regression.getByText('Attendance corrected and logged in audit trail.').waitFor();
});
await check('Theme switch and browser reload preserve the selected theme', async () => {
  await regression.getByRole('button', {name:'Toggle color theme'}).press('Enter');
  assert.equal(await regression.locator('html').getAttribute('data-theme'), 'light');
  await regression.reload();
  await regression.getByRole('navigation', {name:'Primary navigation'}).waitFor();
  assert.equal(await regression.locator('html').getAttribute('data-theme'), 'light');
});
await check('Work Schedule displays standard and custom shift times with exact duration', async () => {
  await regression.getByRole('button', {name:'Work Schedule',exact:true}).click();
  for (const time of ['10:30 AM – 07:30 PM', '12:00 PM – 09:00 PM', '07:45 AM – 04:15 PM']) {
    await regression.getByText(time, {exact:false}).waitFor();
  }
  // 510m or 540m should use exact Xh YYm duration formatting
  await regression.getByText('(9h 00m)', {exact:false}).first().waitFor();
});
await check('Report tabs, exports and form controls use the shared styles', async () => {
  const nav = regression.getByRole('navigation', {name:'Primary navigation'});
  const main = regression.locator('main');
  async function hasVariant(control, variant) {
    assert.ok(await control.evaluate((button, variant) =>
      button.classList.contains('btn') && button.classList.contains(variant), variant));
  }
  async function hasInputStyle(control, className) {
    assert.ok(await control.evaluate((element, className) => {
      const style = getComputedStyle(element);
      return element.classList.contains(className) && parseFloat(style.height) >= parseFloat(style.getPropertyValue('--control-h'));
    }, className));
  }
  await nav.getByRole('button', {name:'Break Report',exact:true}).click();
  const breakTabs = main.getByRole('tablist', {name:'Break report view'});
  const monthly = breakTabs.getByRole('tab', {name:'Monthly Report'});
  await hasVariant(monthly, 'btn-secondary');
  await monthly.click();
  await hasVariant(monthly, 'btn-primary');
  await hasVariant(main.getByRole('button', {name:'Export CSV'}), 'btn-secondary');
  await main.getByText('No break sessions for this period', {exact:true}).waitFor();
  await breakTabs.getByRole('tab', {name:'Break Settings'}).click();
  await hasVariant(main.getByRole('button', {name:'Save Break Type'}), 'btn-primary');
  await hasInputStyle(main.getByRole('textbox', {name:'Break Type Name'}), 'input');
  await nav.getByRole('button', {name:'Leave Report',exact:true}).click();
  await hasVariant(main.getByRole('button', {name:'Export CSV'}), 'btn-secondary');
  await main.getByText('No leave requests', {exact:true}).waitFor();
  await main.getByRole('tab', {name:'Requests'}).click();
  await hasVariant(main.getByRole('button', {name:'Add Approved Leave'}), 'btn-primary');
  await hasInputStyle(main.getByRole('combobox', {name:'Leave Type'}), 'select');
  await nav.getByRole('button', {name:'Work Schedule',exact:true}).click();
  await main.getByRole('button', {name:'Create Custom Shift',exact:true}).click();
  const dialog = regression.getByRole('dialog');
  await hasVariant(dialog.getByRole('button', {name:'Cancel'}), 'btn-secondary');
  await hasVariant(dialog.getByRole('button', {name:'Save Shift'}), 'btn-primary');
  await hasInputStyle(dialog.getByRole('textbox', {name:'Shift Name'}), 'input');
  await dialog.getByRole('button', {name:'Cancel'}).click();
  await nav.getByRole('button', {name:'Attendance Policy',exact:true}).click();
  await hasVariant(main.getByRole('button', {name:'Save Policy'}), 'btn-primary');
  await hasInputStyle(main.getByRole('textbox', {name:'Organization Timezone'}), 'input');
});
await regression.close();

const failure = await setup('admin', 'dark', 1440, 900, {failAttendance:true});
await check('Slow attendance response shows loading, errors, and recovers after date change', async () => {
  await failure.getByRole('button', {name:'Attendance',exact:true}).click();
  const date = failure.getByLabel('Attendance date');
  await date.fill('2025-12-01');
  await failure.getByText('Loading attendance…').waitFor();
  await failure.getByRole('alert').getByText('Synthetic attendance service unavailable').waitFor();
  await date.fill('2025-12-02');
  await failure.getByRole('cell', {name:'Synthetic Employee',exact:true}).waitFor();
  assert.equal(await failure.getByText('Synthetic attendance service unavailable').count(), 0);
});
await failure.close();

const mobile = await setup('admin', 'dark', 375, 667, {pinned:false});
await check('Mobile drawer restores readable navigation from a collapsed desktop preference', async () => {
  const trigger = mobile.getByRole('button', {name:'Toggle navigation'});
  const nav = mobile.getByRole('navigation', {name:'Primary navigation'});
  await nav.waitFor({state:'hidden'});
  await trigger.press('Enter');
  await nav.getByText('Work Schedule', {exact:true}).waitFor();
  await mobile.keyboard.press('Escape');
  await nav.waitFor({state:'hidden'});
  assert.ok(await trigger.evaluate(element => document.activeElement === element));
});
await check('Mobile monthly calendar displays a paginated 31-day matrix with distinct statuses', async () => {
  await mobile.goto(origin + '/#' + encodeURIComponent('Reports/Monthly Attendance'));
  await mobile.getByLabel('Attendance year').fill('2025');
  await mobile.getByLabel('Attendance month').selectOption('12');
  const region = mobile.getByRole('region', {name:'Monthly attendance calendar'});
  const row = region.getByRole('row').filter({hasText:'Synthetic Employee'});
  for (const label of ['Present','Absent','Half Day','Missing Check-Out','Holiday','Approved Leave','Weekly Off']) {
    await row.getByRole('cell', {name:label, exact:true}).first().waitFor();
  }
  await region.getByRole('columnheader', {name:'31', exact:true}).waitFor();
  assert.equal(await region.getByRole('rowheader').count(), 20);
  const employeeName = region.getByRole('rowheader', {name:'Calendar Employee 01',exact:true});
  assert.ok(await employeeName.locator('span').evaluate(element => element.scrollWidth <= element.clientWidth));
  assert.ok(await region.evaluate(element => element.scrollWidth > element.clientWidth));
  await layout(mobile);
  await mobile.screenshot({ path:resolve(output, '375-dark-Monthly-Attendance-populated.png'), animations:'disabled', fullPage:true });
  await mobile.getByRole('button', {name:'Next',exact:true}).click();
  assert.equal(await region.getByRole('rowheader').count(), 6);
});
await check('Mobile header keeps download links available without expanding the page header by default', async () => {
  const actions = mobile.locator('.workspace-header-actions');
  await actions.locator('.desktop-download-links').waitFor({state:'hidden'});
  const downloads = actions.locator('details');
  const windows = downloads.getByRole('link', {name:'Windows',exact:true});
  await windows.waitFor({state:'hidden'});
  await downloads.getByText('Desktop apps', {exact:true}).press('Enter');
  await windows.waitFor();
  await downloads.getByRole('link', {name:'Mac · Apple silicon',exact:true}).waitFor();
  await downloads.getByRole('link', {name:'Mac · Intel',exact:true}).waitFor();
  await layout(mobile);
  await downloads.getByText('Desktop apps', {exact:true}).press('Enter');
  await windows.waitFor({state:'hidden'});
});
await check('320px Timeline keeps both toolbars within the page and the matrix scrollable', async () => {
  await mobile.setViewportSize({width:320,height:568});
  await mobile.goto(origin + '/#Timeline');
  const toolbar = mobile.locator('.timeline-toolbar');
  await toolbar.getByLabel('Timeline date').waitFor();
  assert.ok(await toolbar.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  const matrix = mobile.locator('.timeline-matrix-wrap');
  assert.ok(await matrix.evaluate(element => element.scrollWidth > element.clientWidth));
  await layout(mobile);
  await mobile.screenshot({path:resolve(output, '320-dark-Timeline.png'), animations:'disabled', fullPage:true});
});
await check('Wrapped Reports labels fit their mobile navigation rows', async () => {
  await mobile.getByRole('button', {name:'Toggle navigation'}).click();
  const submenu = mobile.getByRole('group', {name:'Reports submenu'});
  const reports = submenu.getByRole('button');
  const rows = await reports.evaluateAll(buttons => buttons.map(button => {
    const row = button.getBoundingClientRect();
    const icon = button.querySelector('svg').getBoundingClientRect();
    const label = button.querySelector('span').getBoundingClientRect();
    return { height:row.height, iconWidth:icon.width, top:row.top, bottom:row.bottom, labelTop:label.top, labelBottom:label.bottom };
  }));
  assert.equal(rows.length, 7);
  for (const [index, row] of rows.entries()) {
    assert.ok(row.height >= 44 && row.iconWidth >= 15);
    assert.ok(row.labelTop >= row.top + 6 && row.labelBottom <= row.bottom - 6);
    if (index > 0) assert.ok(row.top >= rows[index - 1].bottom);
  }
  await mobile.keyboard.press('Escape');
});
await check('Mobile dark Gallery keeps picker and selected employee on themed surfaces', async () => {
  await mobile.goto(origin + '/#Gallery');
  const picker = mobile.getByRole('complementary', {name:'Screenshot employees'});
  const search = picker.getByRole('searchbox', {name:'Search users...'});
  await search.waitFor();
  assert.equal(await search.evaluate(element => getComputedStyle(element).fontSize), '16px');
  const employee = picker.getByRole('button', {name:/Synthetic Employee/});
  assert.equal(await employee.getAttribute('aria-pressed'), 'true');
  const [surface, nameColor] = await picker.evaluate(element => [
    getComputedStyle(element).backgroundColor,
    getComputedStyle(element.querySelector('.gallery-user')).color,
  ]);
  assert.notEqual(surface, 'rgb(255, 255, 255)');
  assert.notEqual(surface, nameColor);
  await layout(mobile);
});
await mobile.close();

const auth = await setup('admin', 'dark', 1440, 900, {expired:true});
await check('Expired stored session, password visibility, fixture login, and logout', async () => {
  await auth.getByRole('heading', {name:'Admin Console', exact:true}).waitFor();
  const password = auth.locator('input[name="password"]');
  await auth.getByLabel('Email', {exact:true}).fill('admin@example.test');
  await password.fill('synthetic-password');
  await auth.getByRole('button', {name:'Show password'}).click();
  assert.equal(await password.getAttribute('type'), 'text');
  await auth.getByRole('button', {name:'Hide password'}).click();
  assert.equal(await password.getAttribute('type'), 'password');
  await auth.getByRole('button', {name:'Sign in',exact:true}).click();
  await auth.getByRole('navigation', {name:'Primary navigation'}).waitFor();
  await auth.getByRole('button', {name:'Sign out',exact:true}).click();
  await auth.getByRole('heading', {name:'Admin Console', exact:true}).waitFor();
  assert.equal(await auth.evaluate(() => sessionStorage.getItem('timetrack.admin.session')), null);
});
await auth.close();

const superAdmin = await setup('super_admin', 'dark', 1440, 900);
await check('Super Admin organisation dialog uses the shared modal and restores focus', async () => {
  const create = superAdmin.getByRole('button', {name:'Create Organization',exact:true});
  await create.press('Enter');
  const dialog = superAdmin.getByRole('dialog', {name:'Create Organization',exact:true});
  await dialog.getByRole('textbox', {name:'Organization Name *',exact:true}).waitFor();
  await superAdmin.screenshot({path:resolve(output, '1440-dark-Create-Organization-dialog.png'), animations:'disabled'});
  await superAdmin.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.ok(await create.evaluate(element => document.activeElement === element));
});
await check('Super Admin organisation switched in the UI scopes attendance API requests', async () => {
  const row = superAdmin.getByRole('row').filter({hasText:'Second QA Workspace'});
  await row.getByRole('button', {name:'View', exact:true}).click();
  await superAdmin.getByText('Viewing Organization:').waitFor();
  const attendance = superAdmin.waitForRequest(request => request.postDataJSON()?.action === 'daily_attendance_report');
  await superAdmin.getByRole('button', {name:'Attendance', exact:true}).click();
  assert.equal((await attendance).postDataJSON().organization_id, organization.id);
  await superAdmin.getByRole('button', {name:'Back to Super Admin',exact:false}).click();
  await superAdmin.getByRole('button', {name:/Audit Log/}).click();
});
await superAdmin.close();

// Extended QA scenarios covering populated dashboards, dark-mode contrast, collapsed sidebar,
// gallery lightbox filtering, alerts deduplication, employee drawer online count, active breaks,
// leave multi-day & confirmations, communication responsiveness, and Super Admin theme toggle.
const populatedPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
populatedPage.setDefaultNavigationTimeout(15000);
populatedPage.setDefaultTimeout(5000);
populatedPage.on('pageerror', error => errors.push(error.message));
populatedPage.on('console', message => {
  if (message.type() === 'error') errors.push(message.text());
});
const populatedUsers = [
  { user_id: 'qa-admin-2', name: 'Admin First', email: 'admin-first@example.test', role: 'admin', status: 'active' },
  { user_id: 'u-emp-1', name: 'Aarav Sharma', email: 'aarav@example.test', role: 'employee', status: 'active' },
  { user_id: 'u-emp-2', name: 'Priya Venkataramanan-Krishnamurthy', email: 'priya.long.address@enterprise-example.test', role: 'employee', status: 'active' },
];
const populatedDevices = [
  { user_id: 'u-emp-1', device_id: 'dev-1', device_name: 'Aarav-MacBook', os: 'macOS 15.2', status: 'monitoring', is_idle: false, local_date: todayIso, monitored_seconds: 18000, idle_seconds: 1200, active_input_seconds: 16200, screenshots_today: 24, last_seen: new Date().toISOString() },
];
const populatedActivities = [
  { user_id: 'u-emp-1', device_id: 'dev-1', device_name: 'Aarav-MacBook', local_date: todayIso, monitored_seconds: 18000, idle_seconds: 1200, active_input_seconds: 16200, manual_pause_seconds: 600, system_pause_seconds: 0, screenshots_count: 24 },
];
const populatedShots = [
  { id: 'sh-1', device_id: 'dev-1', captured_at: `${todayIso}T06:00:00Z`, device_name: 'Aarav-MacBook', monitor: 1, width: 1920, height: 1080, url: samplePng, is_flagged: false, flagged_by: null },
  { id: 'sh-2', device_id: 'dev-1', captured_at: `${todayIso}T06:15:00Z`, device_name: 'Aarav-MacBook', monitor: 1, width: 1920, height: 1080, url: samplePng, is_flagged: true, flagged_by: 'other-admin' },
  { id: 'sh-3', device_id: 'dev-1', captured_at: `${todayIso}T06:30:00Z`, device_name: 'Aarav-MacBook', monitor: 2, width: 2560, height: 1440, url: samplePng, is_flagged: true, flagged_by: 'qa-user' },
];
await populatedPage.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.pathname.endsWith('/functions/v1/admin-api')) {
    const body = route.request().postDataJSON();
    if (body.action === 'dashboard') {
      return route.fulfill({
        json: {
          users: populatedUsers,
          devices: populatedDevices,
          activities: populatedActivities,
          segments: [{ id: 'seg-1', user_id: 'u-emp-1', device_id: 'dev-1', type: 'monitoring', start_at: `${todayIso}T05:00:00Z`, end_at: `${todayIso}T09:00:00Z`, duration_seconds: 14400 }],
          date: todayIso,
          settings: { ...settings, timezone: 'Asia/Kolkata' },
          usage: {
            totalSeconds: 10800,
            websiteSeconds: 3600,
            apps: [{ label: 'VS Code', seconds: 7200 }, { label: 'Chrome', seconds: 3600 }],
            sites: [{ label: 'github.com', seconds: 3600 }],
          },
        },
      });
    }
    if (body.action === 'gallery') {
      return route.fulfill({
        json: {
          items: populatedShots,
          count: populatedShots.length,
          page: 0,
          currentAdminId: 'qa-user',
          activities: populatedActivities,
          segments: [],
          applicationLogs: [{ id: 'al-1', user_id: 'u-emp-1', device_id: 'dev-1', local_date: todayIso, window_start: `${todayIso}T06:25:00Z`, window_end: `${todayIso}T06:35:00Z`, app_name: 'VS Code', window_title: 'main.tsx', url: null, duration_seconds: 600 }],
        },
      });
    }
    if (body.action === 'alerts') {
      return route.fulfill({
        json: {
          alerts: [
            { id: 'al-1', type: 'new_website', timestamp: nowIso, userId: 'u-emp-1', employeeName: 'Aarav Sharma', employeeEmail: 'aarav@example.test', title: 'reddit.com', detail: 'Chrome', appName: 'Chrome', url: 'https://reddit.com', driveLetter: null, deviceName: 'Aarav-MacBook' },
            { id: 'al-2', type: 'new_website', timestamp: nowIso, userId: 'u-emp-1', employeeName: 'Aarav Sharma', employeeEmail: 'aarav@example.test', title: 'reddit.com', detail: 'Duplicate visit', appName: 'Chrome', url: 'https://reddit.com', driveLetter: null, deviceName: 'Aarav-MacBook' },
            { id: 'al-3', type: 'usb_connected', timestamp: nowIso, userId: 'u-emp-2', employeeName: 'Priya Venkataramanan-Krishnamurthy', employeeEmail: 'priya.long.address@enterprise-example.test', title: 'SanDisk USB', detail: 'Drive E:', appName: null, url: null, driveLetter: 'E:', deviceName: 'Win-PC' },
          ],
        },
      });
    }
    if (body.action === 'daily_break_report') {
      return route.fulfill({
        json: {
          sessions: [
            { id: 'br-1', user_id: 'u-emp-1', break_type_name: 'Lunch Break', is_paid: false, allowed_minutes: 60, start_at: new Date(Date.now() - 600_000).toISOString(), end_at: null, duration_minutes: 10, excess_minutes: 0, user: { name: 'Aarav Sharma', email: 'aarav@example.test' } },
          ],
        },
      });
    }
    if (body.action === 'list_leave_types') {
      return route.fulfill({ json: { leaveTypes: [{ id: 'lt-1', name: 'Annual Leave', code: 'AL', is_paid: true, default_annual_quota: 12 }] } });
    }
    if (body.action === 'list_leave_requests') {
      return route.fulfill({
        json: {
          requests: [{ id: 'lr-1', user_id: 'u-emp-1', leave_type_name: 'Annual Leave', from_date: todayIso, to_date: todayIso, total_days: 1, reason: 'Family event', status: 'pending', created_at: nowIso, reviewed_at: null, remarks: null, user: { name: 'Aarav Sharma', email: 'aarav@example.test' } }],
        },
      });
    }
    if (body.action === 'admin_chat') return route.fulfill({ json: body.operation === 'overview' ? adminChatFixture : { ok: true } });
    return route.fulfill({ json: getFixture(body) ?? { ok: true } });
  }
  if (url.origin === new URL(origin).origin) return route.continue();
  if (route.request().resourceType() === 'stylesheet') return route.fulfill({ contentType: 'text/css', body: '' });
  return route.fulfill({ json: {} });
});
await populatedPage.addInitScript(({ session }) => {
  localStorage.setItem('skytrack.admin.theme', 'dark');
  localStorage.setItem('skytrack.sidebarPinned', 'true');
  sessionStorage.setItem('timetrack.admin.session', JSON.stringify(session));
}, { session: sessionFor('admin') });
await populatedPage.goto(origin);

await check('Overview progress bars and Work Trends SVG Y-axis ticks remain visible in dark mode', async () => {
  await populatedPage.getByRole('heading', { level: 1, name: 'Overview' }).waitFor();
  const barColors = await populatedPage.evaluate(() => {
    const presentBar = document.querySelector('.overview-green .overview-track > span');
    const appsBar = document.querySelector('.overview-bars .overview-track > span');
    return [
      presentBar ? getComputedStyle(presentBar).backgroundColor : '',
      appsBar ? getComputedStyle(appsBar).backgroundColor : '',
    ];
  });
  assert.notEqual(barColors[0], 'rgba(0, 0, 0, 0)');
  assert.notEqual(barColors[1], 'rgba(0, 0, 0, 0)');
  await populatedPage.getByRole('tab', { name: 'Work trends' }).click();
  await populatedPage.getByText('Attendance Trend').waitFor();
  const tickFill = await populatedPage.evaluate(() => {
    const text = document.querySelector('.trend-svg text');
    return text ? getComputedStyle(text).fill : '';
  });
  assert.notEqual(tickFill, 'rgb(0, 0, 0)');
});

await check('Collapsed sidebar preserves main alignment, displays tooltips, and opens Reports popover', async () => {
  await populatedPage.getByRole('button', { name: 'Collapse sidebar' }).click();
  await populatedPage.waitForFunction(() => {
    const el = document.querySelector('#workspace-sidebar');
    return el && Math.round(el.getBoundingClientRect().width) === 68;
  });
  const sidebarWidth = await populatedPage.locator('#workspace-sidebar').evaluate(el => el.getBoundingClientRect().width);
  assert.ok(sidebarWidth <= 72, 'Expected collapsed sidebar width <= 72, got ' + sidebarWidth);
  await populatedPage.locator('#workspace-sidebar .nav-item[title="Employees"]').hover();
  await populatedPage.getByRole('tooltip').getByText('Employees', { exact: true }).waitFor();
  const widthAfterHover = await populatedPage.locator('#workspace-sidebar').evaluate(el => el.getBoundingClientRect().width);
  assert.equal(Math.round(widthAfterHover), Math.round(sidebarWidth));
  await populatedPage.locator('#workspace-sidebar .nav-item-parent[title="Reports"]').click();
  const menu = populatedPage.getByRole('menu', { name: 'Reports' });
  await menu.waitFor();
  await menu.getByRole('menuitem', { name: 'Daily Attendance' }).click();
  await populatedPage.getByRole('heading', { level: 1, name: 'Daily Attendance' }).waitFor();
  await populatedPage.getByRole('navigation', { name: 'Breadcrumb' }).waitFor();
  await populatedPage.getByRole('button', { name: 'Expand sidebar' }).click();
});

await check('Gallery Flagged By Me filter opens exact screenshot in dark-themed Lightbox', async () => {
  await populatedPage.getByRole('button', { name: 'Gallery', exact: true }).click();
  await populatedPage.locator('.gallery-user').filter({ hasText: 'Aarav Sharma' }).click();
  await populatedPage.locator('.shot-card').first().waitFor();
  await populatedPage.getByRole('tab', { name: 'Flagged By Me' }).click();
  assert.equal(await populatedPage.locator('.shot-card').count(), 1);
  // Ensure no nested buttons inside shot-thumb-btn
  assert.equal(await populatedPage.locator('.shot-thumb-btn button').count(), 0);
  await populatedPage.locator('.shot-thumb-btn').first().click();
  const lightbox = populatedPage.locator('.lightbox');
  await lightbox.waitFor();
  await lightbox.getByText('Display 2').first().waitFor();
  const [logsBg, metaBg] = await lightbox.evaluate(el => [
    getComputedStyle(el.querySelector('.lightbox-logs')).backgroundColor,
    getComputedStyle(el.querySelector('.lightbox-meta-bar')).backgroundColor,
  ]);
  assert.notEqual(logsBg, 'rgb(255, 255, 255)');
  assert.notEqual(metaBg, 'rgb(255, 255, 255)');
  await populatedPage.keyboard.press('Escape');
});

await check('Alerts deduplicates counts to match table rows and uses semantic badge styles', async () => {
  await populatedPage.getByRole('button', { name: 'Alerts', exact: true }).click();
  await populatedPage.getByText('SanDisk USB').waitFor();
  assert.equal(await populatedPage.locator('tbody tr').count(), 2);
  await populatedPage.getByRole('tab', { name: 'All (2)' }).waitFor();
  assert.equal(await populatedPage.locator('.table-wrap .table-wrap').count(), 0);
  const badgeClasses = await populatedPage.locator('tbody .badge').evaluateAll(els => els.map(e => e.className));
  assert.ok(badgeClasses.some(c => c.includes('accent')) && badgeClasses.some(c => c.includes('warning')));
});

await check('Employee Detail Drawer reports active online devices accurately and Devices click stops propagation', async () => {
  await populatedPage.getByRole('button', { name: 'Devices', exact: true }).click();
  await populatedPage.getByRole('button', { name: 'Aarav Sharma', exact: true }).click();
  const drawer = populatedPage.locator('.emp-drawer');
  await drawer.waitFor();
  await drawer.getByText('1 / 1').waitFor();
  await populatedPage.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  assert.equal(await populatedPage.locator('.devices-subrow').count(), 0);
});

await check('Breaks displays live active break timer and Leaves supports multi-day + Reject confirmation', async () => {
  await populatedPage.getByRole('button', { name: 'Breaks', exact: true }).click();
  await populatedPage.getByText('On Break', { exact: true }).waitFor();
  await populatedPage.getByLabel('Active break timer').waitFor();
  await populatedPage.getByRole('button', { name: 'Leaves', exact: true }).click();
  await populatedPage.getByLabel('To Date').waitFor();
  await populatedPage.getByRole('button', { name: 'Reject', exact: true }).click();
  const confirm = populatedPage.getByRole('dialog', { name: 'Reject Leave Request' });
  await confirm.waitFor();
  await populatedPage.keyboard.press('Escape');
  await confirm.waitFor({ state: 'hidden' });
});

await check('Communication module renders themed tables, call permissions, disabled states, and Delete Group confirmation', async () => {
  await populatedPage.getByRole('button', { name: 'Chat Overview', exact: true }).click();
  await populatedPage.getByRole('checkbox', { name: 'Enable chat access for Synthetic Employee' }).waitFor();
  await populatedPage.getByRole('checkbox', { name: 'Allow voice and video calls for Synthetic Employee' }).waitFor();
  await populatedPage.getByText('1,284').waitFor();
  await populatedPage.getByRole('button', { name: 'Chat Settings', exact: true }).click();
  const callToggle = populatedPage.getByLabel('Allow voice & group calls in chat');
  const videoToggle = populatedPage.getByLabel('Allow video cameras during chat calls');
  await callToggle.uncheck();
  assert.equal(await videoToggle.isDisabled(), true);
  const rowOpacity = await videoToggle.evaluate(el => parseFloat(getComputedStyle(el.closest('label')).opacity));
  assert.ok(rowOpacity < 0.7, 'Expected disabled checkbox row to visually dim, got opacity ' + rowOpacity);
  await populatedPage.getByRole('button', { name: 'Groups', exact: true }).click();
  await populatedPage.getByRole('button', { name: 'Delete', exact: true }).first().click();
  const dialog = populatedPage.getByRole('dialog', { name: 'Delete Group' });
  await dialog.waitFor();
  await populatedPage.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
});

await check('Employees Delete action opens shared confirmation dialog and dismisses on Escape', async () => {
  await populatedPage.getByRole('button', { name: 'Employees', exact: true }).click();
  const delBtn = populatedPage.getByRole('button', { name: 'Delete Aarav Sharma' });
  await delBtn.click();
  const dialog = populatedPage.getByRole('dialog', { name: 'Delete employee' });
  await dialog.waitFor();
  await populatedPage.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
});

await check('Daily Attendance uses TableFrame rows-per-page selector and keeps Correct action visible at 1440px', async () => {
  await populatedPage.getByRole('button', { name: 'Attendance', exact: true }).click();
  await populatedPage.getByLabel('Daily attendance rows per page').waitFor();
  const tableWrap = populatedPage.locator('.table-wrap').first();
  const overflow = await tableWrap.evaluate(el => el.scrollWidth - el.clientWidth);
  assert.ok(overflow <= 2, 'Expected Daily Attendance table to fit at 1440px, overflow=' + overflow);
});

await check('Settings sticky footer uses themed background and tracks unsaved changes', async () => {
  await populatedPage.getByRole('button', { name: 'Settings', exact: true }).click();
  const footerBg = await populatedPage.locator('.settings-footer-sticky').evaluate(el => getComputedStyle(el).backgroundColor);
  assert.notEqual(footerBg, 'rgba(0, 0, 0, 0)');
  await populatedPage.locator('input[name="retention_days"]').fill('120');
  await populatedPage.getByText('Unsaved changes').waitFor();
});

await check('Super Admin supports theme switching, accessible icon-only action buttons, and mobile pagination', async () => {
  const sa = await setup('super_admin', 'dark', 1440, 900);
  await sa.getByRole('button', { name: 'Toggle color theme' }).click();
  assert.equal(await sa.locator('html').getAttribute('data-theme'), 'light');
  await sa.getByRole('button', { name: /Edit Second QA Workspace/ }).waitFor();
  await sa.close();

  // Verify mobile Super Admin card pagination works with 24 organizations
  const saMobile = await browser.newPage({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });
  await saMobile.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/functions/v1/admin-api')) {
      const body = route.request().postDataJSON();
      if (body.action === 'super_dashboard') {
        const many = Array.from({ length: 24 }, (_, idx) => ({
          ...organization, id: `qa-org-${idx + 1}`, name: `Org ${idx + 1}`, slug: `org-${idx + 1}`,
        }));
        return route.fulfill({ json: { organizations: many, summary: { total_organizations: 24, active_organizations: 24, inactive_organizations: 0, total_employees: 48, active_tracking_users: 4 } } });
      }
      if (body.action === 'super_audit_logs') return route.fulfill({ json: { logs: [] } });
      return route.fulfill({ json: { ok: true } });
    }
    if (url.origin === new URL(origin).origin) return route.continue();
    return route.fulfill({ status: 200, body: '' });
  });
  await saMobile.addInitScript(({ session }) => {
    localStorage.setItem('skytrack.admin.theme', 'dark');
    sessionStorage.setItem('timetrack.admin.session', JSON.stringify(session));
  }, { session: sessionFor('super_admin') });
  await saMobile.goto(origin);
  const mobileCards = saMobile.locator('.sa-mobile-cards');
  await mobileCards.getByText('Page 1 of 2').waitFor();
  await mobileCards.getByRole('button', { name: 'Next', exact: true }).click();
  await mobileCards.getByText('Page 2 of 2').waitFor();
  assert.equal(await saMobile.locator('.sa-mobile-card').count(), 4);
  await layout(saMobile);
  await saMobile.close();
});
await populatedPage.close();

await browser.close();
await writeFile(resolve(output, 'results.json'), JSON.stringify({channel, origin, cases, errors:[...new Set(errors)], unexpected:[...unexpected]}, null, 2));
console.log(channel, cases.length, 'cases,', cases.filter(item => item.status === 'fail').length, 'failed');
if (cases.some(item => item.status === 'fail') || errors.length || unexpected.size) process.exitCode = 1;
