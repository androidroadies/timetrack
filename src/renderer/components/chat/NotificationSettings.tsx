import { useState } from 'react';
import { Bell, X } from 'lucide-react';
import type { ChatNotificationPreferences, ChatOrgSettings } from '@shared/chat';

export function NotificationSettings({
  prefs,
  orgPolicy,
  onChange,
  onTestNotification,
  onClose,
}: {
  prefs: ChatNotificationPreferences;
  orgPolicy?: ChatOrgSettings['notification_policy'] | null;
  onChange: (next: ChatNotificationPreferences) => void;
  onTestNotification?: () => Promise<boolean>;
  onClose?: () => void;
}) {
  const [testStatus, setTestStatus] = useState<'idle' | 'sent' | 'blocked'>('idle');

  async function handleTest() {
    if (!onTestNotification) return;
    const ok = await onTestNotification();
    setTestStatus(ok ? 'sent' : 'blocked');
    window.setTimeout(() => setTestStatus('idle'), 3500);
  }

  return (
    <div
      className="space-y-2 rounded-xl border p-3 text-xs"
      style={{
        borderColor: 'var(--dt-border)',
        background: 'var(--dt-surface)',
        color: 'var(--dt-text)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Bell className="h-3.5 w-3.5 text-[var(--dt-accent-text)]" aria-hidden="true" />
          Notification Preferences
        </span>
        <div className="flex items-center gap-1.5">
          {onTestNotification && (
            <button
              type="button"
              onClick={() => void handleTest()}
              className="rounded-lg border px-2 py-0.5 text-[11px] font-medium transition-colors"
              style={{
                borderColor: 'var(--dt-border-strong)',
                background: 'var(--dt-elevated)',
                color: 'var(--dt-text-secondary)',
              }}
            >
              Test
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notification preferences"
              className="dt-icon-btn h-6 w-6"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {orgPolicy === 'disabled' && (
        <p
          className="rounded-lg border px-2.5 py-1.5 text-[11px]"
          style={{
            background: 'var(--dt-warning-bg)',
            borderColor: 'var(--dt-warning-border)',
            color: 'var(--dt-warning-text)',
          }}
        >
          Chat notifications are disabled by your organisation administrator.
        </p>
      )}
      {orgPolicy === 'mentions_only' && (
        <p
          className="rounded-lg border px-2.5 py-1.5 text-[11px]"
          style={{
            background: 'var(--dt-accent-soft)',
            borderColor: 'var(--dt-accent)',
            color: 'var(--dt-accent-text)',
          }}
        >
          Organisation policy: notifications are delivered for @mentions only.
        </p>
      )}

      <label className="flex items-center justify-between">
        <span>Do Not Disturb</span>
        <input
          type="checkbox"
          checked={prefs.dnd_enabled}
          onChange={(e) => onChange({ ...prefs, dnd_enabled: e.target.checked })}
          className="accent-sky-500"
        />
      </label>
      <label className="flex items-center justify-between">
        <span>Show message previews</span>
        <input
          type="checkbox"
          checked={prefs.show_previews}
          onChange={(e) => onChange({ ...prefs, show_previews: e.target.checked })}
          className="accent-sky-500"
        />
      </label>
      <label className="flex items-center justify-between">
        <span>Notification sounds</span>
        <input
          type="checkbox"
          checked={prefs.sound_enabled}
          onChange={(e) => onChange({ ...prefs, sound_enabled: e.target.checked })}
          className="accent-sky-500"
        />
      </label>

      {testStatus === 'sent' && (
        <p className="text-[11px]" style={{ color: 'var(--dt-positive-text)' }}>
          Test notification sent. If no banner appeared, check your OS notification settings for Sky Track.
        </p>
      )}
      {testStatus === 'blocked' && (
        <p className="text-[11px]" style={{ color: 'var(--dt-warning-text)' }}>
          OS desktop notifications are unavailable or blocked. Enable notifications for Sky Track in system settings.
        </p>
      )}
    </div>
  );
}
