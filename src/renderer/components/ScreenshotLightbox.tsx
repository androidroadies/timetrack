import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  Monitor,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatDisplayDateTime } from '@shared/time';
import type { AdminGalleryItem } from '@shared/types';
import { getDesktopApi } from '../services/desktopApi';
import { useScreenshotWheelZoom } from './useScreenshotWheelZoom';

const zoomLevels = [100, 125, 150, 200, 250, 300, 400];
const zoomButtonClass = 'rounded-lg p-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40';

interface ScreenshotLightboxProps {
  items: AdminGalleryItem[];
  index: number | null;
  targetUserId: string;
  timeZone: string;
  onClose: () => void;
  onChangeIndex: (nextIndex: number) => void;
}

export function ScreenshotLightbox({
  items,
  index,
  targetUserId,
  timeZone,
  onClose,
  onChangeIndex,
}: ScreenshotLightboxProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const zoom = zoomLevels[zoomIndex] ?? 100;
  useScreenshotWheelZoom(viewport, imageSize !== null, zoomLevels.length - 1, setZoomIndex);

  const activeItem = index !== null ? items[index] ?? null : null;

  useEffect(() => {
    if (!activeItem) return;
    let cancelled = false;
    setLoading(true);
    setErrMsg(null);
    setImageUrl(null);
    setImageSize(null);
    setZoomIndex(0);

    getDesktopApi()
      .admin.getScreenshotData(activeItem.google_drive_file_id, targetUserId)
      .then((dataUrl) => {
        if (!cancelled) setImageUrl(dataUrl);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrMsg(err instanceof Error ? err.message : 'Failed to load screenshot');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeItem, targetUserId]);

  useEffect(() => {
    if (index === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && index > 0) onChangeIndex(index - 1);
      else if (e.key === 'ArrowRight' && index < items.length - 1) onChangeIndex(index + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, items.length, onClose, onChangeIndex]);

  if (!activeItem || index === null) return null;

  const openInDrive = async () => {
    await getDesktopApi().system.openExternalUrl(activeItem.drive_web_url);
  };

  const downloadActive = () => {
    if (!imageUrl) return;
    const a = document.createElement('a');
    a.href = imageUrl;
    a.download = activeItem.file_name || `screenshot-${activeItem.id}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 text-white backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold text-white">{activeItem.file_name}</span>
          <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
            {formatDisplayDateTime(activeItem.captured_at, timeZone)}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
            <Monitor className="h-3.5 w-3.5" />
            Display {activeItem.monitor} ({activeItem.device_name || activeItem.device_id})
          </span>
          <span className="text-xs text-slate-400">
            {index + 1} / {items.length}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div role="group" aria-label="Screenshot zoom" className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={!imageSize || zoomIndex === 0}
              onClick={() => setZoomIndex((current) => Math.max(0, current - 1))}
              className={zoomButtonClass}
            >
              <ZoomOut className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label={`Zoom ${zoom}%. Reset to fit`}
              title="Reset to fit"
              disabled={!imageSize || zoomIndex === 0}
              onClick={() => setZoomIndex(0)}
              className={`${zoomButtonClass} min-w-12 text-xs tabular-nums`}
            >
              {zoom}%
            </button>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={!imageSize || zoomIndex === zoomLevels.length - 1}
              onClick={() => setZoomIndex((current) => Math.min(zoomLevels.length - 1, current + 1))}
              className={zoomButtonClass}
            >
              <ZoomIn className="h-5 w-5" />
            </button>
          </div>
          <button
            type="button"
            disabled={!imageUrl}
            onClick={downloadActive}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Download
          </button>
          <button
            type="button"
            onClick={() => void openInDrive()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open in Google Drive
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-20 py-6">
        <button
          type="button"
          disabled={index <= 0}
          onClick={() => onChangeIndex(index - 1)}
          aria-label="Previous screenshot"
          className="absolute left-4 z-10 rounded-full border border-slate-700 bg-slate-900/80 p-3 text-white transition hover:bg-slate-800 disabled:opacity-30"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>

        {loading && (
          <div className="flex flex-col items-center gap-2 text-slate-300">
            <Loader2 className="h-8 w-8 animate-spin text-sky-400" />
            <span className="text-xs">Loading full-resolution screenshot from Google Drive...</span>
          </div>
        )}

        {errMsg && (
          <div className="rounded-xl border border-rose-700 bg-rose-950/60 px-4 py-3 text-sm text-rose-200">
            {errMsg}
          </div>
        )}

        {!loading && !errMsg && imageUrl && (
          <div
            ref={setViewport}
            role="region"
            aria-label="Screenshot preview"
            tabIndex={zoomIndex > 0 ? 0 : undefined}
            onKeyDown={(event) => {
              if (zoomIndex > 0 && event.key.startsWith('Arrow')) event.stopPropagation();
            }}
            className="h-full w-full overflow-auto [container-type:size]"
          >
            <div className="flex min-h-full min-w-full w-max items-center justify-center">
              <img
                src={imageUrl}
                alt={activeItem.file_name}
                onLoad={({ currentTarget }) => setImageSize({
                  width: currentTarget.naturalWidth,
                  height: currentTarget.naturalHeight,
                })}
                className="block h-auto max-w-none rounded-lg"
                style={{
                  width: imageSize
                    ? `calc(min(${imageSize.width}px, 100cqw, ${100 * imageSize.width / imageSize.height}cqh) * ${zoom / 100})`
                    : 0,
                }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={index >= items.length - 1}
          onClick={() => onChangeIndex(index + 1)}
          aria-label="Next screenshot"
          className="absolute right-4 z-10 rounded-full border border-slate-700 bg-slate-900/80 p-3 text-white transition hover:bg-slate-800 disabled:opacity-30"
        >
          <ChevronRight className="h-6 w-6" />
        </button>
      </div>
    </div>
  );
}
