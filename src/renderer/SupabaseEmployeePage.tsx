import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  CloudUpload,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Moon,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Sun,
  X,
} from 'lucide-react';
import skyTrackLogo from '../Group.svg';
import { loginErrorMessage } from '@shared/loginError';
import {
  ACTIVITY_REASON_MAX_LENGTH,
  CHECK_IN_REMINDER_MESSAGE,
  EARLY_CHECKOUT_REASON_REQUIRED,
  SIGN_OUT_REQUIRES_CHECKOUT,
} from '@shared/supabaseDesktop';
import type { AppUpdateState, SupabaseDesktopApi, SupabaseDesktopState } from '@shared/supabaseDesktop';
import { EmployeeLiveScreen } from './EmployeeLiveScreen';
import { UnreadBadge } from './components/chat/UnreadBadge';
import { CallAudioMixer } from './components/chat/calls/CallAudioMixer';
import { useChatCalls } from './hooks/useChatCalls';
import { useDesktopChat } from './hooks/useDesktopChat';

const DesktopChatPanel = lazy(() =>
  import('./components/chat/DesktopChatPanel').then((m) => ({ default: m.DesktopChatPanel })),
);
const ActiveCallView = lazy(() =>
  import('./components/chat/calls/ActiveCallView').then((m) => ({ default: m.ActiveCallView })),
);
const CallFloatingBar = lazy(() =>
  import('./components/chat/calls/CallFloatingBar').then((m) => ({ default: m.CallFloatingBar })),
);
const IncomingCallOverlay = lazy(() =>
  import('./components/chat/calls/IncomingCallOverlay').then((m) => ({ default: m.IncomingCallOverlay })),
);

const bridge = (window as unknown as { supabaseDesktop: SupabaseDesktopApi }).supabaseDesktop;
const THEME_KEY = 'skytrack.desktop.theme';
const SHIFT_TARGET_SECONDS = 8 * 3600;
const PAUSE_PRESETS = ['Lunch break', 'Tea / Coffee', 'Meeting', 'Personal'];

function readDesktopTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function formatDuration(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

function formatClockHMS(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isSameDesktopState(a: SupabaseDesktopState | null, b: SupabaseDesktopState): boolean {
  if (!a) return false;
  return (
    a.enabled === b.enabled &&
    a.status === b.status &&
    a.seconds === b.seconds &&
    a.idleSeconds === b.idleSeconds &&
    a.isIdle === b.isIdle &&
    a.screenshots === b.screenshots &&
    a.screenshotIntervalSeconds === b.screenshotIntervalSeconds &&
    a.pending === b.pending &&
    a.message === b.message &&
    a.browserPolicyWarning === b.browserPolicyWarning &&
    a.browserPolicyNeedsAdmin === b.browserPolicyNeedsAdmin &&
    a.macPermission === b.macPermission &&
    a.showCheckInReminder === b.showCheckInReminder &&
    a.checkoutReasonRequired === b.checkoutReasonRequired &&
    a.user?.user_id === b.user?.user_id &&
    a.user?.name === b.user?.name &&
    a.user?.email === b.user?.email &&
    a.user?.organization_id === b.user?.organization_id &&
    a.user?.organization_name === b.user?.organization_name
  );
}

function getUserInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase();
}

export function SupabaseEmployeePage() {
  const [theme, setTheme] = useState<'dark' | 'light'>(readDesktopTheme);
  const [showPassword, setShowPassword] = useState(false);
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
  const chatExpandedRef = useRef(chatExpanded);
  chatExpandedRef.current = chatExpanded;

  useLayoutEffect(() => {
    if (theme === 'light') {
      document.documentElement.dataset.theme = 'light';
    } else {
      delete document.documentElement.dataset.theme;
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const handleOpenFromNotification = useCallback(() => {
    setActiveTab('chat');
    void bridge.chatSetWindowMode?.(chatExpandedRef.current ? 'chat_expanded' : 'chat_compact').catch(() => undefined);
  }, []);

  const chat = useDesktopChat({
    bridge,
    userEmail: state?.user?.email ?? null,
    activeTab,
    onNotificationOpenConversation: handleOpenFromNotification,
  });

  const handleExpandForCall = useCallback(() => {
    setActiveTab('chat');
    setChatExpanded(true);
    void bridge.chatSetWindowMode?.('chat_expanded').catch(() => undefined);
  }, []);

  const callNotificationPrefs = useMemo(
    () => ({
      dnd_enabled: Boolean(chat.myPermissions?.dnd_enabled),
      show_previews: chat.myPermissions?.show_previews !== false,
      sound_enabled: chat.myPermissions?.sound_enabled !== false,
    }),
    [chat.myPermissions?.dnd_enabled, chat.myPermissions?.show_previews, chat.myPermissions?.sound_enabled],
  );

  const calls = useChatCalls({
    bridge,
    userEmail: state?.user?.email ?? null,
    notificationPrefs: callNotificationPrefs,
    bootstrapActiveCallsByConv: chat.activeCallsByConv,
    bootstrapIncomingCalls: chat.incomingCalls,
    onCallEndedRefreshChat: chat.refreshConversationMessages,
    onExpandForCall: handleExpandForCall,
  });

  const activeCallConversation = calls.activeCall
    ? chat.conversations.find((c) => c.id === calls.activeCall?.conversation_id) ?? null
    : null;
  const activeCallTitle = (() => {
    if (!calls.activeCall) return '';
    if (calls.activeCall.mode === 'group') {
      return activeCallConversation?.name || calls.activeCall.conversation_name || 'Group Call';
    }
    const meLower = state?.user?.email?.toLowerCase() ?? '';
    const peer = calls.activeCall.participants.find((p) => p.employee_email !== meLower);
    return peer?.name || peer?.employee_email || calls.activeCall.initiated_by_name || 'Voice Call';
  })();
  const canEndActiveCallForAll = Boolean(
    calls.activeCall &&
      state?.user &&
      (calls.activeCall.initiated_by === state.user.email.toLowerCase() ||
        activeCallConversation?.my_role === 'owner' ||
        activeCallConversation?.my_role === 'admin'),
  );
  const allowVideoCalls = chat.orgSettings?.allow_video_calls !== false;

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

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const triggerStateRefreshRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    const schedule = () => {
      if (!live) return;
      if (timer !== null) clearTimeout(timer);
      const fastTick = activeTabRef.current === 'time_tracking' && !document.hidden;
      timer = setTimeout(() => {
        void refresh();
      }, fastTick ? 1000 : 5000);
    };
    const refresh = async () => {
      if (!live || inFlight) return;
      inFlight = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        const next = await bridge.state();
        if (live) {
          setState((prev) => (isSameDesktopState(prev, next) ? prev : next));
        }
      } catch {
        // Ignore transient IPC errors during refresh
      } finally {
        inFlight = false;
        schedule();
      }
    };
    triggerStateRefreshRef.current = () => {
      void refresh();
    };
    const handleVisibility = () => {
      if (!document.hidden) {
        void refresh();
      } else {
        schedule();
      }
    };
    void refresh();
    void bridge.getStartup().then(s => { if (live) setStartup(s); }).catch(() => undefined);
    void bridge.getUpdateState().then(u => { if (live) setUpdateState(u); }).catch(() => undefined);
    const unsubscribe = bridge.onUpdateState(u => { if (live) setUpdateState(u); });
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      live = false;
      triggerStateRefreshRef.current = null;
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'time_tracking') {
      triggerStateRefreshRef.current?.();
    }
  }, [activeTab]);

  async function run(fn: () => Promise<SupabaseDesktopState>) {
    setBusy(true);
    setError('');
    try {
      setState(await fn());
      setReasonAction(null);
      setActivityReason('');
    } catch (e) {
      setError(loginErrorMessage(e instanceof Error ? e.message : 'Request failed'));
    } finally {
      setBusy(false);
    }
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
      } catch (err) {
        if (err instanceof Error && loginErrorMessage(err.message) === EARLY_CHECKOUT_REASON_REQUIRED) {
          setReasonAction('stop');
        }
        throw err;
      }
    });
  }

  const checkedIn = state?.status === 'monitoring';
  const paused = state?.status === 'paused_manual' || state?.status === 'paused_system';
  const mustCheckOut = checkedIn || paused;
  const reasonPrompt = reasonAction === 'pause' && checkedIn ? 'pause' : reasonAction === 'stop' && mustCheckOut ? 'stop' : null;
  const updateRequired = Boolean(updateState?.availableVersion);
  const statusLabel = paused ? 'Paused' : !checkedIn ? 'Checked out' : state?.isIdle ? 'Idle' : 'Checked in';
  const statusDetail = paused
    ? 'Session paused · Resume when ready'
    : !checkedIn
      ? 'Ready to start your workday'
      : state?.isIdle
        ? 'Inactivity detected · Resume input'
        : 'Active work session';

  const statusTone = paused || (checkedIn && state?.isIdle)
    ? {
        bg: 'var(--dt-warning-bg)',
        border: 'var(--dt-warning-border)',
        text: 'var(--dt-warning-text)',
        dot: '#f59e0b',
        pulse: false,
      }
    : checkedIn
      ? {
          bg: 'var(--dt-positive-bg)',
          border: 'var(--dt-positive-border)',
          text: 'var(--dt-positive-text)',
          dot: '#10b981',
          pulse: true,
        }
      : {
          bg: 'var(--dt-surface)',
          border: 'var(--dt-border-strong)',
          text: 'var(--dt-text-secondary)',
          dot: '#64748b',
          pulse: false,
        };

  const shiftProgressPct = Math.min(100, Math.round(((state?.seconds ?? 0) / SHIFT_TARGET_SECONDS) * 100));
  const isChatView = Boolean(state?.user && activeTab === 'chat');

  return (
    <main className="dt-shell flex h-screen w-screen flex-col overflow-hidden select-none">
      {/* Top App Header */}
      <header
        className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <img src={skyTrackLogo} alt="Sky Track" className="h-7 w-auto shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="truncate text-[14px] font-bold tracking-tight text-[var(--dt-text)]">
                Sky Track
              </h1>
              {updateState?.currentVersion && (
                <span
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{ background: 'var(--dt-accent-soft)', color: 'var(--dt-accent-text)' }}
                >
                  v{updateState.currentVersion}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-[var(--dt-text-muted)]">
              {state?.user?.organization_name || (state?.user ? 'Desktop Companion' : 'Workforce Time & Chat')}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {state?.user && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold"
              style={{
                background: statusTone.bg,
                borderColor: statusTone.border,
                color: statusTone.text,
              }}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${statusTone.pulse ? 'dt-pulse-dot' : ''}`}
                style={{ background: statusTone.dot }}
                aria-hidden="true"
              />
              <span>{statusLabel}</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="dt-icon-btn h-8 w-8 border"
            style={{ borderColor: 'var(--dt-border)' }}
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          {state?.user && (
            <button
              type="button"
              disabled={busy || mustCheckOut}
              onClick={() => void run(() => bridge.logout())}
              aria-label="Sign out"
              title={mustCheckOut ? SIGN_OUT_REQUIRES_CHECKOUT : 'Sign out'}
              className="dt-icon-btn h-8 w-8 border disabled:cursor-not-allowed disabled:opacity-40"
              style={{ borderColor: 'var(--dt-border)' }}
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Primary Segmented Navigation (Signed In) */}
      {state?.user && (
        <div
          className="shrink-0 border-b px-4 py-2"
          style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}
        >
          <div
            className="grid grid-cols-2 gap-1 rounded-xl p-1"
            role="tablist"
            aria-label="Desktop workspace views"
            style={{ background: 'var(--dt-bg)', border: '1px solid var(--dt-border)' }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'time_tracking'}
              onClick={() => switchTab('time_tracking')}
              className="flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all"
              style={
                activeTab === 'time_tracking'
                  ? { background: 'var(--dt-accent)', color: '#ffffff' }
                  : { color: 'var(--dt-text-secondary)' }
              }
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Time Tracking</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chat'}
              onClick={() => switchTab('chat')}
              className="flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all"
              style={
                activeTab === 'chat'
                  ? { background: 'var(--dt-accent)', color: '#ffffff' }
                  : { color: 'var(--dt-text-secondary)' }
              }
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chat</span>
              <UnreadBadge count={chat.totalUnread} inverted={activeTab === 'chat'} />
            </button>
          </div>
        </div>
      )}

      {/* In-App Chat Notification Toasts (visible on both Time Tracking & Chat tabs when focused) */}
      {state?.user && chat.inAppNotifications.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed right-3 top-14 z-50 flex w-72 max-w-[calc(100vw-24px)] flex-col gap-2"
        >
          {chat.inAppNotifications.map((toast) => (
            <div
              key={toast.id}
              className="pointer-events-auto flex items-start gap-2 rounded-xl border p-2.5 shadow-lg transition-all"
              style={{
                background: 'var(--dt-surface)',
                borderColor: 'var(--dt-accent)',
                color: 'var(--dt-text)',
              }}
            >
              <button
                type="button"
                onClick={() => chat.openFromInAppNotification(toast)}
                className="flex min-w-0 flex-1 items-start gap-2 text-left"
              >
                <span
                  className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
                  style={{ background: 'var(--dt-accent-soft)', color: 'var(--dt-accent-text)' }}
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold">{toast.title}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-[var(--dt-text-secondary)]">
                    {toast.body}
                  </span>
                </span>
              </button>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => chat.dismissInAppNotification(toast.id)}
                className="dt-icon-btn h-5 w-5 shrink-0"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Always-mounted remote call audio mixer while a call is active */}
      {state?.user && calls.activeCall && <CallAudioMixer remotePeers={calls.remotePeers} />}

      {/* Minimized Persistent Call Bar (works on both Chat & Time Tracking tabs) */}
      <Suspense fallback={null}>
        {state?.user && calls.activeCall && calls.minimized && (
          <CallFloatingBar
            call={calls.activeCall}
            title={activeCallTitle}
            elapsedSeconds={calls.elapsedSeconds}
            audioMuted={calls.audioMuted}
            videoEnabled={calls.videoEnabled}
            allowVideoCalls={allowVideoCalls}
            onToggleMute={() => void calls.toggleMute()}
            onToggleCamera={() => void calls.toggleCamera()}
            onExpand={() => calls.setMinimized(false)}
            onLeave={() => void calls.leaveCall()}
          />
        )}

        {/* Incoming Call Ringing Overlay (works on both Chat & Time Tracking tabs) */}
        {state?.user && calls.incomingCall && (
          <IncomingCallOverlay
            call={calls.incomingCall}
            allowVideoCalls={allowVideoCalls}
            busy={calls.busy}
            onAcceptVoice={() => void calls.joinCall(calls.incomingCall!.id, false)}
            onAcceptVideo={() => void calls.joinCall(calls.incomingCall!.id, true)}
            onDecline={() => void calls.declineIncomingCall(calls.incomingCall!.id)}
          />
        )}

        {/* Full Active Call View */}
        {state?.user && calls.activeCall && !calls.minimized && (
          <ActiveCallView
            call={calls.activeCall}
            title={activeCallTitle}
            currentUserEmail={state.user.email}
            currentUserName={state.user.name}
            elapsedSeconds={calls.elapsedSeconds}
            remotePeers={calls.remotePeers}
            localCameraStream={calls.localCameraStream}
            localScreenStream={calls.localScreenStream}
            audioMuted={calls.audioMuted}
            videoEnabled={calls.videoEnabled}
            screenSharing={calls.screenSharing}
            allowVideoCalls={allowVideoCalls}
            canEndForAll={canEndActiveCallForAll}
            callNotice={calls.callNotice}
            callError={calls.callError}
            audioDevices={calls.audioDevices}
            videoDevices={calls.videoDevices}
            selectedAudioDeviceId={calls.selectedAudioDeviceId}
            selectedVideoDeviceId={calls.selectedVideoDeviceId}
            onToggleMute={() => void calls.toggleMute()}
            onToggleCamera={() => void calls.toggleCamera()}
            onToggleScreenShare={() => void calls.toggleScreenShare()}
            onSwitchAudioDevice={(id) => void calls.switchAudioDevice(id)}
            onSwitchVideoDevice={(id) => void calls.switchVideoDevice(id)}
            onMinimize={() => calls.setMinimized(true)}
            onLeave={() => void calls.leaveCall()}
            onEndForAll={() => void calls.endCallForAll()}
            onDismissNotice={() => {
              calls.clearCallNotice();
              calls.clearCallError();
            }}
          />
        )}
      </Suspense>

      {/* Keep EmployeeLiveScreen mounted in a single stable slot so switching tabs never drops active live screen shares */}
      {state?.user && (
        <div className={isChatView ? 'shrink-0 px-3 pt-2 empty:hidden' : 'shrink-0 px-4 pt-3 empty:hidden'}>
          <EmployeeLiveScreen key={state.user.email} bridge={bridge} checkedIn={checkedIn} />
        </div>
      )}

      {/* Main Content Body */}
      {isChatView && state?.user ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-2.5">
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center gap-2 text-xs text-[var(--dt-text-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--dt-accent)]" />
                  <span>Loading chat…</span>
                </div>
              }
            >
              <DesktopChatPanel
                currentUserId={state.user.email.toLowerCase()}
                employees={chat.employees}
                conversations={chat.conversations}
                selectedId={chat.selectedConversationId}
                messagesByConv={chat.messagesByConv}
                hasMoreByConv={chat.hasMoreByConv}
                typingByConv={chat.typingByConv}
                activeCallsByConv={calls.activeCallsByConv}
                orgSettings={chat.orgSettings}
                notificationPrefs={callNotificationPrefs}
                canCreateGroups={chat.myPermissions?.can_create_groups !== false}
                canMakeCalls={chat.myPermissions?.can_make_calls !== false}
                inCall={Boolean(calls.activeCall)}
                uploads={chat.uploads}
                loading={chat.loading}
                connected={chat.connected}
                error={calls.callError || chat.chatError}
                expanded={chatExpanded}
                onToggleExpand={toggleChatExpanded}
                onSelectConversation={chat.selectConversation}
                onStartCall={calls.startCall}
                onJoinCall={calls.joinCall}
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
                onTestNotification={chat.sendTestNotification}
                onLoadOlderMessages={chat.loadOlderMessages}
              />
            </Suspense>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto px-4 py-3.5">
          <div className="space-y-3">

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs"
                style={{
                  background: 'var(--dt-danger-bg)',
                  borderColor: 'var(--dt-danger-border)',
                  color: 'var(--dt-danger-text)',
                }}
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">{state?.user ? error : loginErrorMessage(error)}</span>
              </div>
            )}

            {!state && (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-xs text-[var(--dt-text-muted)]">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--dt-accent)]" />
                <span>Connecting to Sky Track…</span>
              </div>
            )}

            {/* Login View */}
            {state && !state.user && (
              <div className="dt-card p-5">
                <div className="mb-4">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--dt-accent-text)]">
                    Employee Access
                  </p>
                  <h2 className="mt-0.5 text-lg font-bold tracking-tight text-[var(--dt-text)]">
                    Sign in to your workspace
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--dt-text-secondary)]">
                    Use the email and password provided by your organisation administrator.
                  </p>
                </div>

                <form className="space-y-3.5" onSubmit={login}>
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-semibold text-[var(--dt-text-secondary)]">
                      Work Email
                    </span>
                    <div className="relative">
                      <Mail
                        className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--dt-text-muted)]"
                        aria-hidden="true"
                      />
                      <input
                        className="dt-input w-full py-2.5 pl-9 pr-3 text-[13px]"
                        name="email"
                        type="email"
                        autoComplete="username"
                        placeholder="you@company.com"
                        required
                      />
                    </div>
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-semibold text-[var(--dt-text-secondary)]">
                      Password
                    </span>
                    <div className="relative">
                      <Lock
                        className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--dt-text-muted)]"
                        aria-hidden="true"
                      />
                      <input
                        className="dt-input w-full py-2.5 pl-9 pr-10 text-[13px]"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        required
                        maxLength={128}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(v => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                        className="dt-icon-btn absolute right-1.5 top-1/2 h-7 w-7 -translate-y-1/2"
                      >
                        {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </label>

                  <button
                    type="submit"
                    className="dt-btn-primary mt-1 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[13px] font-semibold shadow-sm disabled:opacity-50"
                    disabled={busy}
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Signing in…</span>
                      </>
                    ) : (
                      <>
                        <span>Sign in</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </form>
              </div>
            )}

            {/* macOS Permission Alert */}
            {state && ['denied', 'restricted', 'not-determined'].includes(state.macPermission) && (
              <div
                className="rounded-xl border p-3.5 text-xs"
                style={{
                  background: 'var(--dt-warning-bg)',
                  borderColor: 'var(--dt-warning-border)',
                  color: 'var(--dt-warning-text)',
                }}
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">macOS Screen Recording permission required</p>
                    <p className="mt-1 opacity-90">
                      Allow Sky Track in System Settings before checking in. macOS may ask you to reopen the app.
                    </p>
                    <button
                      type="button"
                      className="dt-btn-secondary mt-2.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                      onClick={() => {
                        void bridge.openScreenPermission().catch(e =>
                          setError(e instanceof Error ? e.message : 'Could not open screen permissions.'),
                        );
                      }}
                    >
                      Enable screen recording
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Time Tracking Workspace */}
            {state?.user && activeTab === 'time_tracking' && (
              <>
                {/* Employee Identity Row */}
                <div className="flex items-center justify-between gap-2.5 px-0.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                      style={{ background: 'var(--dt-accent-soft)', color: 'var(--dt-accent-text)' }}
                    >
                      {getUserInitials(state.user.name)}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-[var(--dt-text)]">
                        {state.user.name}
                      </p>
                      <p className="truncate text-[11px] text-[var(--dt-text-muted)]">
                        {state.user.email}
                      </p>
                    </div>
                  </div>
                  {state.pending > 0 ? (
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                      style={{
                        background: 'var(--dt-warning-bg)',
                        borderColor: 'var(--dt-warning-border)',
                        color: 'var(--dt-warning-text)',
                      }}
                    >
                      <CloudUpload className="h-3 w-3" />
                      {state.pending} queued
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--dt-text-muted)]">
                      <CheckCircle2 className="h-3 w-3 text-emerald-500" aria-hidden="true" />
                      Synced
                    </span>
                  )}
                </div>

                {/* Check-in Reminder */}
                {state.showCheckInReminder && (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium"
                    style={{
                      background: 'var(--dt-accent-soft)',
                      borderColor: 'var(--dt-accent)',
                      color: 'var(--dt-accent-text)',
                    }}
                  >
                    <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{CHECK_IN_REMINDER_MESSAGE}</span>
                  </div>
                )}

                {/* Hero Session Timer Card */}
                <section className="dt-card overflow-hidden">
                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dt-text-muted)]">
                        Today&apos;s Active Session
                      </span>
                      <span className="text-[11px] font-semibold text-[var(--dt-accent-text)]">
                        {shiftProgressPct}% of 8h
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <div className="text-[32px] font-bold leading-none tracking-tight text-[var(--dt-text)]">
                        {formatClockHMS(state.seconds)}
                      </div>
                      <span className="text-[11px] text-[var(--dt-text-secondary)]">
                        {statusDetail}
                      </span>
                    </div>

                    {/* 8-hour shift progress bar */}
                    <div
                      className="mt-3 h-1.5 w-full overflow-hidden rounded-full"
                      style={{ background: 'var(--dt-border)' }}
                      role="progressbar"
                      aria-label="Daily shift progress"
                      aria-valuenow={shiftProgressPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${shiftProgressPct}%`,
                          background: checkedIn
                            ? state.isIdle
                              ? '#f59e0b'
                              : '#10b981'
                            : 'var(--dt-accent)',
                        }}
                      />
                    </div>
                  </div>

                  {/* Clean 2-column Metric Strip */}
                  <div
                    className="grid grid-cols-2 divide-x border-t"
                    style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}
                  >
                    <div className="px-4 py-2.5" style={{ borderColor: 'var(--dt-border)' }}>
                      <p className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--dt-text-muted)]">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                        Active
                      </p>
                      <p className="mt-0.5 text-[13px] font-bold text-[var(--dt-text)]">
                        {formatDuration(state.seconds)}
                      </p>
                    </div>
                    <div className="px-4 py-2.5" style={{ borderColor: 'var(--dt-border)' }}>
                      <p className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--dt-text-muted)]">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                        Idle
                      </p>
                      <p className="mt-0.5 text-[13px] font-bold text-[var(--dt-text)]">
                        {formatDuration(state.idleSeconds)}
                      </p>
                    </div>
                  </div>
                </section>

                {/* Primary Controls */}
                {!reasonPrompt && (
                  <div className={`grid gap-2.5 ${mustCheckOut ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {state.status === 'idle' && (
                      <button
                        type="button"
                        className="dt-btn-primary flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold shadow-sm disabled:opacity-50"
                        disabled={busy || updateRequired}
                        onClick={() => void run(() => bridge.control('start', true))}
                      >
                        <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                        <span>Check in</span>
                      </button>
                    )}
                    {state.status.startsWith('paused') && (
                      <button
                        type="button"
                        className="dt-btn-primary flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold shadow-sm disabled:opacity-50"
                        disabled={busy || updateRequired}
                        onClick={() => void run(() => bridge.control('resume', true))}
                      >
                        <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                        <span>Resume</span>
                      </button>
                    )}
                    {checkedIn && (
                      <button
                        type="button"
                        className="dt-btn-secondary flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold disabled:opacity-50"
                        disabled={busy}
                        onClick={() => requestActivityAction('pause')}
                      >
                        <Pause className="h-4 w-4" aria-hidden="true" />
                        <span>Pause</span>
                      </button>
                    )}
                    {mustCheckOut && (
                      <button
                        type="button"
                        className="dt-btn-danger flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold shadow-sm disabled:opacity-50"
                        disabled={busy}
                        onClick={() => requestActivityAction('stop')}
                      >
                        <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                        <span>Check out</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Pause / Early Checkout Reason Prompt */}
                {reasonPrompt && (
                  <form
                    className="dt-card space-y-2.5 p-3.5"
                    onSubmit={event => {
                      event.preventDefault();
                      if (activityReason.trim()) requestActivityAction(reasonPrompt, activityReason);
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--dt-text)]">
                        {reasonPrompt === 'pause' ? 'Pause reason' : 'Early checkout reason'}
                      </span>
                      <span className="text-[10px] text-[var(--dt-text-muted)]">
                        {activityReason.length}/{ACTIVITY_REASON_MAX_LENGTH}
                      </span>
                    </div>

                    {reasonPrompt === 'pause' && (
                      <div className="flex flex-wrap gap-1.5">
                        {PAUSE_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setActivityReason(preset)}
                            className="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors"
                            style={
                              activityReason === preset
                                ? {
                                    background: 'var(--dt-accent-soft)',
                                    borderColor: 'var(--dt-accent)',
                                    color: 'var(--dt-accent-text)',
                                  }
                                : {
                                    background: 'var(--dt-elevated)',
                                    borderColor: 'var(--dt-border)',
                                    color: 'var(--dt-text-secondary)',
                                  }
                            }
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    )}

                    <textarea
                      autoFocus
                      required
                      maxLength={ACTIVITY_REASON_MAX_LENGTH}
                      rows={2}
                      placeholder={
                        reasonPrompt === 'pause'
                          ? 'Briefly describe your break or pause…'
                          : 'Enter reason for checking out early…'
                      }
                      aria-label={reasonPrompt === 'pause' ? 'Pause reason' : 'Early checkout reason'}
                      className="dt-input w-full resize-none px-3 py-2 text-xs"
                      value={activityReason}
                      onChange={event => setActivityReason(event.target.value)}
                    />
                    {reasonPrompt === 'stop' && (
                      <p className="text-[11px] text-[var(--dt-text-muted)]">{EARLY_CHECKOUT_REASON_REQUIRED}</p>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        className="dt-btn-secondary rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-50"
                        disabled={busy}
                        onClick={() => {
                          setReasonAction(null);
                          setActivityReason('');
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className={`${reasonPrompt === 'pause' ? 'dt-btn-primary' : 'dt-btn-danger'} rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-50`}
                        disabled={busy || !activityReason.trim()}
                      >
                        {reasonPrompt === 'pause' ? 'Confirm pause' : 'Confirm checkout'}
                      </button>
                    </div>
                  </form>
                )}

                {state.browserPolicyWarning && (
                  <p role="alert" className="text-xs text-[var(--dt-warning-text)]">
                    {state.browserPolicyWarning}
                  </p>
                )}
                {state.browserPolicyNeedsAdmin && (
                  <button
                    type="button"
                    className="dt-btn-secondary w-full rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-50"
                    disabled={busy}
                    onClick={() => void run(() => bridge.applyBrowserPolicyAsAdmin())}
                  >
                    Apply device-wide rules as administrator
                  </button>
                )}
                {state.message && (
                  <p
                    className="text-center text-[11px]"
                    style={{
                      color: /fail|error|revoked|expired|denied|outside/i.test(state.message)
                        ? 'var(--dt-danger-text)'
                        : 'var(--dt-text-muted)',
                    }}
                  >
                    {state.message}
                  </p>
                )}
              </>
            )}
          </div>

          {/* Sleek Compact Utility Footer */}
          <footer className="mt-3 space-y-2 pt-2">
            {startup?.supported && (
              <div className="dt-card-subtle flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--dt-text)]">Launch at login</p>
                  <p className="truncate text-[11px] text-[var(--dt-text-muted)]">
                    Start Sky Track automatically with Windows/macOS
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={startup.enabled}
                  aria-label="Start Sky Track at login"
                  data-checked={startup.enabled}
                  disabled={startupBusy}
                  onClick={() => {
                    const enabled = !startup.enabled;
                    setStartupBusy(true);
                    void bridge.setStartup(enabled).then(setStartup).catch(e => {
                      setError(e instanceof Error ? e.message : 'Could not update startup setting.');
                    }).finally(() => setStartupBusy(false));
                  }}
                  className="dt-switch disabled:opacity-50"
                >
                  <span className="dt-switch-thumb" />
                </button>
              </div>
            )}

            {updateState && (
              <div
                className="rounded-xl border px-3.5 py-2.5"
                style={
                  updateState.status === 'available' || updateState.status === 'downloaded'
                    ? {
                        background: 'var(--dt-positive-bg)',
                        borderColor: 'var(--dt-positive-border)',
                      }
                    : {
                        background: 'var(--dt-elevated)',
                        borderColor: 'var(--dt-border)',
                      }
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p
                      className="truncate text-[11px] font-medium"
                      style={{
                        color:
                          updateState.status === 'error'
                            ? 'var(--dt-danger-text)'
                            : updateState.status === 'available' || updateState.status === 'downloaded'
                              ? 'var(--dt-positive-text)'
                              : 'var(--dt-text-secondary)',
                      }}
                    >
                      {updateState.message}
                    </p>
                    {updateRequired && (
                      <p className="mt-0.5 text-[10px] font-medium text-[var(--dt-warning-text)]">
                        Install this update to check in or resume.
                      </p>
                    )}
                  </div>

                  {updateState.status === 'available' || updateState.status === 'downloaded' ? (
                    <button
                      type="button"
                      className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                      disabled={updateBusy}
                      onClick={() => void runUpdateAction(() => bridge.applyUpdate())}
                    >
                      {updateState.manualUpdate && updateState.status === 'available'
                        ? 'Download installer'
                        : updateState.status === 'downloaded'
                          ? 'Restart & Update'
                          : updateState.availableVersion
                            ? `Update v${updateState.availableVersion}`
                            : 'Update'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="dt-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-50"
                      disabled={updateBusy || updateState.status === 'checking' || updateState.status === 'downloading'}
                      onClick={() => void runUpdateAction(() => bridge.checkForUpdate())}
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${updateState.status === 'checking' ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>
                        {updateState.status === 'downloading'
                          ? `${updateState.progressPercent ?? 0}%`
                          : updateState.status === 'checking'
                            ? 'Checking…'
                            : 'Check updates'}
                      </span>
                    </button>
                  )}
                </div>

                {updateState.status === 'downloading' && updateState.progressPercent !== null && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--dt-border)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${updateState.progressPercent}%`, background: 'var(--dt-accent)' }}
                    />
                  </div>
                )}
              </div>
            )}
          </footer>
        </div>
      )}
    </main>
  );
}
