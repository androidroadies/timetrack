import { useCallback, useEffect, useState } from 'react';
import type { MonitorRuntimeState } from '@shared/types';
import { getDesktopApi } from '../services/desktopApi';

export function useMonitorState(enabled: boolean) {
  const [state, setState] = useState<MonitorRuntimeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const next = await getDesktopApi().monitor.getState();
      setState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load monitor status');
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const unsubscribe = getDesktopApi().monitor.onStateChanged((next) => {
      setState(next);
    });
    return unsubscribe;
  }, [enabled, refresh]);

  const runAction = useCallback(async (action: () => Promise<MonitorRuntimeState>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      setState(next);
      return next;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Operation failed';
      setError(msg);
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    state,
    error,
    busy,
    clearError: () => setError(null),
    refresh,
    acceptConsent: () => runAction(() => getDesktopApi().monitor.acceptConsent()),
    start: () => runAction(() => getDesktopApi().monitor.start()),
    pause: () => runAction(() => getDesktopApi().monitor.pause()),
    resume: () => runAction(() => getDesktopApi().monitor.resume()),
    stop: () => runAction(() => getDesktopApi().monitor.stop()),
    triggerSync: () => runAction(() => getDesktopApi().monitor.triggerSync()),
  };
}
