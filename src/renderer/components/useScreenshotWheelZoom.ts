import { useEffect } from 'react';

export function useScreenshotWheelZoom(
  viewport: HTMLDivElement | null,
  enabled: boolean,
  maxLevel: number,
  setLevel: (update: (current: number) => number) => void,
) {
  useEffect(() => {
    if (!viewport || !enabled) return;

    let lastZoomTime = -Infinity;
    function onWheel(event: WheelEvent) {
      if (event.shiftKey || event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();

      const now = performance.now();
      if (now - lastZoomTime < 90) return;
      lastZoomTime = now;

      const direction = event.deltaY < 0 ? 1 : -1;
      setLevel((current) => Math.max(0, Math.min(maxLevel, current + direction)));
    }

    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [viewport, enabled, maxLevel, setLevel]);
}
