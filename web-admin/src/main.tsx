import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, ApiError, configured, readSession, saveSession, type Session, type Dashboard, type User, type Shot, type Log, type Segment } from './api';
import './style.css';

type Tab = 'Overview' | 'Employees' | 'Gallery' | 'Settings' | 'Audit log';
const tabs: Tab[] = ['Overview', 'Employees', 'Gallery', 'Settings', 'Audit log'];
function dateKey(zone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return [part('year'), part('month'), part('day')].join('-');
}
function duration(seconds: number) {
  return Math.floor(seconds / 3600) + 'h ' + Math.floor(seconds % 3600 / 60) + 'm';
}
function activityPercent(activeInput: number, monitored: number, idle: number) {
  const total = monitored + idle;
  if (total <= 0) return '—';
  return Math.min(100, Math.round((activeInput / total) * 100)) + '%';
}
function stamp(value: string | null, zone: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(undefined, { timeZone: zone });
}
function Badge({ children }: { children: ReactNode }) {
  const active = ['monitoring', 'Active', 'active', 'Online', 'checked_in'].includes(String(children));
  return <span className={'badge ' + (active ? 'positive' : '')}>{children}</span>;
}
function deviceLabel(device: { status: string; is_idle?: boolean }) {
  if (device.status === 'monitoring') return device.is_idle ? 'Idle' : 'Active';
  if (device.status === 'idle') return 'Checked out';
  return device.status;
}
function segmentLabel(type: string) {
  if (type === 'monitoring') return 'Active';
  if (type === 'idle') return 'Idle';
  if (type === 'paused_manual') return 'Manual pause';
  if (type === 'paused_system') return 'System pause';
  return type;
}
function App() {
  const [session, setSession] = useState<Session | null>(readSession);
  const [tab, setTab] = useState<Tab>('Overview');
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState('');
  const [date, setDate] = useState(dateKey());
  const [shots, setShots] = useState<Shot[]>([]);
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(0);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [galleryLoaded, setGalleryLoaded] = useState(false);
  const [logs, setLogs] = useState<Log[]>([]);
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [preview, setPreview] = useState<Shot | null>(null);
  const token = session?.token;
  const zone = data?.settings.timezone ?? 'Asia/Kolkata';
  const call = useCallback(async <T,>(action: string, payload: Record<string, unknown> = {}) => {
    try { return await api<T>(action, token, payload); }
    catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        saveSession(null); setSession(null); setData(null);
      }
      throw e;
    }
  }, [token]);
  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  }, []);
  const refresh = useCallback(async () => {
    const result = await call<Dashboard>('dashboard');
    setData(result);
    setSelected(prev => prev || result.users.find(u => u.role === 'employee')?.user_id || '');
  }, [call]);
  useEffect(() => { if (token) void run(refresh); }, [token, refresh, run]);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await run(async () => {
      const next = await api<Session>('login', undefined, { email: form.get('email'), password: form.get('password') });
      saveSession(next); setSession(next); setTab('Overview');
    });
  }
  async function logout() {
    await run(async () => {
      try { await call('logout'); } finally {
        saveSession(null); setSession(null); setData(null); setShots([]); setLogs([]); setEditing(null); setPreview(null);
      }
    });
  }
  async function loadGallery(nextPage = 0) {
    if (!selected) { setError('Select an employee first.'); return; }
    await run(async () => {
      const result = await call<{ items: Shot[]; count: number; segments: Segment[] }>('gallery', { userId: selected, date, page: nextPage });
      setShots(result.items); setCount(result.count); setPage(nextPage);
      setSegments(result.segments); setGalleryLoaded(true);
    });
  }
  function navigate(next: Tab) {
    setTab(next); setError(''); setNotice(''); setPreview(null);
    if (next === 'Gallery') { setShots([]); setCount(0); setPage(0); setSegments([]); setGalleryLoaded(false); }
    if (next === 'Audit log') void run(async () => setLogs((await call<{ logs: Log[] }>('logs')).logs));
  }
  async function saveUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await run(async () => {
      await call('save_user', { userId: editing && editing !== 'new' ? editing.user_id : undefined,
        name: f.get('name'), email: f.get('email'), role: f.get('role'), status: f.get('status'), password: f.get('password') });
      setEditing(null); await refresh(); setNotice('Employee record saved.');
    });
  }
  async function saveSettings(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const numericKeys = ['screenshot_interval_seconds', 'screenshot_quality', 'screenshot_max_width', 'sync_interval_seconds', 'retention_days', 'idle_timeout_seconds'];
    const settings = { ...Object.fromEntries(numericKeys.map(k => [k, Number(f.get(k))])),
      working_hours_start: f.get('working_hours_start'), working_hours_end: f.get('working_hours_end'),
      working_days: f.getAll('working_days'), enforce_working_hours: f.has('enforce_working_hours') };
    await run(async () => { await call('save_settings', { settings }); await refresh(); setNotice('Settings saved.'); });
  }
  if (!session) return <main className="login">
    <div className="login-card">
      <div className="mark">T</div><p className="eyebrow">TIMETRACK WORKSPACE</p>
      <h1>Admin sign in</h1><p className="muted">Access your employee monitoring workspace.</p>
      {!configured && <p className="alert">Supabase configuration is missing. Set the web build environment variables.</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      <form onSubmit={login}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={128} /></label>
        <button disabled={busy || !configured}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  </main>;
  const users = data?.users ?? [];
  const employees = users.filter(u => u.role === 'employee');
  const today = dateKey(zone);
  const activity = (data?.activities ?? []).filter(a => a.local_date === today);
  const devices = data?.devices ?? [];
  const onlineWindow = Math.max(180, (data?.settings.sync_interval_seconds ?? 60) * 3) * 1000;
  const online = (id: string) => devices.some(d => d.user_id === id && Date.now() - Date.parse(d.last_seen) < onlineWindow);
  return <div className="app">
    <aside>
      <div className="brand"><div className="mark">T</div><div><strong>TimeTrack</strong><small>Admin workspace</small></div></div>
      <nav>{tabs.map(t => <button key={t} className={tab === t ? 'selected' : ''} onClick={() => navigate(t)}>{t}</button>)}</nav>
      <div className="account"><strong>{session.user.name}</strong><small>{session.user.email}</small><button className="secondary" onClick={() => void logout()}>Sign out</button></div>
    </aside>
    <main className="content">
      <header><div><p className="eyebrow">ADMIN WORKSPACE</p><h1>{tab}</h1></div>
        <button className="secondary" disabled={busy} onClick={() => void run(refresh)}>Refresh data</button></header>
      {error && <p className="alert" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      {!data && <p className="muted">{busy ? 'Loading workspace…' : 'Workspace data unavailable. Try refreshing.'}</p>}
      {data && tab === 'Overview' && <>
        <p className="muted">{today} · {zone}</p>
        <section className="stats">
          {[
            ['Employees', employees.length], ['Online', employees.filter(u => online(u.user_id)).length],
            ['Active today', duration(activity.reduce((n, a) => n + a.monitored_seconds, 0))],
            ['Idle today', duration(activity.reduce((n, a) => n + (a.idle_seconds ?? 0), 0))],
            ['Screenshots today', activity.reduce((n, a) => n + a.screenshots_count, 0)],
          ].map(([label, value]) => <article key={label}><small>{label}</small><strong>{value}</strong></article>)}
        </section>
        <section className="panel"><h2>Device status</h2>
          {!devices.length ? <p className="muted">No device activity has been synced yet.</p> :
            <div className="scroll"><table><thead><tr><th>Employee</th><th>Device</th><th>Status</th><th>Active</th><th>Idle</th><th>Activity</th><th>Last input</th><th>Last seen</th></tr></thead>
              <tbody>{devices.map(d => <tr key={d.user_id + d.device_id}><td>{users.find(u => u.user_id === d.user_id)?.name ?? d.user_id}</td>
                <td>{d.device_name}</td><td><Badge>{deviceLabel(d)}</Badge></td>
                <td>{duration(d.monitored_seconds ?? 0)}</td><td>{duration(d.idle_seconds ?? 0)}</td>
                <td>{activityPercent(d.active_input_seconds ?? 0, d.monitored_seconds ?? 0, d.idle_seconds ?? 0)}</td>
                <td>{stamp(d.last_input_at ?? null, zone)}</td>
                <td>{stamp(d.last_seen, zone)}</td></tr>)}</tbody></table></div>}
        </section>
        <section className="panel"><h2>Today&apos;s activity &amp; idle log</h2>
          {!(data.segments ?? []).length ? <p className="muted">No activity or idle logs synced today yet.</p> :
            <div className="scroll"><table><thead><tr><th>Employee</th><th>Device</th><th>Type</th><th>Start</th><th>End</th><th>Duration</th><th>Reason</th></tr></thead>
              <tbody>{(data.segments ?? []).map(s => {
                const empName = users.find(u => u.user_id === s.user_id)?.name ?? s.user_id ?? '—';
                const devName = devices.find(d => d.device_id === s.device_id)?.device_name ?? s.device_id;
                return <tr key={s.id}><td>{empName}</td><td>{devName}</td><td><Badge>{segmentLabel(s.type)}</Badge></td>
                  <td>{stamp(s.start_at, zone)}</td><td>{s.end_at ? stamp(s.end_at, zone) : 'Open'}</td>
                  <td>{s.duration_seconds !== undefined ? duration(s.duration_seconds) : '—'}</td>
                  <td>{s.reason ?? '—'}</td></tr>;
              })}</tbody></table></div>}
        </section>
      </>}
      {data && tab === 'Employees' && <section className="panel">
        <div className="section-head"><h2>Workspace users</h2><button onClick={() => setEditing('new')}>Add user</button></div>
        <div className="scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>{users.map(u => <tr key={u.user_id}><td>{u.name}</td><td>{u.email}</td><td>{u.role}</td>
            <td><Badge>{u.status}</Badge></td><td><button className="secondary" onClick={() => setEditing(u)}>Edit</button></td></tr>)}</tbody></table></div>
      </section>}
      {data && tab === 'Gallery' && <section className="panel">
        <form className="filters" onSubmit={e => { e.preventDefault(); void loadGallery(); }}>
          <label>Employee<select value={selected} onChange={e => { setSelected(e.target.value); setShots([]); setCount(0); setGalleryLoaded(false); }}>
            <option value="">Select employee</option>{users.map(u => <option key={u.user_id} value={u.user_id}>{u.name}</option>)}</select></label>
          <label>Date<input type="date" value={date} required onChange={e => { setDate(e.target.value); setShots([]); setCount(0); setGalleryLoaded(false); }} /></label>
          <button disabled={busy || !selected}>Load gallery</button>
        </form>
        <div className="gallery">{shots.map(s => <button className="shot" key={s.id} onClick={() => setPreview(s)} disabled={!s.url}>
          {s.url ? <img src={s.url} alt={'Screenshot from ' + s.device_name} /> : <span>Image unavailable</span>}
          <small>{stamp(s.captured_at, zone)} · Display {s.monitor}</small></button>)}</div>
        {count === 0 && <p className="muted">{galleryLoaded ? 'No screenshots for this date.' : 'Choose an employee and date to view available screenshots.'}</p>}
        {galleryLoaded && <section className="timeline"><h2>Activity timeline</h2>
          {!segments.length ? <p className="muted">No activity segments for this date.</p> :
            segments.map(s => <p key={s.id}>{stamp(s.start_at, zone)} · {segmentLabel(s.type)} · {s.end_at ? stamp(s.end_at, zone) : 'Open'}{s.duration_seconds !== undefined ? ` (${duration(s.duration_seconds)})` : ''} · {s.device_id}</p>)}
        </section>}
        {count > 0 && <div className="pagination"><button className="secondary" disabled={busy || page === 0} onClick={() => void loadGallery(page - 1)}>Previous</button>
          <span>Page {page + 1} · {count} screenshots</span><button className="secondary" disabled={busy || (page + 1) * 24 >= count} onClick={() => void loadGallery(page + 1)}>Next</button></div>}
      </section>}
      {data && tab === 'Settings' && <section className="panel"><h2>Monitoring settings</h2>
        <form className="settings-form" onSubmit={saveSettings}>
          {([
            ['screenshot_interval_seconds', 'Screenshot interval (seconds)', 30, 3600],
            ['idle_timeout_seconds', 'Idle timeout (seconds)', 60, 3600],
            ['screenshot_quality', 'JPEG quality', 30, 100], ['screenshot_max_width', 'Maximum width', 800, 3840],
            ['sync_interval_seconds', 'Sync interval (seconds)', 15, 1800], ['retention_days', 'Retention (days)', 1, 3650],
          ] as const).map(([key, label, min, max]) => <label key={key}>{label}
            <input type="number" name={key} min={min} max={max} defaultValue={data.settings[key] ?? 300} required /></label>)}
          <label>Working hours start<input type="time" name="working_hours_start" defaultValue={data.settings.working_hours_start} required /></label>
          <label>Working hours end<input type="time" name="working_hours_end" defaultValue={data.settings.working_hours_end} required /></label>
          <fieldset><legend>Working days</legend><div className="days">{['mon','tue','wed','thu','fri','sat','sun'].map(d =>
            <label key={d}><input type="checkbox" name="working_days" value={d} defaultChecked={data.settings.working_days.includes(d)} />{d}</label>)}</div></fieldset>
          <label className="check"><input type="checkbox" name="enforce_working_hours" defaultChecked={data.settings.enforce_working_hours} /> Enforce working hours</label>
          <button disabled={busy}>Save settings</button>
        </form>
      </section>}
      {data && tab === 'Audit log' && <section className="panel"><h2>Recent admin activity</h2>
        {!logs.length ? <p className="muted">No audit entries.</p> : <div className="scroll"><table>
          <thead><tr><th>Time</th><th>Admin</th><th>Action</th><th>Target</th></tr></thead>
          <tbody>{logs.map(l => <tr key={l.id}><td>{stamp(l.timestamp, zone)}</td><td>{l.admin_email}</td><td>{l.action}</td><td>{l.target_user_id ?? '—'}</td></tr>)}</tbody>
        </table></div>}</section>}
    </main>
    {editing && <div className="overlay"><section className="dialog" role="dialog" aria-modal="true" aria-label="Edit user">
      <h2>{editing === 'new' ? 'Add user' : 'Edit user'}</h2>
      <form onSubmit={saveUser}>
        <label>Name<input name="name" required maxLength={100} defaultValue={editing === 'new' ? '' : editing.name} /></label>
        <label>Email<input name="email" type="email" required defaultValue={editing === 'new' ? '' : editing.email} /></label>
        <label>Role<select name="role" defaultValue={editing === 'new' ? 'employee' : editing.role}><option value="employee">Employee</option><option value="admin">Admin</option></select></label>
        <label>Status<select name="status" defaultValue={editing === 'new' ? 'active' : editing.status}><option value="active">Active</option><option value="suspended">Suspended</option></select></label>
        <label>{editing === 'new' ? 'Password' : 'New password (optional)'}<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required={editing === 'new'} /></label>
        {error && <p className="alert">{error}</p>}
        <div className="actions"><button disabled={busy}>Save</button><button type="button" className="secondary" onClick={() => { setEditing(null); setError(''); }}>Cancel</button></div>
      </form>
    </section></div>}
    {preview && <div className="overlay" onClick={() => setPreview(null)}><section className="dialog preview" role="dialog" aria-modal="true" aria-label="Screenshot" onClick={e => e.stopPropagation()}>
      <div className="section-head"><h2>{stamp(preview.captured_at, zone)}</h2><button className="secondary" onClick={() => setPreview(null)}>Close</button></div>
      {preview.url && <img src={preview.url} alt="Screenshot preview" />}
    </section></div>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App />);
