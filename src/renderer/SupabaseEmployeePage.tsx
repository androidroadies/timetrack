import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseDesktopApi, SupabaseDesktopState } from '@shared/supabaseDesktop';

const bridge = (window as unknown as { supabaseDesktop: SupabaseDesktopApi }).supabaseDesktop;
export function SupabaseEmployeePage() {
  const [state, setState] = useState<SupabaseDesktopState | null>(null);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const refresh = () => void bridge.state().then(s => { if (live) setState(s); }).catch(() => undefined);
    refresh();
    const timer = setInterval(refresh, 1000);
    return () => { live = false; clearInterval(timer); };
  }, []);
  async function run(fn: () => Promise<SupabaseDesktopState>) {
    setBusy(true); setError('');
    try { setState(await fn()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  }
  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(() => bridge.login(String(form.get('email')), String(form.get('password'))));
  }
  const button = 'rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50';
  const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white p-3 text-slate-900';
  return <main className="min-h-screen bg-slate-100 p-8 text-slate-900">
    <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <p className="text-xs font-bold tracking-widest text-indigo-600">TIMETRACK WORKSPACE</p>
      <h1 className="mt-2 text-3xl font-bold">{state?.user ? 'Employee dashboard' : 'Employee sign in'}</h1>
      {error && <p role="alert" className="my-4 rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {!state && <p className="mt-4">Loading…</p>}
      {state && !state.user && <form className="mt-6 grid gap-4" onSubmit={login}>
        <label>Email<input className={field} name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input className={field} name="password" type="password" autoComplete="current-password" required maxLength={128} /></label>
        <button className={button} disabled={busy}>Sign in</button>
      </form>}
      {state?.user && <div className="mt-6 grid gap-5">
        <p>Signed in as <strong>{state.user.name}</strong></p>
        <div className="grid grid-cols-3 gap-3">
          {[
            ['Status', state.status], ['Monitored', Math.floor(state.seconds / 3600) + 'h ' + Math.floor(state.seconds % 3600 / 60) + 'm'],
            ['Screenshots', state.screenshots],
          ].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-100 p-4"><p className="text-sm text-slate-500">{label}</p><strong>{value}</strong></div>)}
        </div>
        <section className="rounded-xl border border-slate-200 p-4">
          <h2 className="font-semibold">Monitoring notice</h2>
          <p className="mt-2 text-sm text-slate-600">While monitoring is active, this app captures your displays every {state.screenshotIntervalSeconds % 60 === 0 ? `${state.screenshotIntervalSeconds / 60} minutes` : `${state.screenshotIntervalSeconds} seconds`} and uploads screenshots and activity times to your organization’s Supabase workspace. Sensitive app rules can skip captures. You can pause or stop at any time.</p>
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> I acknowledge this notice.</label>
        </section>
        <div className="flex flex-wrap gap-3">
          {state.status === 'idle' && <button className={button} disabled={busy || !consent} onClick={() => void run(() => bridge.control('start', consent))}>Start</button>}
          {state.status === 'monitoring' && <button className={button} disabled={busy} onClick={() => void run(() => bridge.control('pause'))}>Pause</button>}
          {state.status.startsWith('paused') && <button className={button} disabled={busy || !consent} onClick={() => void run(() => bridge.control('resume'))}>Resume</button>}
          {state.status !== 'idle' && <button className={button} disabled={busy} onClick={() => void run(() => bridge.control('stop'))}>Stop</button>}
          <button className={button} disabled={busy} onClick={() => { setConsent(false); void run(() => bridge.logout()); }}>Sign out</button>
        </div>
        <p className="text-sm text-slate-600">{state.message} Pending uploads: {state.pending}. Screen permission: {state.macPermission}.</p>
      </div>}
    </div>
  </main>;
}
