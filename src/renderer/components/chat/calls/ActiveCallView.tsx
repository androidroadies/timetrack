import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  SlidersHorizontal,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { formatCallDuration, type ChatCall, type ChatCallParticipant } from '@shared/chatCalls';
import type { RemotePeerMedia } from '../../../services/callTransport';

function VideoSurface({
  stream,
  muted = false,
  mirrored = false,
  fit = 'cover',
  label,
}: {
  stream: MediaStream;
  muted?: boolean;
  mirrored?: boolean;
  fit?: 'cover' | 'contain';
  label: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      aria-label={label}
      className={`h-full w-full ${fit === 'contain' ? 'object-contain' : 'object-cover'} ${
        mirrored ? 'scale-x-[-1]' : ''
      }`}
    />
  );
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase();
}

function ParticipantTile({
  name,
  isSelf,
  audioMuted,
  screenSharing,
  videoStream,
  connectionState,
  compact = false,
}: {
  name: string;
  isSelf?: boolean;
  audioMuted: boolean;
  screenSharing: boolean;
  videoStream: MediaStream | null;
  connectionState?: RTCPeerConnectionState;
  compact?: boolean;
}) {
  const hasLiveVideo = Boolean(videoStream && videoStream.getVideoTracks().some((t) => t.readyState === 'live'));
  const connecting = !isSelf && connectionState && connectionState !== 'connected';

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden rounded-xl border ${
        compact ? 'h-24 w-36 shrink-0' : 'min-h-[140px] w-full'
      }`}
      style={{
        background: 'var(--dt-elevated)',
        borderColor: 'var(--dt-border)',
      }}
    >
      {hasLiveVideo && videoStream ? (
        <VideoSurface
          stream={videoStream}
          muted
          mirrored={Boolean(isSelf)}
          label={`${name} video`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 p-3 text-center">
          <div
            className={`flex items-center justify-center rounded-full font-bold ${
              compact ? 'h-9 w-9 text-xs' : 'h-14 w-14 text-base'
            }`}
            style={{
              background: 'var(--dt-accent-soft)',
              color: 'var(--dt-accent-text)',
            }}
          >
            {initialsOf(name)}
          </div>
          {!compact && connecting && (
            <span className="text-[10px] text-[var(--dt-text-muted)]">
              {connectionState === 'failed' ? 'Reconnecting…' : 'Connecting…'}
            </span>
          )}
        </div>
      )}

      {/* Bottom Name & Status Pill */}
      <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
        <span className="truncate rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
          {name}
          {isSelf ? ' (You)' : ''}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {screenSharing && (
            <span className="rounded-md bg-emerald-600/90 px-1.5 py-0.5 text-[9px] font-semibold text-white">
              Sharing
            </span>
          )}
          {audioMuted && (
            <span
              className="flex h-5 w-5 items-center justify-center rounded-md bg-rose-600/90 text-white"
              title="Muted"
            >
              <MicOff className="h-3 w-3" aria-hidden="true" />
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function ActiveCallView({
  call,
  title,
  currentUserEmail,
  currentUserName,
  elapsedSeconds,
  remotePeers,
  localCameraStream,
  localScreenStream,
  audioMuted,
  videoEnabled,
  screenSharing,
  allowVideoCalls,
  canEndForAll,
  callNotice,
  callError,
  audioDevices,
  videoDevices,
  selectedAudioDeviceId,
  selectedVideoDeviceId,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
  onSwitchAudioDevice,
  onSwitchVideoDevice,
  onMinimize,
  onLeave,
  onEndForAll,
  onDismissNotice,
}: {
  call: ChatCall;
  title: string;
  currentUserEmail: string;
  currentUserName: string;
  elapsedSeconds: number;
  remotePeers: Record<string, RemotePeerMedia>;
  localCameraStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  audioMuted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  allowVideoCalls: boolean;
  canEndForAll: boolean;
  callNotice: string;
  callError: string;
  audioDevices: MediaDeviceInfo[];
  videoDevices: MediaDeviceInfo[];
  selectedAudioDeviceId: string;
  selectedVideoDeviceId: string;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  onSwitchAudioDevice: (id: string) => void;
  onSwitchVideoDevice: (id: string) => void;
  onMinimize: () => void;
  onLeave: () => void;
  onEndForAll: () => void;
  onDismissNotice: () => void;
}) {
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const spotlightRef = useRef<HTMLDivElement | null>(null);

  const meLower = currentUserEmail.trim().toLowerCase();
  const joinedParticipants = useMemo(
    () => call.participants.filter((p) => p.status === 'joined'),
    [call.participants],
  );
  const remoteJoined = useMemo(
    () => joinedParticipants.filter((p) => p.employee_email !== meLower),
    [joinedParticipants, meLower],
  );
  const ringingParticipants = useMemo(
    () => call.participants.filter((p) => p.status === 'ringing'),
    [call.participants],
  );

  // Determine active screen share spotlight (remote screen share takes priority, else local screen share)
  const activeScreenShare = useMemo<{ presenterName: string; stream: MediaStream; isSelf: boolean } | null>(() => {
    for (const part of remoteJoined) {
      const media = remotePeers[part.employee_email];
      if (media?.screenStream && media.screenStream.getVideoTracks().some((t) => t.readyState === 'live')) {
        return {
          presenterName: part.name || part.employee_email,
          stream: media.screenStream,
          isSelf: false,
        };
      }
      // Fallback if peer flagged screen_sharing and only sent 1 video stream
      if (
        part.screen_sharing &&
        !part.video_enabled &&
        media?.cameraStream &&
        media.cameraStream.getVideoTracks().some((t) => t.readyState === 'live')
      ) {
        return {
          presenterName: part.name || part.employee_email,
          stream: media.cameraStream,
          isSelf: false,
        };
      }
    }
    if (localScreenStream && localScreenStream.getVideoTracks().some((t) => t.readyState === 'live')) {
      return {
        presenterName: `${currentUserName} (Your Screen)`,
        stream: localScreenStream,
        isSelf: true,
      };
    }
    return null;
  }, [remoteJoined, remotePeers, localScreenStream, currentUserName]);

  const totalTiles = joinedParticipants.length;
  const gridColsClass =
    totalTiles <= 1
      ? 'grid-cols-1'
      : totalTiles <= 4
        ? 'grid-cols-2'
        : totalTiles <= 9
          ? 'grid-cols-3'
          : 'grid-cols-4';

  function getRemoteCameraForTile(part: ChatCallParticipant): MediaStream | null {
    const media = remotePeers[part.employee_email];
    if (!media) return null;
    // Avoid showing the same stream twice if it is already featured in the screen-share spotlight
    if (
      activeScreenShare &&
      !activeScreenShare.isSelf &&
      media.cameraStream &&
      activeScreenShare.stream.id === media.cameraStream.id
    ) {
      return null;
    }
    return media.cameraStream;
  }

  return (
    <div
      role="dialog"
      aria-label={`Active call: ${title}`}
      className="fixed inset-0 z-40 flex flex-col"
      style={{ background: 'var(--dt-bg)', color: 'var(--dt-text)' }}
    >
      {/* Top Bar */}
      <header
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2.5"
        style={{ background: 'var(--dt-surface)', borderColor: 'var(--dt-border)' }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              call.status === 'active' ? 'bg-emerald-500' : 'animate-pulse bg-amber-500'
            }`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h2 className="truncate text-xs font-bold text-[var(--dt-text)]">{title}</h2>
            <p className="text-[11px] text-[var(--dt-text-muted)]">
              {call.status === 'active'
                ? `${formatCallDuration(elapsedSeconds)} · ${joinedParticipants.length} in call`
                : call.mode === 'direct'
                  ? 'Ringing…'
                  : `Waiting for members · ${joinedParticipants.length} joined`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {call.mode === 'group' && (
            <button
              type="button"
              onClick={() => setRosterOpen((v) => !v)}
              title="Call participants"
              aria-label="Call participants"
              data-active={rosterOpen}
              className="dt-icon-btn flex h-7 items-center gap-1 px-2 text-[11px] font-medium"
            >
              <Users className="h-3.5 w-3.5" />
              <span>{joinedParticipants.length}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setDevicesOpen((v) => !v)}
            title="Audio & video devices"
            aria-label="Audio and video devices"
            data-active={devicesOpen}
            className="dt-icon-btn h-7 w-7"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onMinimize}
            title="Minimize call to keep chatting"
            aria-label="Minimize call"
            className="dt-icon-btn h-7 w-7"
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Notice / Error Strip */}
      {(callNotice || callError) && (
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2 text-xs"
          style={
            callError
              ? {
                  background: 'var(--dt-danger-bg)',
                  borderColor: 'var(--dt-danger-border)',
                  color: 'var(--dt-danger-text)',
                }
              : {
                  background: 'var(--dt-warning-bg)',
                  borderColor: 'var(--dt-warning-border)',
                  color: 'var(--dt-warning-text)',
                }
          }
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{callError || callNotice}</span>
          </div>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="Dismiss notice"
            className="dt-icon-btn h-5 w-5 shrink-0"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Device Settings Drawer */}
      {devicesOpen && (
        <div
          className="grid shrink-0 grid-cols-1 gap-2 border-b px-3.5 py-2.5 sm:grid-cols-2"
          style={{ background: 'var(--dt-surface)', borderColor: 'var(--dt-border)' }}
        >
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[var(--dt-text-muted)]">
              Microphone
            </span>
            <select
              className="dt-input w-full px-2 py-1 text-xs"
              value={selectedAudioDeviceId}
              onChange={(e) => onSwitchAudioDevice(e.target.value)}
            >
              <option value="">Default Microphone</option>
              {audioDevices.map((d, idx) => (
                <option key={d.deviceId || idx} value={d.deviceId}>
                  {d.label || `Microphone ${idx + 1}`}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[var(--dt-text-muted)]">
              Camera
            </span>
            <select
              className="dt-input w-full px-2 py-1 text-xs"
              value={selectedVideoDeviceId}
              disabled={!allowVideoCalls}
              onChange={(e) => onSwitchVideoDevice(e.target.value)}
            >
              <option value="">Default Camera</option>
              {videoDevices.map((d, idx) => (
                <option key={d.deviceId || idx} value={d.deviceId}>
                  {d.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* Main Call Stage + Optional Participants Drawer */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
          {activeScreenShare ? (
            <>
              {/* Spotlight Screen Share */}
              <div
                ref={spotlightRef}
                className="relative flex min-h-[220px] flex-1 items-center justify-center overflow-hidden rounded-xl border bg-black"
                style={{ borderColor: 'var(--dt-border)' }}
              >
                <VideoSurface
                  stream={activeScreenShare.stream}
                  muted
                  fit="contain"
                  label={`Shared screen by ${activeScreenShare.presenterName}`}
                />
                <div className="absolute left-2.5 top-2.5 rounded-md bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
                  {activeScreenShare.presenterName}
                </div>
                <button
                  type="button"
                  onClick={() => void spotlightRef.current?.requestFullscreen?.().catch(() => undefined)}
                  title="Fullscreen shared screen"
                  aria-label="Fullscreen shared screen"
                  className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-lg bg-black/70 text-white hover:bg-black/90"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Compact Participant Filmstrip */}
              <div className="flex shrink-0 gap-2 overflow-x-auto pb-1">
                <ParticipantTile
                  name={currentUserName}
                  isSelf
                  audioMuted={audioMuted}
                  screenSharing={screenSharing}
                  videoStream={localCameraStream}
                  compact
                />
                {remoteJoined.map((part) => (
                  <ParticipantTile
                    key={part.employee_email}
                    name={part.name || part.employee_email}
                    audioMuted={part.audio_muted}
                    screenSharing={part.screen_sharing}
                    videoStream={getRemoteCameraForTile(part)}
                    connectionState={remotePeers[part.employee_email]?.connectionState}
                    compact
                  />
                ))}
              </div>
            </>
          ) : remoteJoined.length === 1 && call.mode === 'direct' ? (
            /* 1-on-1 Dedicated PiP Layout */
            <div className="relative flex min-h-0 flex-1">
              <ParticipantTile
                name={remoteJoined[0]!.name || remoteJoined[0]!.employee_email}
                audioMuted={remoteJoined[0]!.audio_muted}
                screenSharing={remoteJoined[0]!.screen_sharing}
                videoStream={getRemoteCameraForTile(remoteJoined[0]!)}
                connectionState={remotePeers[remoteJoined[0]!.employee_email]?.connectionState}
              />
              <div className="absolute bottom-3 right-3 z-10 w-32 shadow-xl sm:w-40">
                <ParticipantTile
                  name={currentUserName}
                  isSelf
                  audioMuted={audioMuted}
                  screenSharing={screenSharing}
                  videoStream={localCameraStream}
                  compact
                />
              </div>
            </div>
          ) : (
            /* Group Grid or Ringing Wait Screen */
            <div className={`grid flex-1 auto-rows-fr gap-2.5 ${gridColsClass}`}>
              <ParticipantTile
                name={currentUserName}
                isSelf
                audioMuted={audioMuted}
                screenSharing={screenSharing}
                videoStream={localCameraStream}
              />
              {remoteJoined.map((part) => (
                <ParticipantTile
                  key={part.employee_email}
                  name={part.name || part.employee_email}
                  audioMuted={part.audio_muted}
                  screenSharing={part.screen_sharing}
                  videoStream={getRemoteCameraForTile(part)}
                  connectionState={remotePeers[part.employee_email]?.connectionState}
                />
              ))}
              {remoteJoined.length === 0 && ringingParticipants.length > 0 && (
                <div
                  className="flex min-h-[140px] flex-col items-center justify-center gap-2 rounded-xl border p-4 text-center"
                  style={{ background: 'var(--dt-elevated)', borderColor: 'var(--dt-border)' }}
                >
                  <span className="h-3 w-3 animate-ping rounded-full bg-amber-500" aria-hidden="true" />
                  <p className="text-xs font-semibold text-[var(--dt-text)]">
                    Ringing {ringingParticipants.map((p) => p.name || p.employee_email).slice(0, 3).join(', ')}
                    {ringingParticipants.length > 3 ? ` +${ringingParticipants.length - 3}` : ''}…
                  </p>
                  <p className="text-[11px] text-[var(--dt-text-muted)]">
                    Waiting for them to answer
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Optional Group Roster Panel */}
        {rosterOpen && (
          <aside
            className="w-56 shrink-0 overflow-y-auto border-l p-3"
            style={{ background: 'var(--dt-surface)', borderColor: 'var(--dt-border)' }}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--dt-text)]">Participants</span>
              <button
                type="button"
                onClick={() => setRosterOpen(false)}
                aria-label="Close participants"
                className="dt-icon-btn h-6 w-6"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-1.5">
              {joinedParticipants.map((p) => (
                <div
                  key={p.employee_email}
                  className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs"
                  style={{ background: 'var(--dt-elevated)' }}
                >
                  <span className="truncate font-medium text-[var(--dt-text)]">
                    {p.name || p.employee_email}
                    {p.employee_email === meLower ? ' (You)' : ''}
                  </span>
                  <div className="flex shrink-0 items-center gap-1 text-[var(--dt-text-muted)]">
                    {p.audio_muted && <MicOff className="h-3 w-3 text-rose-500" />}
                    {p.video_enabled && <Video className="h-3 w-3 text-emerald-500" />}
                    {p.screen_sharing && <MonitorUp className="h-3 w-3 text-[var(--dt-accent-text)]" />}
                  </div>
                </div>
              ))}
              {ringingParticipants.length > 0 && (
                <>
                  <p className="pt-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--dt-text-muted)]">
                    Ringing
                  </p>
                  {ringingParticipants.map((p) => (
                    <div
                      key={p.employee_email}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs text-[var(--dt-text-muted)]"
                    >
                      <span className="truncate">{p.name || p.employee_email}</span>
                      <span className="text-[10px]">Calling…</span>
                    </div>
                  ))}
                </>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Controls Dock */}
      <footer
        className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t px-3 py-3"
        style={{ background: 'var(--dt-surface)', borderColor: 'var(--dt-border)' }}
      >
        <button
          type="button"
          onClick={onToggleMute}
          title={audioMuted ? 'Unmute microphone' : 'Mute microphone'}
          aria-label={audioMuted ? 'Unmute microphone' : 'Mute microphone'}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
            audioMuted
              ? 'border-rose-500/40 bg-rose-500/15 text-rose-500'
              : 'dt-btn-secondary'
          }`}
        >
          {audioMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          <span className="hidden sm:inline">{audioMuted ? 'Unmute' : 'Mute'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleCamera}
          disabled={!allowVideoCalls}
          title={
            !allowVideoCalls
              ? 'Video calls are disabled by your organisation'
              : videoEnabled
                ? 'Turn camera off'
                : 'Turn camera on'
          }
          aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-40 ${
            videoEnabled
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
              : 'dt-btn-secondary'
          }`}
        >
          {videoEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
          <span className="hidden sm:inline">{videoEnabled ? 'Camera On' : 'Camera'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleScreenShare}
          title={screenSharing ? 'Stop sharing screen' : 'Share your screen'}
          aria-label={screenSharing ? 'Stop sharing screen' : 'Share your screen'}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
            screenSharing
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
              : 'dt-btn-secondary'
          }`}
        >
          {screenSharing ? <MonitorOff className="h-4 w-4" /> : <MonitorUp className="h-4 w-4" />}
          <span className="hidden sm:inline">{screenSharing ? 'Stop Share' : 'Share Screen'}</span>
        </button>

        <button
          type="button"
          onClick={onLeave}
          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
        >
          <PhoneOff className="h-4 w-4" />
          <span>{call.mode === 'group' ? 'Leave' : 'End Call'}</span>
        </button>

        {call.mode === 'group' && canEndForAll && (
          <button
            type="button"
            onClick={onEndForAll}
            title="End this group call for all participants"
            className="rounded-xl border border-rose-500/40 px-3 py-2 text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
          >
            End for all
          </button>
        )}
      </footer>
    </div>
  );
}
