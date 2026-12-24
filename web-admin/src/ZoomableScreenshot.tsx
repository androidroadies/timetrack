import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';
import { useScreenshotWheelZoom } from '../../src/renderer/components/useScreenshotWheelZoom';

const zoomLevels = [100, 125, 150, 200, 250, 300, 400];

export function ZoomableScreenshot({ src, alt }: { src: string; alt: string }) {
  const [level, setLevel] = useState(0);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const zoom = zoomLevels[level] ?? 100;
  useScreenshotWheelZoom(viewport, imageSize !== null, zoomLevels.length - 1, setLevel);

  useEffect(() => {
    setLevel(0);
    setImageSize(null);
  }, [src]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement === containerRef.current) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void containerRef.current.requestFullscreen().catch(() => undefined);
    }
  };

  return (
    <div ref={containerRef} className="screenshot-zoom">
      <div className="screenshot-zoom-controls" role="group" aria-label="Screenshot zoom">
        <button type="button" className="btn btn-secondary btn-sm" aria-label="Zoom out"
          disabled={!imageSize || level === 0} onClick={() => setLevel(level - 1)}>
          <ZoomOut size={16} />
        </button>
        <button type="button" className="btn btn-secondary btn-sm tabular"
          aria-label={`Zoom ${zoom}%. Reset to fit`} title="Reset to fit"
          disabled={!imageSize || level === 0} onClick={() => setLevel(0)}>
          {zoom}%
        </button>
        <button type="button" className="btn btn-secondary btn-sm" aria-label="Zoom in"
          disabled={!imageSize || level === zoomLevels.length - 1} onClick={() => setLevel(level + 1)}>
          <ZoomIn size={16} />
        </button>
        <button type="button" className="btn btn-secondary btn-sm"
          aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
          title={isFullscreen ? 'Exit full screen' : 'Full screen'}
          disabled={!imageSize} onClick={toggleFullscreen}>
          {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
      <div ref={setViewport} className="screenshot-zoom-viewport" role="region" aria-label="Screenshot image"
        tabIndex={level > 0 ? 0 : undefined}
        onKeyDown={(event) => {
          if (level > 0 && event.key.startsWith('Arrow')) event.stopPropagation();
        }}>
        <div className="screenshot-zoom-content">
          <img src={src} alt={alt}
            onLoad={({ currentTarget }) => setImageSize({
              width: currentTarget.naturalWidth,
              height: currentTarget.naturalHeight,
            })}
            style={{ width: imageSize
              ? `calc(min(${imageSize.width}px, 100cqw, ${100 * imageSize.width / imageSize.height}cqh) * ${zoom / 100})`
              : 0 }}
          />
        </div>
      </div>
    </div>
  );
}
