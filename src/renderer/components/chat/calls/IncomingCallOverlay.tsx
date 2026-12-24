import { Phone, PhoneIncoming, PhoneOff, Users, Video } from 'lucide-react';
import type { ChatCall } from '@shared/chatCalls';
import { EmployeeAvatar } from '../EmployeeAvatar';

export function IncomingCallOverlay({
  call,
  allowVideoCalls,
  busy,
  onAcceptVoice,
  onAcceptVideo,
  onDecline,
}: {
  call: ChatCall;
  allowVideoCalls: boolean;
  busy: boolean;
  onAcceptVoice: () => void;
  onAcceptVideo: () => void;
  onDecline: () => void;
}) {
  const callerName = call.initiated_by_name || call.initiated_by;
  const isGroup = call.mode === 'group';
  const isVideo = call.call_type === 'video';
  const joinedCount = call.participants.filter((p) => p.status === 'joined').length;

  return (
    <div
      role="dialog"
      aria-label="Incoming call"
      className="fixed inset-x-3 top-14 z-50 mx-auto max-w-sm rounded-2xl border p-3.5 shadow-2xl backdrop-blur-md"
      style={{
        background: 'var(--dt-surface)',
        borderColor: 'var(--dt-accent)',
      }}
    >
      <div className="flex items-center gap-3">
        <div className="relative shrink-0">
          <span className="absolute -inset-1 animate-ping rounded-full bg-emerald-500/30" aria-hidden="true" />
          {isGroup ? (
            <div
              className="relative flex h-10 w-10 items-center justify-center rounded-full border"
              style={{
                background: 'var(--dt-accent-soft)',
                borderColor: 'var(--dt-accent)',
                color: 'var(--dt-accent-text)',
              }}
            >
              <Users className="h-5 w-5" aria-hidden="true" />
            </div>
          ) : (
            <div className="relative">
              <EmployeeAvatar name={callerName} status="online" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-500">
            <PhoneIncoming className="h-3.5 w-3.5 animate-bounce" aria-hidden="true" />
            <span>
              {isGroup
                ? `Incoming group ${isVideo ? 'video' : 'voice'} call`
                : `Incoming ${isVideo ? 'video' : 'voice'} call`}
            </span>
          </p>
          <p className="truncate text-sm font-bold text-[var(--dt-text)]">
            {isGroup ? call.conversation_name || 'Group Call' : callerName}
          </p>
          <p className="truncate text-[11px] text-[var(--dt-text-muted)]">
            {isGroup ? `${callerName} · ${joinedCount} in call` : call.initiated_by}
          </p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onDecline}
          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
        >
          <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Decline</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onAcceptVoice}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Voice</span>
        </button>

        {allowVideoCalls && (isVideo || isGroup) && (
          <button
            type="button"
            disabled={busy}
            onClick={onAcceptVideo}
            className="dt-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            <Video className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Video</span>
          </button>
        )}
      </div>
    </div>
  );
}
