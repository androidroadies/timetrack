import { useState } from 'react';
import type { ChatOrgSettings } from '../../../src/shared/chat';

export type CommunicationSection = 'overview' | 'groups' | 'files' | 'settings';

export function AdminCommunicationPage({
  section,
  organizationId,
  initialSettings,
  onSaveSettings,
}: {
  section: CommunicationSection;
  organizationId: string;
  initialSettings?: Partial<ChatOrgSettings>;
  onSaveSettings?: (settings: Partial<ChatOrgSettings>) => Promise<void> | void;
}) {
  const [settings, setSettings] = useState<ChatOrgSettings>({
    organization_id: organizationId,
    chat_enabled: initialSettings?.chat_enabled ?? true,
    allow_group_creation: initialSettings?.allow_group_creation ?? true,
    allow_file_sharing: initialSettings?.allow_file_sharing ?? true,
    max_file_size_bytes: initialSettings?.max_file_size_bytes ?? 26_214_400,
    allowed_file_types: initialSettings?.allowed_file_types ?? ['jpg', 'jpeg', 'png', 'pdf', 'docx', 'xlsx', 'zip'],
    message_retention_days: initialSettings?.message_retention_days ?? 365,
    allow_after_hours: initialSettings?.allow_after_hours ?? true,
    notification_policy: initialSettings?.notification_policy ?? 'all',
    moderation_enabled: initialSettings?.moderation_enabled ?? false,
  });
  const [saved, setSaved] = useState(false);

  async function handleSave() {
    await onSaveSettings?.(settings);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="space-y-4 text-sm text-zinc-100">
      <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
        <h2 className="text-base font-semibold capitalize">
          Communication — {section === 'overview' ? 'Chat Overview' : section === 'files' ? 'Shared Files' : section}
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          Organisation-isolated messaging & file sharing controls for {organizationId}. Private employee DMs are not
          exposed to administrators by default; any compliance access is audited.
        </p>
      </div>

      {section === 'overview' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
            <p className="text-xs text-zinc-400">Chat Status</p>
            <p className="mt-1 text-lg font-semibold">{settings.chat_enabled ? 'Enabled' : 'Disabled'}</p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
            <p className="text-xs text-zinc-400">Max Attachment Size</p>
            <p className="mt-1 text-lg font-semibold">{Math.round(settings.max_file_size_bytes / (1024 * 1024))} MB</p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
            <p className="text-xs text-zinc-400">Retention Policy</p>
            <p className="mt-1 text-lg font-semibold">{settings.message_retention_days} days</p>
          </div>
        </div>
      )}

      {section === 'settings' && (
        <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-xs">
          <label className="flex items-center justify-between">
            <span>Enable organisation chat</span>
            <input
              type="checkbox"
              checked={settings.chat_enabled}
              onChange={(e) => setSettings({ ...settings, chat_enabled: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between">
            <span>Allow employees to create groups</span>
            <input
              type="checkbox"
              checked={settings.allow_group_creation}
              onChange={(e) => setSettings({ ...settings, allow_group_creation: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between">
            <span>Allow file sharing</span>
            <input
              type="checkbox"
              checked={settings.allow_file_sharing}
              onChange={(e) => setSettings({ ...settings, allow_file_sharing: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between">
            <span>Allow chat outside working hours</span>
            <input
              type="checkbox"
              checked={settings.allow_after_hours}
              onChange={(e) => setSettings({ ...settings, allow_after_hours: e.target.checked })}
            />
          </label>
          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => void handleSave()}
              className="rounded-lg bg-sky-500 px-3.5 py-1.5 font-semibold text-black hover:bg-sky-400"
            >
              Save Chat Settings
            </button>
            {saved && <span className="text-emerald-400">Saved</span>}
          </div>
        </div>
      )}
    </div>
  );
}
