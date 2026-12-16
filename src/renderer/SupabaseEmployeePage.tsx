import { useEffect, useState, type FormEvent } from 'react';
import type { AppUpdateState, SupabaseDesktopApi, SupabaseDesktopState } from '@shared/supabaseDesktop';

const bridge = (window as unknown as { supabaseDesktop: SupabaseDesktopApi }).supabaseDesktop;

function formatDuration(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

export function SupabaseEmployeePage() {
  const [state, setState] = useState<SupabaseDesktopState | null>(null);
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const refresh = () => void bridge.state().then(s => { if (live) setState(s); }).catch(() => undefined);
    refresh();
    const timer = setInterval(refresh, 1000);
    void bridge.getUpdateState().then(u => { if (live) setUpdateState(u); }).catch(() => undefined);
    const unsubscribe = bridge.onUpdateState(u => { if (live) setUpdateState(u); });
    return () => { live = false; clearInterval(timer); unsubscribe(); };
  }, []);

  async function run(fn: () => Promise<SupabaseDesktopState>) {
    setBusy(true);
    setError('');
    try { setState(await fn()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  }

  async function runUpdateAction(fn: () => Promise<AppUpdateState>) {
    setUpdateBusy(true);
    try { setUpdateState(await fn()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Update request failed'); }
    finally { setUpdateBusy(false); }
  }

  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(() => bridge.login(String(form.get('email')), String(form.get('password'))));
  }

  const checkedIn = state?.status === 'monitoring';
  const statusLabel = !checkedIn
    ? 'Checked out'
    : state?.isIdle
      ? 'Idle'
      : 'Checked in';
  const statusBadgeClass = !checkedIn
    ? 'bg-slate-100 text-slate-700'
    : state?.isIdle
      ? 'bg-amber-100 text-amber-800'
      : 'bg-emerald-100 text-emerald-800';

  const primaryBtn = 'rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50';
  const checkoutBtn = 'rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-50';
  const secondaryBtn = 'rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
  const field = 'mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-indigo-500 focus:outline-none';

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 p-6 text-slate-900">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold tracking-widest text-indigo-600">TIMETRACK WORKSPACE</p>
            <h1 className="mt-1.5 text-2xl font-bold text-slate-900">
              {state?.user ? `Welcome, ${state.user.name}` : 'Employee sign in'}
            </h1>
          </div>
          {state?.user && (
            <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${statusBadgeClass}`}>
              {statusLabel}
            </span>
          )}
        </div>

        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
        {!state && <p className="mt-6 text-sm text-slate-500">Loading…</p>}

        {state && !state.user && (
          <form className="mt-6 grid gap-4" onSubmit={login}>
            <label className="text-sm font-medium text-slate-700">
              Email
              <input className={field} name="email" type="email" autoComplete="username" required />
            </label>
            <label className="text-sm font-medium text-slate-700">
              Password
              <input className={field} name="password" type="password" autoComplete="current-password" required maxLength={128} />
            </label>
            <button className={`${primaryBtn} mt-2`} disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        )}

        {state?.user && (
          <div className="mt-6 grid gap-6">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">Status</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{statusLabel}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">Active time</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{formatDuration(state.seconds)}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">Idle time</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{formatDuration(state.idleSeconds)}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {state.status === 'idle' && (
                <button className={primaryBtn} disabled={busy} onClick={() => void run(() => bridge.control('start', true))}>
                  Check in
                </button>
              )}
              {state.status.startsWith('paused') && (
                <button className={primaryBtn} disabled={busy} onClick={() => void run(() => bridge.control('resume', true))}>
                  Check in
                </button>
              )}
              {state.status !== 'idle' && (
                <button className={checkoutBtn} disabled={busy} onClick={() => void run(() => bridge.control('stop'))}>
                  Check out
                </button>
              )}
              <button className={secondaryBtn} disabled={busy} onClick={() => void run(() => bridge.logout())}>
                Logout
              </button>
            </div>
          </div>
        )}

        {updateState && (
          <div className={`mt-6 rounded-xl border p-4 ${
            updateState.status === 'available' || updateState.status === 'downloaded'
              ? 'border-emerald-200 bg-emerald-50'
              : 'border-slate-200 bg-slate-50'
          }`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-700">
                  App version v{updateState.currentVersion}
                </p>
                <p className={`mt-0.5 text-xs ${
                  updateState.status === 'error'
                    ? 'text-red-700'
                    : updateState.status === 'available' || updateState.status === 'downloaded'
                      ? 'font-medium text-emerald-800'
                      : 'text-slate-500'
                }`}>
                  {updateState.message}
                </p>
              </div>
              {updateState.status === 'available' || updateState.status === 'downloaded' ? (
                <button
                  type="button"
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                  disabled={updateBusy}
                  onClick={() => void runUpdateAction(() => bridge.applyUpdate())}
                >
                  {updateState.status === 'downloaded'
                    ? 'Restart & Update'
                    : updateState.availableVersion
                      ? `Update to v${updateState.availableVersion}`
                      : 'Update'}
                </button>
              ) : (
                <button
                  type="button"
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  disabled={updateBusy || updateState.status === 'checking' || updateState.status === 'downloading'}
                  onClick={() => void runUpdateAction(() => bridge.checkForUpdate())}
                >
                  {updateState.status === 'downloading'
                    ? `Updating… ${updateState.progressPercent ?? 0}%`
                    : updateState.status === 'checking'
                      ? 'Checking…'
                      : 'Check for updates'}
                </button>
              )}
            </div>
            {updateState.status === 'downloading' && updateState.progressPercent !== null && (
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-indigo-600 transition-all"
                  style={{ width: `${updateState.progressPercent}%` }}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
