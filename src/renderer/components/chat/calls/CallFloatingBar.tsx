import { Maximize2, Mic, MicOff, PhoneOff, Users, Video, VideoOff } from 'lucide-react';
import { formatCallDuration, type ChatCall } from '@shared/chatCalls';

export function CallFloatingBar({
  call,
  title,
  elapsedSeconds,
  audioMuted,
  videoEnabled,
  allowVideoCalls,
  onToggleMute,
  onToggleCamera,
  onExpand,
  onLeave,
}: {
  call: ChatCall;
  title: string;
  elapsedSeconds: number;
  audioMuted: boolean;
  videoEnabled: boolean;
  allowVideoCalls: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onExpand: () => void;
  onLeave: () => void;
}) {
  const joinedCount = call.participants.filter((p) => p.status === 'joined').length;

  return (
    <div
      className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
      style={{
        background: 'var(--dt-positive-bg)',
        borderColor: 'var(--dt-positive-border)',
        color: 'var(--dt-text)',
      }}
      role="region"
      aria-label="Active call bar"
    >
      <button
        type="button"
        onClick={onExpand}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        title="Return to call view"
      >
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-[var(--dt-text)]">{title}</p>
          <p className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--dt-positive-text)]">
            <span>{call.status === 'active' ? formatCallDuration(elapsedSeconds) : 'Ringing…'}</span>
            {call.mode === 'group' && (
              <span className="inline-flex items-center gap-0.5">
                <Users className="h-2.5 w-2.5" aria-hidden="true" />
                {joinedCount}
              </span>
            )}
          </p>
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onToggleMute}
          title={audioMuted ? 'Unmute microphone' : 'Mute microphone'}
          aria-label={audioMuted ? 'Unmute microphone' : 'Mute microphone'}
          className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
            audioMuted ? 'border-rose-500/40 bg-rose-500/15 text-rose-500' : 'dt-icon-btn border-transparent'
          }`}
        >
          {audioMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
        </button>

        {allowVideoCalls && (
          <button
            type="button"
            onClick={onToggleCamera}
            title={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
            aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
            className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
              videoEnabled ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500' : 'dt-icon-btn border-transparent'
            }`}
          >
            {videoEnabled ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
          </button>
        )}

        <button
          type="button"
          onClick={onExpand}
          title="Open call view"
          aria-label="Open call view"
          className="dt-icon-btn h-7 w-7"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={onLeave}
          title="Leave call"
          aria-label="Leave call"
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-600 text-white hover:bg-rose-500"
        >
          <PhoneOff className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
