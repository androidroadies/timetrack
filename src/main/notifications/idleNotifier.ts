import { IDLE_NOTIFICATION_REPEAT_SECONDS } from '@shared/supabaseDesktop';

export interface IdleNotificationState {
  userId: string;
  idleStartedAtMs: number;
  idleDurationSeconds: number;
}

export interface NativeNotificationHandle {
  close(): void;
}

export interface NativeNotificationPayload {
  title: string;
  body: string;
  silent?: boolean;
}

export interface IdleNotificationOptions {
  repeatIntervalMs?: number;
  isSupported?: () => boolean;
  showNotification: (
    payload: NativeNotificationPayload,
    onClose: () => void,
  ) => NativeNotificationHandle | null;
}

export function formatIdleDuration(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  if (clamped < 60) {
    return `${clamped} ${clamped === 1 ? 'second' : 'seconds'}`;
  }
  const totalMinutes = Math.floor(clamped / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (hours > 0) {
    parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  }
  if (minutes > 0) {
    parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  }
  return parts.join(' ');
}

export function buildIdleNotificationMessage(
  idleDurationSeconds: number,
  isRepeat: boolean,
): NativeNotificationPayload {
  const durationText = formatIdleDuration(idleDurationSeconds);
  if (!isRepeat) {
    return {
      title: 'Idle time detected',
      body: `No mouse or keyboard activity for ${durationText}. Move your mouse or press a key to resume active tracking.`,
      silent: false,
    };
  }
  return {
    title: 'Still idle',
    body: `You have been idle for ${durationText}. Resume activity or pause your session in Sky Track.`,
    silent: false,
  };
}

export class IdleNotificationController {
  private readonly repeatIntervalMs: number;
  private readonly isSupported: () => boolean;
  private readonly showNotification: IdleNotificationOptions['showNotification'];

  private activeSessionKey: string | null = null;
  private lastNotifiedAtMs: number | null = null;
  private notificationCount = 0;
  private visible: NativeNotificationHandle | null = null;

  constructor(options: IdleNotificationOptions) {
    this.repeatIntervalMs = Math.max(
      1000,
      options.repeatIntervalMs ?? IDLE_NOTIFICATION_REPEAT_SECONDS * 1000,
    );
    this.isSupported = options.isSupported ?? (() => true);
    this.showNotification = options.showNotification;
  }

  evaluate(state: IdleNotificationState | null, nowMs = Date.now()): boolean {
    if (!state) {
      this.dismiss();
      return false;
    }

    const sessionKey = `${state.userId}:${state.idleStartedAtMs}`;
    if (this.activeSessionKey !== null && this.activeSessionKey !== sessionKey) {
      this.dismiss();
    }

    if (this.lastNotifiedAtMs !== null && nowMs < this.lastNotifiedAtMs) {
      this.lastNotifiedAtMs = nowMs;
    }

    const isInitial = this.activeSessionKey === null;
    const isRepeatDue =
      !isInitial &&
      this.lastNotifiedAtMs !== null &&
      nowMs - this.lastNotifiedAtMs >= this.repeatIntervalMs;

    if (!isInitial && !isRepeatDue) {
      return false;
    }

    if (!this.isSupported()) {
      return false;
    }

    // Close the previous idle notification before showing a refreshed reminder
    // so the OS notification center does not stack duplicates.
    this.closeVisible();

    const payload = buildIdleNotificationMessage(
      state.idleDurationSeconds,
      this.notificationCount > 0,
    );

    let closed = false;
    let handle: NativeNotificationHandle | null = null;
    try {
      handle = this.showNotification(payload, () => {
        closed = true;
        if (this.visible === handle) {
          this.visible = null;
        }
      });
    } catch {
      handle = null;
    }

    this.activeSessionKey = sessionKey;
    this.lastNotifiedAtMs = nowMs;
    this.notificationCount += 1;
    this.visible = closed ? null : handle;
    return handle !== null;
  }

  dismiss(): void {
    this.closeVisible();
    this.activeSessionKey = null;
    this.lastNotifiedAtMs = null;
    this.notificationCount = 0;
  }

  private closeVisible(): void {
    const current = this.visible;
    this.visible = null;
    if (!current) return;
    try {
      current.close();
    } catch {
      // Ignore errors from already-closed native notifications.
    }
  }
}
