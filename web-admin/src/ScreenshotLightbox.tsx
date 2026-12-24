import { useEffect, useLayoutEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Download, Flag, Monitor, X } from 'lucide-react';
import type { ApplicationLog, Shot } from './api';
import { Badge } from './components';
import { formatDurationSeconds, formatTimestamp, getLocalDateString } from './formatters';
import { downloadImageUrl } from './utils/zipDownload';
import { ZoomableScreenshot } from './ZoomableScreenshot';

interface ScreenshotLightboxProps {
  shots: Shot[];
  index: number;
  appLogs: ApplicationLog[];
  userName?: string;
  timezone: string;
  canFlag: boolean;
  flaggingShotId: string | null;
  onFlagShot: (shot: Shot) => void;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}

export function ScreenshotLightbox({
  shots,
  index,
  appLogs,
  userName,
  timezone,
  canFlag,
  flaggingShotId,
  onFlagShot,
  onChangeIndex,
  onClose,
}: ScreenshotLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previewShot = shots[index] ?? null;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft' && index > 0) {
        onChangeIndex(index - 1);
      } else if (e.key === 'ArrowRight' && index < shots.length - 1) {
        onChangeIndex(index + 1);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, shots.length, onChangeIndex]);

  if (!previewShot) return null;

  const shotMs = Date.parse(previewShot.captured_at);
  const shotDateLabel = Number.isFinite(shotMs)
    ? getLocalDateString(new Date(shotMs), timezone)
    : previewShot.captured_at.slice(0, 10);

  const matchingLogs = appLogs.filter(log => {
    if (log.device_id !== previewShot.device_id) return false;
    const startMs = Date.parse(log.window_start);
    const endMs = Date.parse(log.window_end);
    return Number.isFinite(shotMs) && shotMs >= startMs && shotMs <= endMs;
  });
  const displayLogs = matchingLogs.length > 0
    ? matchingLogs
    : appLogs.filter(log => log.device_id === previewShot.device_id).slice(0, 20);

  return (
    <dialog
      ref={dialogRef}
      className="overlay"
      aria-label="Screenshot preview"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <section className="lightbox" onClick={e => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <h2>
              {userName ? `${userName} | ` : ''}
              {formatTimestamp(previewShot.captured_at, timezone)}
            </h2>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              <Monitor size={12} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
              {previewShot.device_name} · Display {previewShot.monitor}
              {previewShot.width && previewShot.height ? ` · ${previewShot.width}×${previewShot.height}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {canFlag && (
              <button
                type="button"
                className={`btn btn-secondary btn-sm${previewShot.is_flagged ? ' flagged' : ''}`}
                title={previewShot.is_flagged ? 'Flagged (protected from removal)' : 'Flag screenshot (never remove)'}
                disabled={flaggingShotId === previewShot.id}
                onClick={() => onFlagShot(previewShot)}
              >
                <Flag size={14} fill={previewShot.is_flagged ? 'currentColor' : 'none'} />
                <span>{previewShot.is_flagged ? 'Flagged' : 'Flag'}</span>
              </button>
            )}
            {previewShot.url && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                title="Download screenshot"
                onClick={() => {
                  if (previewShot.url) {
                    void downloadImageUrl(previewShot.url, `screenshot-${shotDateLabel}-${previewShot.id}.png`);
                  }
                }}
              >
                <Download size={14} />
                <span>Download</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={index <= 0}
              onClick={() => onChangeIndex(Math.max(0, index - 1))}
            >
              <ChevronLeft size={14} />
              <span>Prev</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={index >= shots.length - 1}
              onClick={() => onChangeIndex(Math.min(shots.length - 1, index + 1))}
            >
              <span>Next</span>
              <ChevronRight size={14} />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClose}
            >
              <X size={14} />
              <span>Close</span>
            </button>
          </div>
        </div>

        <div className="lightbox-body">
          <div className="lightbox-stage">
            {previewShot.url ? (
              <ZoomableScreenshot src={previewShot.url} alt={`Screenshot from ${previewShot.device_name}`} />
            ) : (
              <span className="muted">Image unavailable</span>
            )}
          </div>

          <aside className="lightbox-logs" aria-label="Application Logs">
            <div className="lightbox-logs-head">Application Logs</div>
            <div className="lightbox-logs-list">
              {displayLogs.length === 0 ? (
                <div className="lightbox-logs-empty">No application logs for this window</div>
              ) : (
                displayLogs.map(log => (
                  <div key={log.id} className="lightbox-log-item">
                    <div className="lightbox-log-row">
                      <strong>{log.app_name}</strong>
                      <span className="muted tabular">{formatDurationSeconds(log.duration_seconds)}</span>
                    </div>
                    {log.url && (
                      <div className="lightbox-log-sub" title={log.url}>{log.url}</div>
                    )}
                    {log.window_title && (
                      <div className="lightbox-log-sub" title={log.window_title}>{log.window_title}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>

        <div className="lightbox-foot">
          <span className="tabular">
            Screenshot {index + 1} of {shots.length} on this page
          </span>
          <span className="muted">Use ← / → arrow keys to navigate, Esc to close</span>
        </div>

        <div className="lightbox-meta-bar">
          <div className="lightbox-meta-items">
            <span>
              <span className="muted">Device: </span>
              <strong>{previewShot.device_name}</strong>
            </span>
            <span>
              <span className="muted">Display: </span>
              <strong>{previewShot.monitor}</strong>
            </span>
            {previewShot.width && previewShot.height && (
              <span>
                <span className="muted">Resolution: </span>
                <strong className="tabular">{previewShot.width}×{previewShot.height}</strong>
              </span>
            )}
          </div>
          <div className="lightbox-meta-status">
            <Badge tone={previewShot.is_flagged ? 'warning' : 'neutral'} dot={Boolean(previewShot.is_flagged)}>
              {previewShot.is_flagged ? 'Flagged (Protected)' : 'Standard'}
            </Badge>
            <span className="muted tabular">
              {index + 1} / {shots.length}
            </span>
          </div>
        </div>
      </section>
    </dialog>
  );
}
