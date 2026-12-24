import { describe, expect, it, vi } from 'vitest';
import {
  IdleNotificationController,
  buildIdleNotificationMessage,
  formatIdleDuration,
  type NativeNotificationHandle,
  type NativeNotificationPayload,
} from '../src/main/notifications/idleNotifier';

describe('formatIdleDuration', () => {
  it('formats seconds, minutes, and hours cleanly', () => {
    expect(formatIdleDuration(0)).toBe('0 seconds');
    expect(formatIdleDuration(1)).toBe('1 second');
    expect(formatIdleDuration(45)).toBe('45 seconds');
    expect(formatIdleDuration(60)).toBe('1 minute');
    expect(formatIdleDuration(61)).toBe('1 minute');
    expect(formatIdleDuration(120)).toBe('2 minutes');
    expect(formatIdleDuration(360)).toBe('6 minutes');
    expect(formatIdleDuration(3600)).toBe('1 hour');
    expect(formatIdleDuration(3660)).toBe('1 hour 1 minute');
    expect(formatIdleDuration(3900)).toBe('1 hour 5 minutes');
    expect(formatIdleDuration(7200)).toBe('2 hours');
    expect(formatIdleDuration(7320)).toBe('2 hours 2 minutes');
  });
});

describe('buildIdleNotificationMessage', () => {
  it('creates distinct initial and repeat messages with sound enabled', () => {
    const initial = buildIdleNotificationMessage(60, false);
    expect(initial).toEqual({
      title: 'Idle time detected',
      body: 'No mouse or keyboard activity for 1 minute. Move your mouse or press a key to resume active tracking.',
      silent: false,
    });

    const repeat = buildIdleNotificationMessage(360, true);
    expect(repeat).toEqual({
      title: 'Still idle',
      body: 'You have been idle for 6 minutes. Resume activity or pause your session in Sky Track.',
      silent: false,
    });
  });
});

describe('IdleNotificationController', () => {
  it('fires when idle starts, repeats every 5 minutes without stacking, and closes when active', () => {
    const shown: Array<{
      payload: NativeNotificationPayload;
      close: ReturnType<typeof vi.fn>;
      triggerClose: () => void;
    }> = [];

    const controller = new IdleNotificationController({
      repeatIntervalMs: 300_000,
      showNotification: (payload, onClose) => {
        const close = vi.fn();
        const entry = { payload, close, triggerClose: onClose };
        shown.push(entry);
        return { close } satisfies NativeNotificationHandle;
      },
    });

    const t0 = Date.parse('2026-12-24T10:00:00.000Z');
    const idleStartedAtMs = t0 - 60_000;

    // Not idle yet -> no notification
    expect(controller.evaluate(null, t0)).toBe(false);
    expect(shown).toHaveLength(0);

    // Idle starts -> immediate initial notification
    expect(
      controller.evaluate({ userId: 'emp-1', idleStartedAtMs, idleDurationSeconds: 60 }, t0),
    ).toBe(true);
    expect(shown).toHaveLength(1);
    expect(shown[0]?.payload.title).toBe('Idle time detected');
    expect(shown[0]?.payload.body).toContain('1 minute');

    // Before 5 minutes -> does not re-notify
    expect(
      controller.evaluate(
        { userId: 'emp-1', idleStartedAtMs, idleDurationSeconds: 359 },
        t0 + 299_000,
      ),
    ).toBe(false);
    expect(shown).toHaveLength(1);
    expect(shown[0]?.close).not.toHaveBeenCalled();

    // At 5 minutes -> closes previous notification and fires repeat reminder
    expect(
      controller.evaluate(
        { userId: 'emp-1', idleStartedAtMs, idleDurationSeconds: 360 },
        t0 + 300_000,
      ),
    ).toBe(true);
    expect(shown).toHaveLength(2);
    expect(shown[0]?.close).toHaveBeenCalledTimes(1);
    expect(shown[1]?.payload.title).toBe('Still idle');
    expect(shown[1]?.payload.body).toContain('6 minutes');

    // Large clock jump (15 minutes later) -> fires once, not a burst
    expect(
      controller.evaluate(
        { userId: 'emp-1', idleStartedAtMs, idleDurationSeconds: 1260 },
        t0 + 1_200_000,
      ),
    ).toBe(true);
    expect(shown).toHaveLength(3);
    expect(shown[1]?.close).toHaveBeenCalledTimes(1);
    expect(shown[2]?.payload.body).toContain('21 minutes');

    expect(
      controller.evaluate(
        { userId: 'emp-1', idleStartedAtMs, idleDurationSeconds: 1261 },
        t0 + 1_201_000,
      ),
    ).toBe(false);
    expect(shown).toHaveLength(3);

    // Activity resumes -> closes visible notification and resets state
    expect(controller.evaluate(null, t0 + 1_210_000)).toBe(false);
    expect(shown[2]?.close).toHaveBeenCalledTimes(1);

    // Next idle period -> starts fresh with initial notification wording
    const nextStart = t0 + 1_800_000;
    expect(
      controller.evaluate(
        { userId: 'emp-1', idleStartedAtMs: nextStart, idleDurationSeconds: 60 },
        nextStart + 60_000,
      ),
    ).toBe(true);
    expect(shown).toHaveLength(4);
    expect(shown[3]?.payload.title).toBe('Idle time detected');
  });

  it('respects manual close callbacks, unsupported platforms, and thrown errors safely', () => {
    let supported = false;
    const closeFn = vi.fn();
    let triggerOnClose: (() => void) | null = null;
    const showNotification = vi.fn(
      (_payload: NativeNotificationPayload, onClose: () => void): NativeNotificationHandle => {
        triggerOnClose = onClose;
        return { close: closeFn };
      },
    );

    const controller = new IdleNotificationController({
      repeatIntervalMs: 300_000,
      isSupported: () => supported,
      showNotification,
    });

    const t0 = Date.parse('2026-12-24T10:00:00.000Z');
    const idleState = { userId: 'emp-1', idleStartedAtMs: t0 - 60_000, idleDurationSeconds: 60 };

    // Unsupported -> no notification shown
    expect(controller.evaluate(idleState, t0)).toBe(false);
    expect(showNotification).not.toHaveBeenCalled();

    // Supported -> notification shown; manual OS close prevents redundant close() on dismiss
    supported = true;
    expect(controller.evaluate(idleState, t0)).toBe(true);
    expect(showNotification).toHaveBeenCalledTimes(1);
    triggerOnClose?.();
    controller.dismiss();
    expect(closeFn).not.toHaveBeenCalled();

    // Thrown error in showNotification -> handled gracefully without retrying every second
    showNotification.mockImplementationOnce(() => {
      throw new Error('OS toast unavailable');
    });
    expect(controller.evaluate(idleState, t0 + 10_000)).toBe(false);
    expect(controller.evaluate(idleState, t0 + 11_000)).toBe(false);
    expect(showNotification).toHaveBeenCalledTimes(2);
  });

  it('handles synchronous onClose and backward clock adjustments cleanly', () => {
    const closeFn = vi.fn();
    const showNotification = vi.fn(
      (_payload: NativeNotificationPayload, onClose: () => void): NativeNotificationHandle => {
        onClose();
        return { close: closeFn };
      },
    );
    const controller = new IdleNotificationController({
      repeatIntervalMs: 300_000,
      showNotification,
    });

    const t0 = Date.parse('2026-12-24T10:00:00.000Z');
    const idleState = { userId: 'emp-1', idleStartedAtMs: t0 - 60_000, idleDurationSeconds: 60 };

    expect(controller.evaluate(idleState, t0)).toBe(true);
    // Because onClose ran synchronously, dismiss should not invoke close()
    controller.dismiss();
    expect(closeFn).not.toHaveBeenCalled();

    // Backward clock jump should re-anchor lastNotifiedAtMs rather than stalling repeats
    expect(controller.evaluate(idleState, t0)).toBe(true);
    expect(controller.evaluate(idleState, t0 - 600_000)).toBe(false);
    expect(controller.evaluate(idleState, t0 - 300_000)).toBe(true);
  });
});
