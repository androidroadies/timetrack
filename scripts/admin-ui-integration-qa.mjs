import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

assert.ok(process.env.QA_LOCAL_KEY, 'Set QA_LOCAL_KEY to the publishable key from the isolated local Supabase instance.');
const output = resolve(process.env.QA_INTEGRATION_OUT || 'qa-local-results.json');
const {chromium} = await import(process.env.QA_PLAYWRIGHT || 'playwright');
const origin = 'http://localhost:5174';
const backend = 'http://127.0.0.1:54321/functions/v1/admin-api';
const browser = await chromium.launch({channel:'chrome'});
const cases = [];
const actions = [];
const run = randomUUID().slice(0,8);
const password = 'Local-only-qa-' + randomUUID();
const first = 'first-' + run + '@example.test';
const second = 'second-' + run + '@example.test';
const workerEmail = 'worker-' + run + '@example.test';
const workerName = 'QA Employee ' + run;
const shiftName = 'QA Custom Shift ' + run;
async function check(name, callback) {
  try { await callback(); cases.push({name,status:'pass'}); }
  catch (error) { cases.push({name,status:'fail', detail:error.message}); throw error; }
}
const viewport = process.env.QA_MOBILE ? {width:375,height:667} : {width:1440,height:900};
const page = await browser.newPage({viewport, serviceWorkers:'block'});
page.setDefaultTimeout(12000);
await page.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.pathname === '/functions/v1/admin-api') {
    const action = route.request().postDataJSON()?.action;
    const headers = {...route.request().headers(), apikey:process.env.QA_LOCAL_KEY};
    delete headers.origin;
    delete headers.referer;
    const response = await route.fetch({url:backend, headers});
    const status = response.status();
    actions.push({action,status});
    return route.fulfill({response});
  }
  if (url.origin === origin) return route.continue();
  if (route.request().resourceType() === 'stylesheet') return route.fulfill({contentType:'text/css',body:''});
  return route.fulfill({json:{}});
});
const nav = page.getByRole('navigation',{name:'Primary navigation'});
async function openNavigation() {
  await page.locator('main.main-area').waitFor();
  const toggle = page.getByRole('button', {name:'Toggle navigation'});
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
}
async function openSection(name) {
  await openNavigation();
  const button = nav.getByRole('button',{name,exact:true});
  if (name === 'Attendance Policy' && !(await button.count())) await nav.getByRole('button',{name:'Settings',exact:true}).click();
  await button.click();
}
async function signup(label, email) {
  await page.getByRole('tab',{name:/create organization/i}).click();
  const form = page.locator('form').filter({has:page.locator('[name=adminEmail]')});
  await form.getByLabel('Organization name').fill(label);
  await form.getByLabel('Your name').fill('Local QA Administrator');
  await form.getByLabel('Work email').fill(email);
  await form.locator('[name=adminPassword]').fill(password);
  await form.getByRole('button',{name:'Create organization',exact:true}).click();
  await page.locator('main.main-area').waitFor();
}
async function logout() {
  await openNavigation();
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await page.getByRole('heading',{name:'Admin Console',exact:true}).waitFor();
}
async function localApi(action, token, payload = {}, expectedStatus = 200) {
  const response = await fetch(backend, {
    method:'POST',
    headers:{ apikey:process.env.QA_LOCAL_KEY, 'content-type':'application/json', ...(token ? {authorization:'Bearer ' + token} : {}) },
    body:JSON.stringify({...payload,action}),
  });
  actions.push({action,status:response.status});
  const result = await response.json();
  assert.equal(response.status, expectedStatus, action + ': ' + (result.error ?? response.status));
  return result;
}
try {
  await page.goto(origin);
  await check('Local organisation signup creates a real admin session', async () => {
    await signup('First QA ' + run, first);
  });
  await check('Create and edit an employee through the local admin UI', async () => {
    await openSection('Employees');
    await page.getByRole('button',{name:'Add user',exact:true}).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('[name=name]').fill(workerName);
    await dialog.locator('[name=email]').fill(workerEmail);
    await dialog.locator('[name=password]').fill(password);
    await dialog.locator('[name=shiftId]').selectOption({label:'Day Shift, 10:30 AM – 7:30 PM'});
    await dialog.getByRole('button',{name:'Save user',exact:true}).click();
    const row = page.getByRole('row').filter({hasText:workerEmail});
    await row.waitFor();
    await row.getByRole('button',{name:/edit/i}).click();
    await dialog.locator('[name=name]').fill(workerName + ' Edited');
    await dialog.getByRole('button',{name:'Save user',exact:true}).click();
    await row.getByText(workerName + ' Edited').waitFor();
  });
  await check('Attendance report reflects the real test employee', async () => {
    await openSection('Attendance');
    await page.getByRole('cell',{name:workerName + ' Edited',exact:true}).waitFor();
  });
  let employeeSession;
  let attendance;
  await check('Assign a persisted custom shift and display it in Work Schedule', async () => {
    employeeSession = await localApi('desktop_login', null, {email:workerEmail,password});
    const admin = await page.evaluate(() => JSON.parse(sessionStorage.getItem('timetrack.admin.session')));
    const {shift} = await localApi('save_shift', admin.token, {name:shiftName,start_time:'07:45:00',end_time:'16:15:00'});
    const userId = employeeSession.user.user_id;
    const {assignments} = await localApi('list_shift_assignments', admin.token);
    const replaced = assignments.find(assignment => assignment.user_id === userId);
    await localApi('assign_shift', admin.token, {shift_id:shift.id, user_ids:[userId], effective_from:'2025-01-01', replace_assignment_id:replaced.id});
    await openSection('Work Schedule');
    await page.getByText(shiftName,{exact:true}).waitFor();
    await page.getByRole('tab',{name:/assignments/i}).click();
    await page.getByText(workerName + ' Edited',{exact:true}).first().waitFor();
  });
  await check('Employee check-in, both break transitions, and check-out persist and reach the admin report', async () => {
    const {token} = employeeSession;
    const {record: checkedIn} = await localApi('employee_check_in',token);
    assert.equal(checkedIn.shift_name_snapshot,shiftName);
    assert.ok(checkedIn.check_in_at);
    const {breakSession: started} = await localApi('employee_start_break',token);
    assert.ok(started.start_at);
    const {activeBreak} = await localApi('employee_attendance_status',token);
    assert.equal(activeBreak.id,started.id);
    const {breakSession: ended} = await localApi('employee_end_break',token);
    assert.equal(ended.id,started.id);
    assert.ok(ended.end_at);
    const {record} = await localApi('employee_check_out',token);
    assert.equal(record.id,checkedIn.id);
    assert.ok(record.check_out_at);
    attendance = record;
    await openSection('Check-In / Check-Out Report');
    await page.getByLabel('Attendance date').fill(record.attendance_date);
    const row = page.getByRole('row').filter({hasText:workerName + ' Edited'});
    await row.getByRole('cell',{name:shiftName,exact:true}).waitFor();
    assert.equal(await row.getByRole('cell',{name:/\d{2}:\d{2} [AP]M/}).count(),2);
  });
  await check('Employee session is denied access to admin dashboard and organisation-wide reports', async () => {
    await localApi('dashboard',employeeSession.token,{},403);
    await localApi('daily_attendance_report',employeeSession.token,{},403);
  });
  await check('Approve a real employee leave request in the admin UI', async () => {
    const admin = await page.evaluate(() => JSON.parse(sessionStorage.getItem('timetrack.admin.session')));
    const {leaveType} = await localApi('save_leave_type',admin.token,{name:'QA Personal Leave'});
    const leaveDate = new Date(Date.parse(attendance.attendance_date) + 86400000).toISOString().slice(0,10);
    const {request} = await localApi('apply_leave',employeeSession.token,{leave_type_id:leaveType.id,from_date:leaveDate,reason:'Isolated QA'});
    assert.equal(request.status,'pending');
    await openSection('Leaves');
    const row = page.getByRole('row').filter({hasText:workerName + ' Edited'});
    await row.getByRole('button',{name:'Approve',exact:true}).click();
    await row.getByText('approved',{exact:true}).waitFor();
  });
  await check('Attendance policy changes persist after leaving the page', async () => {
    await openSection('Attendance Policy');
    const overtime = page.getByRole('checkbox',{name:'Enable Overtime Calculation'});
    await overtime.uncheck();
    await page.getByRole('button',{name:'Save Policy',exact:true}).click();
    await page.getByText('Attendance settings saved.',{exact:true}).waitFor();
    await openSection('Employees');
    const settingsLoad = page.waitForResponse(response => response.request().postDataJSON()?.action === 'get_attendance_settings');
    await openSection('Attendance Policy');
    const {settings} = await (await settingsLoad).json();
    assert.equal(settings.overtime_enabled,false);
    await overtime.and(page.locator('input:not(:checked)')).waitFor();
  });
  await check('Second local organisation cannot see the first organisation employee via normal navigation', async () => {
    await logout();
    await signup('Second QA ' + run, second);
    await openSection('Employees');
    await page.getByRole('cell',{name:new RegExp(second)}).waitFor();
    assert.equal(await page.getByRole('row').filter({hasText:workerEmail}).count(),0);
  });
  await check('Local login restores first organisation after sign out', async () => {
    await logout();
    await page.locator('input[name=email]').fill(first);
    await page.locator('input[name=password]').fill(password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await openSection('Employees');
    await page.getByRole('row').filter({hasText:workerEmail}).waitFor();
    await logout();
  });
} catch {
  process.exitCode = 1;
} finally {
  await browser.close();
  await mkdir(dirname(output), {recursive:true});
  await writeFile(output, JSON.stringify({viewport,cases,actions},null,2));
  console.log(cases.map(({name,status}) => status + ' ' + name).join('\n'));
}
