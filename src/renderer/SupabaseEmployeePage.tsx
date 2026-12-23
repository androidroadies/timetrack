import { useCallback, useEffect, useState, type FormEvent } from 'react';
import skyTrackLogo from '../Group.svg';
import { loginErrorMessage } from '@shared/loginError';
import { ACTIVITY_REASON_MAX_LENGTH, CHECK_IN_REMINDER_MESSAGE, EARLY_CHECKOUT_REASON_REQUIRED, SIGN_OUT_REQUIRES_CHECKOUT } from '@shared/supabaseDesktop';
import type { AppUpdateState, SupabaseDesktopApi, SupabaseDesktopState } from '@shared/supabaseDesktop';
import { EmployeeLiveScreen } from './EmployeeLiveScreen';
import { DesktopChatPanel } from './components/chat/DesktopChatPanel';
import { UnreadBadge } from './components/chat/UnreadBadge';
import { useDesktopChat } from './hooks/useDesktopChat';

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
  const [startup, setStartup] = useState<{ enabled: boolean; supported: boolean } | null>(null);
  const [startupBusy, setStartupBusy] = useState(false);
  const [reasonAction, setReasonAction] = useState<'pause' | 'stop' | null>(null);
  const [activityReason, setActivityReason] = useState('');
  const [activeTab, setActiveTab] = useState<'time_tracking' | 'chat'>('time_tracking');
  const [chatExpanded, setChatExpanded] = useState(false);

  const handleOpenFromNotification = useCallback(() => {
    setActiveTab('chat');
  }, []);

  const chat = useDesktopChat({
    bridge,
    userEmail: state?.user?.email ?? null,
    activeTab,
    onNotificationOpenConversation: handleOpenFromNotification,
  });

  const switchTab = (next: 'time_tracking' | 'chat') => {
    setActiveTab(next);
    if (next === 'time_tracking') {
      setChatExpanded(false);
      void bridge.chatSetWindowMode?.('compact').catch(() => undefined);
    } else {
      void bridge.chatSetWindowMode?.(chatExpanded ? 'chat_expanded' : 'chat_compact').catch(() => undefined);
    }
  };

  const toggleChatExpanded = () => {
    setChatExpanded((prev) => {
      const next = !prev;
      void bridge.chatSetWindowMode?.(next ? 'chat_expanded' : 'chat_compact').catch(() => undefined);
      return next;
    });
  };

  useEffect(() => {
    let live = true;
    const refresh = () => void bridge.state().then(s => { if (live) setState(s); }).catch(() => undefined);
    refresh();
    void bridge.getStartup().then(s => { if (live) setStartup(s); }).catch(() => undefined);
    const timer = setInterval(refresh, 1000);
    void bridge.getUpdateState().then(u => { if (live) setUpdateState(u); }).catch(() => undefined);
    const unsubscribe = bridge.onUpdateState(u => { if (live) setUpdateState(u); });
    return () => { live = false; clearInterval(timer); unsubscribe(); };
  }, []);

  async function run(fn: () => Promise<SupabaseDesktopState>) {
    setBusy(true);
    setError('');
    try {
      setState(await fn());
      setReasonAction(null);
      setActivityReason('');
    }
    catch (e) { setError(loginErrorMessage(e instanceof Error ? e.message : 'Request failed')); }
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

  function requestActivityAction(action: 'pause' | 'stop', reason?: string) {
    if (reason === undefined && (action === 'pause' || state?.checkoutReasonRequired)) {
      setError('');
      setActivityReason('');
      setReasonAction(action);
      return;
    }
    void run(async () => {
      try {
        return await bridge.control(action, undefined, reason);
      } catch (error) {
        if (error instanceof Error && loginErrorMessage(error.message) === EARLY_CHECKOUT_REASON_REQUIRED) {
          setReasonAction('stop');
        }
        throw error;
      }
    });
  }

  const checkedIn = state?.status === 'monitoring';
  const paused = state?.status === 'paused_manual' || state?.status === 'paused_system';
  const mustCheckOut = checkedIn || paused;
  const reasonPrompt = reasonAction === 'pause' && checkedIn ? 'pause' : reasonAction === 'stop' && mustCheckOut ? 'stop' : null;
  const updateRequired = Boolean(updateState?.availableVersion);
  const statusLabel = paused ? 'Paused' : !checkedIn ? 'Checked out' : state?.isIdle ? 'Idle' : 'Checked in';
  const statusBadgeClass = paused
    ? 'border border-amber-700/60 bg-amber-950/60 text-amber-300'
    : !checkedIn
    ? 'border border-zinc-700 bg-zinc-900 text-zinc-300'
    : state?.isIdle
      ? 'border border-amber-700/60 bg-amber-950/60 text-amber-300'
      : 'border border-emerald-700/60 bg-emerald-950/60 text-emerald-300';

  const primaryBtn = 'rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50';
  const checkoutBtn = 'rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-500 disabled:opacity-50';
  const secondaryBtn = 'rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-50';
  const field = 'mt-1.5 block w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none';

  const isChatView = Boolean(state?.user && activeTab === 'chat');

  return (
    <main
      className={
        isChatView
          ? 'flex h-screen flex-col items-center justify-center overflow-hidden bg-black p-3 text-zinc-100'
          : 'flex min-h-screen items-center justify-center bg-black p-4 text-zinc-100'
      }
    >
      <div
        className={
          isChatView
            ? 'flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 p-4 shadow-2xl transition-all'
            : 'w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl transition-all'
        }
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img src={skyTrackLogo} alt="Sky Track" className="h-9 w-auto shrink-0" />
            <div>
              <p className="text-[11px] font-bold tracking-widest text-indigo-400">SKY TRACK</p>
              <h1 className="mt-0.5 text-lg font-bold text-white">
                {state?.user ? `Welcome, ${state.user.name}` : 'Employee sign in'}
              </h1>
            </div>
          </div>
          {state?.user && (
            <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold ${statusBadgeClass}`}>
              {statusLabel}
            </span>
          )}
        </div>

        {state?.user && <EmployeeLiveScreen key={state.user.email} bridge={bridge} checkedIn={checkedIn} />}
        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-red-900/70 bg-red-950/60 px-3.5 py-2.5 text-xs text-red-200">
            {state?.user ? error : loginErrorMessage(error)}
          </p>
        )}
        {!state && <p className="mt-5 text-sm text-zinc-400">Loading…</p>}

        {state && !state.user && (
          <form className="mt-5 grid gap-3.5" onSubmit={login}>
            <label className="text-xs font-medium text-zinc-300">
              Email
              <input className={field} name="email" type="email" autoComplete="username" required />
            </label>
            <label className="text-xs font-medium text-zinc-300">
              Password
              <input className={field} name="password" type="password" autoComplete="current-password" required maxLength={128} />
            </label>
            <button className={`${primaryBtn} mt-1 w-full py-2.5`} disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        )}

        {state && ['denied', 'restricted', 'not-determined'].includes(state.macPermission) && (
          <div className="mt-4 rounded-xl border border-amber-800 bg-amber-950/40 p-3.5 text-xs text-amber-200">
            <p className="font-semibold">macOS Screen Recording permission required</p>
            <p className="mt-1">Allow Sky Track in System Settings before checking in. macOS may ask you to reopen the app.</p>
            <button className={`${secondaryBtn} mt-2`} onClick={() => {
              void bridge.openScreenPermission().catch(e => setError(e instanceof Error ? e.message : 'Could not open screen permissions.'));
            }}>
              Enable screen recording
            </button>
          </div>
        )}

        {state?.user && (
          <div className="mt-3 flex shrink-0 gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/70 p-1">
            <button
              type="button"
              onClick={() => switchTab('time_tracking')}
              className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'time_tracking'
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Time Tracking
            </button>
            <button
              type="button"
              onClick={() => switchTab('chat')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'chat'
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span>Chat</span>
              <UnreadBadge count={chat.totalUnread} />
            </button>
          </div>
        )}

        {state?.user && activeTab === 'chat' && (
          <div className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden">
            <DesktopChatPanel
              currentUserId={state.user.email.toLowerCase()}
              employees={chat.employees}
              conversations={chat.conversations}
              selectedId={chat.selectedConversationId}
              messagesByConv={chat.messagesByConv}
              hasMoreByConv={chat.hasMoreByConv}
              typingByConv={chat.typingByConv}
              orgSettings={chat.orgSettings}
              notificationPrefs={{
                dnd_enabled: Boolean(chat.myPermissions?.dnd_enabled),
                show_previews: chat.myPermissions?.show_previews !== false,
                sound_enabled: chat.myPermissions?.sound_enabled !== false,
              }}
              canCreateGroups={chat.myPermissions?.can_create_groups !== false}
              uploads={chat.uploads}
              loading={chat.loading}
              connected={chat.connected}
              error={chat.chatError}
              expanded={chatExpanded}
              onToggleExpand={toggleChatExpanded}
              onSelectConversation={chat.selectConversation}
              onSendMessage={chat.sendMessage}
              onEditMessage={chat.editMessage}
              onDeleteMessage={chat.deleteMessage}
              onToggleReaction={chat.toggleReaction}
              onTogglePinMessage={chat.togglePinMessage}
              onToggleMuteConversation={(id, muted) => chat.updateConversationPrefs(id, { muted })}
              onCreateGroup={chat.createGroup}
              onCreateDirect={chat.startDirectMessage}
              onUploadFiles={chat.uploadFiles}
              onDismissUpload={chat.dismissUpload}
              onDownloadAttachment={chat.downloadAttachment}
              onTyping={chat.notifyTyping}
              onManageGroupMember={chat.manageGroupMember}
              onUpdateNotificationPrefs={chat.updateNotificationPrefs}
              onLoadOlderMessages={chat.loadOlderMessages}
            />
          </div>
        )}

        {state?.user && activeTab === 'time_tracking' && (
          <div className="mt-5 grid gap-4">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3">
                <p className="text-[11px] font-medium text-zinc-400">Status</p>
                <p className="mt-1 text-sm font-semibold text-white">{statusLabel}</p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3">
                <p className="text-[11px] font-medium text-zinc-400">Active time</p>
                <p className="mt-1 text-sm font-semibold text-white">{formatDuration(state.seconds)}</p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3">
                <p className="text-[11px] font-medium text-zinc-400">Idle time</p>
                <p className="mt-1 text-sm font-semibold text-white">{formatDuration(state.idleSeconds)}</p>
              </div>
            </div>

            {state.showCheckInReminder && (
              <p role="status" className="rounded-xl border border-indigo-800 bg-indigo-950/60 px-3.5 py-2.5 text-sm text-indigo-200">
                {CHECK_IN_REMINDER_MESSAGE}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2.5">
              {state.status === 'idle' && (
                <button className={primaryBtn} disabled={busy || updateRequired} onClick={() => void run(() => bridge.control('start', true))}>
                  Check in
                </button>
              )}
              {state.status.startsWith('paused') && (
                <button className={primaryBtn} disabled={busy || updateRequired} onClick={() => void run(() => bridge.control('resume', true))}>
                  Resume
                </button>
              )}
              {checkedIn && reasonPrompt !== 'pause' && (
                <button className={secondaryBtn} disabled={busy} onClick={() => requestActivityAction('pause')}>
                  Pause
                </button>
              )}
              {mustCheckOut && reasonPrompt !== 'stop' && (
                <button className={checkoutBtn} disabled={busy} onClick={() => requestActivityAction('stop')}>
                  Check out
                </button>
              )}
              <button className={secondaryBtn} disabled={busy || mustCheckOut}
                title={mustCheckOut ? SIGN_OUT_REQUIRES_CHECKOUT : undefined} onClick={() => void run(() => bridge.logout())}>
                Logout
              </button>
            </div>

            {reasonPrompt && (
              <form className="grid gap-2.5 rounded-xl border border-zinc-800 p-3" onSubmit={event => {
                event.preventDefault();
                if (activityReason.trim()) requestActivityAction(reasonPrompt, activityReason);
              }}>
                <label className="text-xs font-medium text-zinc-300">
                  {reasonPrompt === 'pause' ? 'Pause reason' : 'Early checkout reason'}
                  <textarea autoFocus required maxLength={ACTIVITY_REASON_MAX_LENGTH} rows={3} className={field}
                    value={activityReason} onChange={event => setActivityReason(event.target.value)} />
                </label>
                {reasonPrompt === 'stop' && <p className="text-xs text-zinc-400">{EARLY_CHECKOUT_REASON_REQUIRED}</p>}
                <div className="flex flex-wrap gap-2">
                  <button className={reasonPrompt === 'pause' ? primaryBtn : checkoutBtn} disabled={busy || !activityReason.trim()}>
                    {reasonPrompt === 'pause' ? 'Confirm pause' : 'Confirm checkout'}
                  </button>
                  <button type="button" className={secondaryBtn} disabled={busy} onClick={() => {
                    setReasonAction(null);
                    setActivityReason('');
                  }}>Cancel</button>
                </div>
              </form>
            )}

            {state.browserPolicyWarning && (
              <p role="alert" className="mt-2 text-xs text-amber-300">{state.browserPolicyWarning}</p>
            )}
            {state.browserPolicyNeedsAdmin && (
              <button type="button" className={secondaryBtn} disabled={busy} onClick={() => void run(() => bridge.applyBrowserPolicyAsAdmin())}>
                Apply device-wide rules as administrator
              </button>
            )}
            {state.message && (
              <p className={`text-xs ${
                /fail|error|revoked|expired|denied|outside/i.test(state.message)
                  ? 'text-red-300'
                  : 'text-zinc-400'
              }`}>
                {state.message}
              </p>
            )}
          </div>
        )}

        {!isChatView && startup?.supported && (
          <label className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5">
            <span>
              <span className="block text-xs font-semibold text-zinc-200">Start Sky Track at login</span>
              <span className="mt-0.5 block text-[11px] text-zinc-400">Opens the app when you sign in to your computer.</span>
            </span>
            <input type="checkbox" className="accent-indigo-600" checked={startup.enabled} disabled={startupBusy}
              onChange={(event) => {
                const enabled = event.target.checked;
                setStartupBusy(true);
                void bridge.setStartup(enabled).then(setStartup).catch(e => {
                  setError(e instanceof Error ? e.message : 'Could not update startup setting.');
                }).finally(() => setStartupBusy(false));
              }} />
          </label>
        )}

        {!isChatView && updateState && (
          <div className={`mt-5 rounded-xl border p-3.5 ${
            updateState.status === 'available' || updateState.status === 'downloaded'
              ? 'border-emerald-800/70 bg-emerald-950/40'
              : 'border-zinc-800 bg-zinc-900/70'
          }`}>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <p className="text-xs font-semibold text-zinc-200">
                  Sky Track v{updateState.currentVersion}
                </p>
                <p className={`mt-0.5 text-[11px] ${
                  updateState.status === 'error'
                    ? 'text-red-300'
                    : updateState.status === 'available' || updateState.status === 'downloaded'
                      ? 'font-medium text-emerald-300'
                      : 'text-zinc-400'
                }`}>
                  {updateState.message}
                </p>
                {updateRequired && <p className="mt-1 text-xs text-amber-300">Install this update to check in or resume.</p>}
              </div>
              {updateState.status === 'available' || updateState.status === 'downloaded' ? (
                <button
                  type="button"
                  className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
                  disabled={updateBusy}
                  onClick={() => void runUpdateAction(() => bridge.applyUpdate())}
                >
                  {updateState.manualUpdate && updateState.status === 'available'
                    ? 'Download Mac installer'
                    : updateState.status === 'downloaded'
                    ? 'Restart & Update'
                    : updateState.availableVersion
                      ? `Update to v${updateState.availableVersion}`
                      : 'Update'}
                </button>
              ) : (
                <button
                  type="button"
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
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
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full bg-indigo-500 transition-all"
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
