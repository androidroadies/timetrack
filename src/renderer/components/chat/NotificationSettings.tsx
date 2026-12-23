import type { ChatNotificationPreferences } from '@shared/chat';

export function NotificationSettings({
  prefs,
  onChange,
}: {
  prefs: ChatNotificationPreferences;
  onChange: (next: ChatNotificationPreferences) => void;
}) {
  return (
    <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-200">
      <p className="font-semibold text-zinc-100">Notification Preferences</p>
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
    </div>
  );
}
