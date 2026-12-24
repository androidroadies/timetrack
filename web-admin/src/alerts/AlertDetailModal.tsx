import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, Mail } from 'lucide-react';
import type { AlertLogItem, AlertNotificationLogItem } from '../api';
import { AlertBanner, Badge, LoadingState, Modal } from '../components';
import { formatDurationSeconds, formatTimestampWithSeconds } from '../formatters';

interface AlertDetailModalProps {
  alert: AlertLogItem | null;
  timezone: string;
  call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>;
  onClose: () => void;
  onStatusUpdated: (updated: AlertLogItem) => void;
}

export function AlertDetailModal({
  alert,
  timezone,
  call,
  onClose,
  onStatusUpdated,
}: AlertDetailModalProps) {
  const [notifications, setNotifications] = useState<AlertNotificationLogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const alertId = alert?.id ?? null;
  const alertNotes = alert?.resolution_notes ?? '';

  useEffect(() => {
    if (!alertId) return;
    let active = true;
    setNotes(alertNotes);
    setError('');
    setLoading(true);
    void call<{ alert: AlertLogItem; notifications: AlertNotificationLogItem[] }>('get_alert_log_details', {
      alertId,
    })
      .then((res) => {
        if (active) setNotifications(res.notifications ?? []);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load alert details');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [alertId, alertNotes, call]);

  if (!alert) return null;

  async function updateStatus(nextStatus: 'reviewed' | 'resolved') {
    if (!alert || saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await call<{ ok: boolean; alert: AlertLogItem }>('update_alert_log_status', {
        alertId: alert.id,
        reviewStatus: nextStatus,
        resolutionNotes: nextStatus === 'resolved' ? notes.trim() || null : undefined,
      });
      if (res.alert) onStatusUpdated(res.alert);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update alert status');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      size="md"
      title={alert.title}
      subtitle={`${alert.rule_name_snapshot} · ${formatTimestampWithSeconds(alert.triggered_at, timezone)}`}
      onClose={() => { if (!saving) onClose(); }}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-[8px]">
          {alert.review_status === 'open' && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving}
              onClick={() => void updateStatus('reviewed')}
            >
              <Eye size={13} /> Mark as Reviewed
            </button>
          )}
          {alert.review_status !== 'resolved' && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={saving}
              onClick={() => void updateStatus('resolved')}
            >
              <CheckCircle2 size={13} /> Resolve Alert
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={onClose}>
            Close
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-[12px] text-[13px]">
        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        {alert.rule_type === 'job_portal' && (
          <AlertBanner tone="info">
            Recorded as a <strong>policy event</strong>. Job portal access is not automatically classified as misconduct.
          </AlertBanner>
        )}

        <div
          className="grid grid-cols-1 gap-[10px] rounded-[8px] p-[12px] sm:grid-cols-2"
          style={{ background: 'var(--bg-input)', border: '1px solid var(--border)' }}
        >
          <div>
            <span className="muted block text-[11px] uppercase">Employee</span>
            <strong>{alert.employee_name_snapshot}</strong>
            <div className="muted text-[12px]">
              {alert.employee_email_snapshot}
              {alert.employee_code_snapshot ? ` · ${alert.employee_code_snapshot}` : ''}
            </div>
          </div>
          <div>
            <span className="muted block text-[11px] uppercase">Team (at alert time)</span>
            <strong>{alert.team_name_snapshot || 'Unassigned'}</strong>
          </div>
          <div>
            <span className="muted block text-[11px] uppercase">Alert Rule</span>
            <strong>{alert.rule_name_snapshot}</strong>
          </div>
          <div>
            <span className="muted block text-[11px] uppercase">Review &amp; Notification</span>
            <div className="mt-[2px] flex flex-wrap gap-[6px]">
              <Badge tone={alert.review_status === 'resolved' ? 'positive' : alert.review_status === 'reviewed' ? 'accent' : 'warning'}>
                {alert.review_status}
              </Badge>
              <Badge tone={alert.notification_status === 'sent' ? 'positive' : alert.notification_status === 'failed' ? 'danger' : 'neutral'}>
                {alert.notification_status.replace(/_/g, ' ')}
              </Badge>
            </div>
          </div>
          {alert.duration_seconds !== null && (
            <div className="sm:col-span-2">
              <span className="muted block text-[11px] uppercase">Duration Breakdown</span>
              <div className="mt-[2px] flex flex-wrap gap-[12px] tabular">
                <span>Actual: <strong>{formatDurationSeconds(alert.duration_seconds, true)}</strong></span>
                {alert.allowed_seconds !== null && (
                  <span>Allowed: <strong>{formatDurationSeconds(alert.allowed_seconds, true)}</strong></span>
                )}
                {alert.exceeded_seconds !== null && (
                  <span style={{ color: 'var(--danger-text)' }}>
                    Exceeded: <strong>{formatDurationSeconds(alert.exceeded_seconds, true)}</strong>
                  </span>
                )}
              </div>
            </div>
          )}
          <div className="sm:col-span-2">
            <span className="muted block text-[11px] uppercase">Alert Details</span>
            <p className="mt-[2px] break-words">{alert.details}</p>
            {alert.matched_url && (
              <div className="muted mt-[4px] break-all text-[12px]">URL: {alert.matched_url}</div>
            )}
          </div>
        </div>

        {alert.review_status !== 'resolved' && (
          <label className="field">
            <span className="field-label">Resolution Notes (optional)</span>
            <textarea
              className="input"
              rows={2}
              maxLength={600}
              value={notes}
              disabled={saving}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add review remarks before resolving…"
            />
          </label>
        )}

        {alert.resolution_notes && alert.review_status === 'resolved' && (
          <div className="rounded-[8px] p-[10px]" style={{ background: 'var(--positive-bg)', border: '1px solid var(--positive-border)' }}>
            <span className="block text-[11px] font-semibold uppercase">Resolution Notes</span>
            <p className="mt-[2px]">{alert.resolution_notes}</p>
            {alert.resolved_by && (
              <span className="muted text-[11px]">
                Resolved by {alert.resolved_by} {alert.resolved_at ? `on ${formatTimestampWithSeconds(alert.resolved_at, timezone)}` : ''}
              </span>
            )}
          </div>
        )}

        <div>
          <div className="mb-[6px] flex items-center gap-[6px] font-semibold">
            <Mail size={14} className="muted" />
            <span>Notification Delivery Log ({notifications.length})</span>
          </div>
          {loading ? (
            <LoadingState message="Loading delivery history…" />
          ) : notifications.length === 0 ? (
            <p className="muted text-[12px]">No email notifications recorded for this alert.</p>
          ) : (
            <div className="table-wrap" role="region" aria-label="Notification deliveries" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>Recipient</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Attempts</th>
                  </tr>
                </thead>
                <tbody>
                  {notifications.map((n) => (
                    <tr key={n.id}>
                      <td className="break-all text-[12px]">{n.recipient_email}</td>
                      <td className="text-[12px]">{(n.recipient_type || 'email').replace(/_/g, ' ')}</td>
                      <td>
                        <Badge tone={n.status === 'sent' ? 'positive' : n.status === 'failed' ? 'danger' : 'neutral'}>
                          {n.status.replace(/_/g, ' ')}
                        </Badge>
                        {n.last_error && <div className="muted text-[11px]">{n.last_error}</div>}
                      </td>
                      <td className="tabular">{n.attempt_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
