import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getAdaptiveVideoConstraints,
  MAX_MESH_VIDEO_SENDERS,
  type ChatCall,
  type ChatCallIceServer,
  type ChatCallPollResponse,
  type ChatCallSignal,
  type ChatCallStartResponse,
  type ChatCallType,
} from '@shared/chatCalls';
import type { ChatNotificationPreferences } from '@shared/chat';
import { parseChatError } from '@shared/chatErrors';
import type { SupabaseDesktopApi } from '@shared/supabaseDesktop';
import {
  WebRtcMeshTransport,
  type CallMediaTransport,
  type RemotePeerMedia,
} from '../services/callTransport';

function startRingtoneLoop(kind: 'incoming' | 'outgoing'): () => void {
  let stopped = false;
  let timer: number | null = null;
  let activeCtx: AudioContext | null = null;
  let closeTimer: number | null = null;

  const closeCurrentCtx = () => {
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (activeCtx) {
      const ctx = activeCtx;
      activeCtx = null;
      void ctx.close().catch(() => undefined);
    }
  };

  const playBurst = () => {
    if (stopped || typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      closeCurrentCtx();
      const ctx = new AudioCtx();
      activeCtx = ctx;
      const now = ctx.currentTime;

      const tones =
        kind === 'incoming'
          ? [
              { freq: 659.25, start: 0, dur: 0.16 },
              { freq: 880, start: 0.19, dur: 0.22 },
              { freq: 659.25, start: 0.48, dur: 0.16 },
              { freq: 880, start: 0.67, dur: 0.22 },
            ]
          : [{ freq: 440, start: 0, dur: 0.35 }];

      for (const t of tones) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(t.freq, now + t.start);
        gain.gain.setValueAtTime(0.0001, now + t.start);
        gain.gain.exponentialRampToValueAtTime(kind === 'incoming' ? 0.09 : 0.04, now + t.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + t.start);
        osc.stop(now + t.start + t.dur + 0.02);
      }

      closeTimer = window.setTimeout(() => {
        closeTimer = null;
        if (activeCtx === ctx) activeCtx = null;
        void ctx.close().catch(() => undefined);
      }, 1200);
    } catch {
      // Ignore Web Audio hardware errors
    }
  };

  playBurst();
  timer = window.setInterval(playBurst, kind === 'incoming' ? 2800 : 3400);

  return () => {
    stopped = true;
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    closeCurrentCtx();
  };
}

export function useChatCalls(params: {
  bridge: SupabaseDesktopApi;
  userEmail: string | null;
  notificationPrefs: ChatNotificationPreferences;
  bootstrapActiveCallsByConv: Record<string, ChatCall>;
  bootstrapIncomingCalls: ChatCall[];
  onCallEndedRefreshChat?: (conversationId: string) => void;
  onExpandForCall?: () => void;
}) {
  const {
    bridge,
    userEmail,
    notificationPrefs,
    bootstrapActiveCallsByConv,
    bootstrapIncomingCalls,
    onCallEndedRefreshChat,
    onExpandForCall,
  } = params;

  const normalizedMe = userEmail ? userEmail.trim().toLowerCase() : null;

  const [activeCall, setActiveCall] = useState<ChatCall | null>(null);
  const [activeCallsByConv, setActiveCallsByConv] = useState<Record<string, ChatCall>>({});
  const [incomingCalls, setIncomingCalls] = useState<ChatCall[]>([]);
  const [remotePeers, setRemotePeers] = useState<Record<string, RemotePeerMedia>>({});
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [audioMuted, setAudioMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [callNotice, setCallNotice] = useState('');
  const [callError, setCallError] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState('');
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState('');

  const transportRef = useRef<CallMediaTransport | null>(null);
  const activeCallRef = useRef<ChatCall | null>(null);
  activeCallRef.current = activeCall;
  const remotePeersRef = useRef<Record<string, RemotePeerMedia>>({});
  remotePeersRef.current = remotePeers;
  const onCallEndedRefreshChatRef = useRef(onCallEndedRefreshChat);
  onCallEndedRefreshChatRef.current = onCallEndedRefreshChat;
  const pendingSignalsRef = useRef<{ callId: string; signals: ChatCallSignal[] }>({
    callId: '',
    signals: [],
  });
  const audioStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const notifiedCallIdsRef = useRef<Set<string>>(new Set());
  const dismissedIncomingRef = useRef<Set<string>>(new Set());
  const callStartTsRef = useRef<number>(0);

  // Sync bootstrap call discovery into local state
  useEffect(() => {
    setActiveCallsByConv(bootstrapActiveCallsByConv);
    setIncomingCalls(
      bootstrapIncomingCalls.filter(
        (c) => c.id !== activeCallRef.current?.id && !dismissedIncomingRef.current.has(c.id),
      ),
    );
  }, [bootstrapActiveCallsByConv, bootstrapIncomingCalls]);

  const incomingCall = useMemo(() => {
    if (activeCall) return null;
    return incomingCalls[0] ?? null;
  }, [activeCall, incomingCalls]);

  const refreshDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((d) => d.kind === 'audioinput');
      const cams = devices.filter((d) => d.kind === 'videoinput');
      setAudioDevices(mics);
      setVideoDevices(cams);
    } catch {
      // Ignore enumeration errors
    }
  }, []);

  const stopStream = (stream: MediaStream | null) => {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore already-stopped track
      }
    }
  };

  const cleanupMediaAndTransport = useCallback(
    async (refreshConvId?: string) => {
      activeCallRef.current = null;
      pendingSignalsRef.current = { callId: '', signals: [] };
      remotePeersRef.current = {};
      transportRef.current?.destroy();
      transportRef.current = null;

      stopStream(audioStreamRef.current);
      stopStream(cameraStreamRef.current);
      stopStream(screenStreamRef.current);
      audioStreamRef.current = null;
      cameraStreamRef.current = null;
      screenStreamRef.current = null;

      setLocalCameraStream(null);
      setLocalScreenStream(null);
      setRemotePeers({});
      setAudioMuted(false);
      setVideoEnabled(false);
      setScreenSharing(false);
      setMinimized(false);
      setElapsedSeconds(0);
      setActiveCall(null);

      await bridge.chatSetCallState(false, null).catch(() => undefined);
      if (refreshConvId) {
        onCallEndedRefreshChatRef.current?.(refreshConvId);
      }
    },
    [bridge],
  );
  const cleanupMediaAndTransportRef = useRef(cleanupMediaAndTransport);
  cleanupMediaAndTransportRef.current = cleanupMediaAndTransport;

  const pushLocalMediaToTransport = useCallback(async () => {
    const transport = transportRef.current;
    if (!transport) return;
    await transport.setLocalMedia({
      audioTrack: audioStreamRef.current?.getAudioTracks()[0] ?? null,
      audioStream: audioStreamRef.current,
      cameraTrack: cameraStreamRef.current?.getVideoTracks()[0] ?? null,
      cameraStream: cameraStreamRef.current,
      screenTrack: screenStreamRef.current?.getVideoTracks()[0] ?? null,
      screenStream: screenStreamRef.current,
    });
  }, []);

  const acquireLocalMedia = useCallback(
    async (opts: { wantVideo: boolean; peerCount: number; audioDeviceId?: string; videoDeviceId?: string }) => {
      let notice = '';

      // 1. Microphone (graceful listen-only fallback if unavailable/denied)
      const micPerm = await bridge.chatRequestMediaAccess('microphone').catch(() => ({ granted: true, status: 'granted' }));
      let audioStream: MediaStream | null = null;
      if (micPerm.granted) {
        try {
          audioStream = await navigator.mediaDevices.getUserMedia({
            audio: opts.audioDeviceId
              ? { deviceId: { exact: opts.audioDeviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
              : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
          });
        } catch {
          notice = 'Microphone unavailable — joined in listen-only mode.';
        }
      } else {
        notice = 'Microphone permission denied — joined in listen-only mode.';
      }

      // 2. Camera (only when video requested)
      let cameraStream: MediaStream | null = null;
      if (opts.wantVideo) {
        const camPerm = await bridge.chatRequestMediaAccess('camera').catch(() => ({ granted: true, status: 'granted' }));
        if (camPerm.granted) {
          try {
            cameraStream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: getAdaptiveVideoConstraints(opts.peerCount, opts.videoDeviceId),
            });
          } catch {
            notice = notice ? `${notice} Camera unavailable.` : 'Camera unavailable — joined with voice only.';
          }
        } else {
          notice = notice ? `${notice} Camera permission denied.` : 'Camera permission denied — joined with voice only.';
        }
      }

      audioStreamRef.current = audioStream;
      cameraStreamRef.current = cameraStream;
      setLocalCameraStream(cameraStream);
      setAudioMuted(!audioStream);
      setVideoEnabled(Boolean(cameraStream));
      if (notice) setCallNotice(notice);
      void refreshDevices();

      return {
        hasAudio: Boolean(audioStream),
        hasVideo: Boolean(cameraStream),
      };
    },
    [bridge, refreshDevices],
  );

  const initTransportForCall = useCallback(
    async (call: ChatCall, iceServers: ChatCallIceServer[]) => {
      if (!normalizedMe || activeCallRef.current?.id !== call.id) return;
      transportRef.current?.destroy();
      const callId = call.id;
      const transport = new WebRtcMeshTransport({
        myEmail: normalizedMe,
        iceServers,
        sendSignal: async (toEmail, signalType, payload) => {
          await bridge.chat('call_signal_send', {
            callId,
            toEmail,
            signalType,
            payload,
          });
        },
        onPeersChanged: (peers) => {
          remotePeersRef.current = peers;
          setRemotePeers(peers);
        },
      });
      transportRef.current = transport;
      await pushLocalMediaToTransport();
      if (activeCallRef.current?.id !== callId || transportRef.current !== transport) {
        transport.destroy();
        return;
      }

      const latestCall = activeCallRef.current?.id === callId ? activeCallRef.current : call;
      const joinedEmails = latestCall.participants
        .filter((p) => p.status === 'joined')
        .map((p) => p.employee_email);
      transport.syncPeers(joinedEmails);

      // Flush any WebRTC signals polled before media acquisition & transport init finished
      if (pendingSignalsRef.current.callId === callId && pendingSignalsRef.current.signals.length > 0) {
        const queued = pendingSignalsRef.current.signals.splice(0, pendingSignalsRef.current.signals.length);
        for (const sig of queued) {
          if (activeCallRef.current?.id !== callId || transportRef.current !== transport) break;
          await transport.handleSignal(sig);
        }
      }
    },
    [bridge, normalizedMe, pushLocalMediaToTransport],
  );

  const enterCall = useCallback(
    async (
      res: ChatCallStartResponse,
      wantVideo: boolean,
    ) => {
      const { call, iceServers, videoCapReached } = res;
      callStartTsRef.current = Date.now();
      pendingSignalsRef.current = { callId: call.id, signals: [] };
      setCallError('');
      setCallNotice('');
      setMinimized(false);

      // Enable Electron media permission strictly for this active call
      await bridge.chatSetCallState(true, call.id);
      activeCallRef.current = call;
      setActiveCall(call);

      const peerCount = Math.max(2, call.participants.filter((p) => p.status === 'joined').length);
      const allowVideo = wantVideo && !videoCapReached;
      const acquired = await acquireLocalMedia({
        wantVideo: allowVideo,
        peerCount,
        audioDeviceId: selectedAudioDeviceId || undefined,
        videoDeviceId: selectedVideoDeviceId || undefined,
      });

      // If the user hung up or the call ended while waiting on media devices/permissions, release tracks cleanly
      if (activeCallRef.current?.id !== call.id) {
        stopStream(audioStreamRef.current);
        stopStream(cameraStreamRef.current);
        audioStreamRef.current = null;
        cameraStreamRef.current = null;
        setLocalCameraStream(null);
        return;
      }

      if (videoCapReached) {
        setCallNotice(
          `Joined with voice — up to ${MAX_MESH_VIDEO_SENDERS} cameras can be active at once in a group call.`,
        );
      }

      // Sync actual acquired media state back to server if mic or cam was unavailable
      if (!acquired.hasAudio || (allowVideo && !acquired.hasVideo)) {
        void bridge
          .chat('call_media_state', {
            callId: call.id,
            audioMuted: !acquired.hasAudio,
            videoEnabled: acquired.hasVideo,
          })
          .catch(() => undefined);
      }

      await initTransportForCall(call, iceServers);
      if (activeCallRef.current?.id !== call.id) return;
      if (acquired.hasVideo || call.call_type === 'video' || call.mode === 'group') {
        onExpandForCall?.();
      }
    },
    [
      acquireLocalMedia,
      bridge,
      initTransportForCall,
      onExpandForCall,
      selectedAudioDeviceId,
      selectedVideoDeviceId,
    ],
  );

  const startCall = useCallback(
    async (conversationId: string, callType: ChatCallType) => {
      if (!normalizedMe || busy || activeCallRef.current) return;
      setBusy(true);
      setCallError('');
      setCallNotice('');
      try {
        const res = await bridge.chat<ChatCallStartResponse>('call_start', {
          conversationId,
          callType,
        });
        await enterCall(res, callType === 'video');
      } catch (err) {
        setCallError(parseChatError(err, 'Unable to start call').message);
        await bridge.chatSetCallState(false, null).catch(() => undefined);
      } finally {
        setBusy(false);
      }
    },
    [bridge, busy, enterCall, normalizedMe],
  );

  const joinCall = useCallback(
    async (callId: string, withVideo: boolean) => {
      if (!normalizedMe || busy || activeCallRef.current) return;
      setBusy(true);
      setCallError('');
      setCallNotice('');
      try {
        dismissedIncomingRef.current.delete(callId);
        const res = await bridge.chat<ChatCallStartResponse>('call_join', {
          callId,
          videoEnabled: withVideo,
          audioMuted: false,
        });
        await enterCall(res, withVideo);
      } catch (err) {
        setCallError(parseChatError(err, 'Unable to join call').message);
        await bridge.chatSetCallState(false, null).catch(() => undefined);
      } finally {
        setBusy(false);
      }
    },
    [bridge, busy, enterCall, normalizedMe],
  );

  const declineIncomingCall = useCallback(
    async (callId: string) => {
      dismissedIncomingRef.current.add(callId);
      setIncomingCalls((prev) => prev.filter((c) => c.id !== callId));
      try {
        await bridge.chat('call_decline', { callId });
      } catch {
        // Call may already have timed out or ended
      }
    },
    [bridge],
  );

  const leaveCall = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;
    const convId = current.conversation_id;
    await cleanupMediaAndTransport(undefined);
    try {
      await bridge.chat('call_leave', { callId: current.id });
    } catch {
      // Ignore if call already closed
    }
    onCallEndedRefreshChat?.(convId);
  }, [bridge, cleanupMediaAndTransport, onCallEndedRefreshChat]);

  const endCallForAll = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;
    const convId = current.conversation_id;
    await cleanupMediaAndTransport(undefined);
    try {
      await bridge.chat('call_end', { callId: current.id });
    } catch {
      // Fall back to leave
      await bridge.chat('call_leave', { callId: current.id }).catch(() => undefined);
    }
    onCallEndedRefreshChat?.(convId);
  }, [bridge, cleanupMediaAndTransport, onCallEndedRefreshChat]);

  const toggleMute = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;
    const nextMuted = !audioMuted;

    if (!nextMuted && !audioStreamRef.current) {
      // Try acquiring microphone now if user joined listen-only
      const perm = await bridge.chatRequestMediaAccess('microphone').catch(() => ({ granted: true, status: 'granted' }));
      if (!perm.granted || activeCallRef.current?.id !== current.id) {
        if (!perm.granted) setCallNotice('Microphone permission is required to unmute.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: selectedAudioDeviceId
            ? { deviceId: { exact: selectedAudioDeviceId }, echoCancellation: true, noiseSuppression: true }
            : { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
        if (activeCallRef.current?.id !== current.id) {
          stopStream(stream);
          return;
        }
        audioStreamRef.current = stream;
        await pushLocalMediaToTransport();
      } catch {
        setCallNotice('No microphone detected.');
        return;
      }
    }

    if (audioStreamRef.current) {
      for (const track of audioStreamRef.current.getAudioTracks()) {
        track.enabled = !nextMuted;
      }
    }
    setAudioMuted(nextMuted);
    void bridge
      .chat('call_media_state', { callId: current.id, audioMuted: nextMuted })
      .catch(() => undefined);
  }, [audioMuted, bridge, pushLocalMediaToTransport, selectedAudioDeviceId]);

  const toggleCamera = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;
    const nextVideo = !videoEnabled;

    if (!nextVideo) {
      stopStream(cameraStreamRef.current);
      cameraStreamRef.current = null;
      setLocalCameraStream(null);
      setVideoEnabled(false);
      await pushLocalMediaToTransport();
      void bridge
        .chat('call_media_state', { callId: current.id, videoEnabled: false })
        .catch(() => undefined);
      return;
    }

    try {
      // Verify server policy & mesh camera slot before turning camera on
      const check = await bridge.chat<{ call: ChatCall; videoCapReached?: boolean }>('call_media_state', {
        callId: current.id,
        videoEnabled: true,
      });
      if (check.videoCapReached) {
        setCallNotice(
          `Up to ${MAX_MESH_VIDEO_SENDERS} simultaneous cameras are allowed in a group call.`,
        );
        return;
      }

      const camPerm = await bridge.chatRequestMediaAccess('camera').catch(() => ({ granted: true, status: 'granted' }));
      if (!camPerm.granted) {
        setCallNotice('Camera permission denied.');
        void bridge.chat('call_media_state', { callId: current.id, videoEnabled: false }).catch(() => undefined);
        return;
      }

      const peerCount = Math.max(2, current.participants.filter((p) => p.status === 'joined').length);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: getAdaptiveVideoConstraints(peerCount, selectedVideoDeviceId || undefined),
      });
      if (activeCallRef.current?.id !== current.id) {
        stopStream(stream);
        return;
      }
      cameraStreamRef.current = stream;
      setLocalCameraStream(stream);
      setVideoEnabled(true);
      await pushLocalMediaToTransport();
      void refreshDevices();
    } catch (err) {
      setCallNotice(parseChatError(err, 'Unable to start camera').message);
      void bridge.chat('call_media_state', { callId: current.id, videoEnabled: false }).catch(() => undefined);
    }
  }, [bridge, pushLocalMediaToTransport, refreshDevices, selectedVideoDeviceId, videoEnabled]);

  const stopScreenShare = useCallback(async () => {
    const current = activeCallRef.current;
    stopStream(screenStreamRef.current);
    screenStreamRef.current = null;
    setLocalScreenStream(null);
    setScreenSharing(false);
    await pushLocalMediaToTransport();
    if (current) {
      void bridge
        .chat('call_media_state', { callId: current.id, screenSharing: false })
        .catch(() => undefined);
    }
  }, [bridge, pushLocalMediaToTransport]);

  const toggleScreenShare = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current) return;
    if (screenSharing) {
      await stopScreenShare();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 15, max: 20 },
        },
        audio: false,
      });
      if (activeCallRef.current?.id !== current.id) {
        stopStream(stream);
        return;
      }
      const track = stream.getVideoTracks()[0];
      if (!track) {
        stopStream(stream);
        return;
      }
      track.addEventListener(
        'ended',
        () => {
          void stopScreenShare();
        },
        { once: true },
      );

      screenStreamRef.current = stream;
      setLocalScreenStream(stream);
      setScreenSharing(true);
      await pushLocalMediaToTransport();
      void bridge
        .chat('call_media_state', { callId: current.id, screenSharing: true })
        .catch(() => undefined);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setCallNotice('Screen sharing was cancelled.');
      } else {
        setCallNotice('Could not start screen sharing.');
      }
    }
  }, [bridge, pushLocalMediaToTransport, screenSharing, stopScreenShare]);

  const switchAudioDevice = useCallback(
    async (deviceId: string) => {
      setSelectedAudioDeviceId(deviceId);
      if (!activeCallRef.current || !deviceId) return;
      try {
        const nextStream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true },
          video: false,
        });
        for (const t of nextStream.getAudioTracks()) t.enabled = !audioMuted;
        stopStream(audioStreamRef.current);
        audioStreamRef.current = nextStream;
        await pushLocalMediaToTransport();
      } catch {
        setCallNotice('Could not switch microphone.');
      }
    },
    [audioMuted, pushLocalMediaToTransport],
  );

  const switchVideoDevice = useCallback(
    async (deviceId: string) => {
      setSelectedVideoDeviceId(deviceId);
      const current = activeCallRef.current;
      if (!current || !videoEnabled || !deviceId) return;
      try {
        const peerCount = Math.max(2, current.participants.filter((p) => p.status === 'joined').length);
        const nextStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: getAdaptiveVideoConstraints(peerCount, deviceId),
        });
        stopStream(cameraStreamRef.current);
        cameraStreamRef.current = nextStream;
        setLocalCameraStream(nextStream);
        await pushLocalMediaToTransport();
      } catch {
        setCallNotice('Could not switch camera.');
      }
    },
    [pushLocalMediaToTransport, videoEnabled],
  );

  // Active call signaling & heartbeat polling loop
  useEffect(() => {
    if (!activeCall?.id || !normalizedMe) return;
    const callId = activeCall.id;
    let disposed = false;
    let inFlight = false;
    let timer: number | null = null;

    const pollOnce = async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      try {
        const res = await bridge.chat<ChatCallPollResponse>('call_poll', { callId });
        if (disposed || activeCallRef.current?.id !== callId) return;

        if (!res.call || (res.call.status !== 'ringing' && res.call.status !== 'active')) {
          const endedStatus = res.call?.status ?? 'ended';
          const reasonMsg =
            endedStatus === 'declined'
              ? 'Call was declined.'
              : endedStatus === 'missed'
                ? 'No answer.'
                : 'Call ended.';
          setCallNotice(reasonMsg);
          await cleanupMediaAndTransportRef.current(activeCallRef.current?.conversation_id);
          return;
        }

        activeCallRef.current = res.call;
        setActiveCall(res.call);
        const joinedEmails = res.call.participants
          .filter((p) => p.status === 'joined')
          .map((p) => p.employee_email);
        transportRef.current?.syncPeers(joinedEmails);

        if (Array.isArray(res.signals) && res.signals.length > 0) {
          if (transportRef.current) {
            for (const sig of res.signals) {
              if (disposed || activeCallRef.current?.id !== callId || !transportRef.current) break;
              await transportRef.current.handleSignal(sig);
            }
          } else {
            if (pendingSignalsRef.current.callId !== callId) {
              pendingSignalsRef.current = { callId, signals: [] };
            }
            pendingSignalsRef.current.signals.push(...res.signals);
          }
        }
      } catch {
        // Transient network hiccup; next poll retries
      } finally {
        inFlight = false;
        if (!disposed && activeCallRef.current?.id === callId) {
          const peers = Object.values(remotePeersRef.current);
          const hasUnconnectedPeer = peers.some((p) => p.connectionState !== 'connected');
          const fastPhase =
            activeCallRef.current?.status === 'ringing' ||
            hasUnconnectedPeer ||
            Date.now() - callStartTsRef.current < 25_000;
          timer = window.setTimeout(() => void pollOnce(), fastPhase ? 1000 : 2500);
        }
      }
    };

    timer = window.setTimeout(() => void pollOnce(), 300);
    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [activeCall?.id, bridge, normalizedMe]);

  // Call duration timer
  useEffect(() => {
    if (!activeCall || activeCall.status !== 'active') {
      setElapsedSeconds(0);
      return;
    }
    const baseMs = activeCall.connected_at ? Date.parse(activeCall.connected_at) : Date.now();
    const update = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [activeCall?.id, activeCall?.status, activeCall?.connected_at]);

  // Incoming & outgoing ringtone + native desktop notification
  const incomingCallId = incomingCall?.id ?? null;
  const incomingCallMode = incomingCall?.mode ?? null;
  const incomingCallType = incomingCall?.call_type ?? null;
  const incomingCaller = incomingCall ? incomingCall.initiated_by_name || incomingCall.initiated_by : null;
  const incomingConvId = incomingCall?.conversation_id ?? null;
  const incomingConvName = incomingCall?.conversation_name ?? null;
  const activeCallId = activeCall?.id ?? null;
  const activeCallStatus = activeCall?.status ?? null;
  const activeCallMode = activeCall?.mode ?? null;
  const activeCallInitiator = activeCall?.initiated_by ?? null;

  useEffect(() => {
    if (incomingCallId && incomingConvId) {
      const canChime = !notificationPrefs.dnd_enabled && notificationPrefs.sound_enabled;
      const stopTone = canChime ? startRingtoneLoop('incoming') : undefined;

      if (!notifiedCallIdsRef.current.has(incomingCallId)) {
        notifiedCallIdsRef.current.add(incomingCallId);
        const label =
          incomingCallMode === 'group'
            ? `Incoming group ${incomingCallType} call`
            : `Incoming ${incomingCallType} call`;
        void bridge
          .chatNotify({
            title: label,
            body: `${incomingCaller ?? ''}${incomingConvName ? ` in ${incomingConvName}` : ''}`,
            conversationId: incomingConvId,
            silent: !canChime,
            showPreviews: notificationPrefs.show_previews,
            flashTaskbar: true,
          })
          .catch(() => undefined);
      }

      return () => {
        stopTone?.();
      };
    }

    // Subtle ringback tone while waiting for direct callee to pick up
    if (
      activeCallId &&
      activeCallStatus === 'ringing' &&
      activeCallMode === 'direct' &&
      normalizedMe &&
      activeCallInitiator === normalizedMe &&
      notificationPrefs.sound_enabled
    ) {
      return startRingtoneLoop('outgoing');
    }

    return undefined;
  }, [
    activeCallId,
    activeCallInitiator,
    activeCallMode,
    activeCallStatus,
    bridge,
    incomingCallId,
    incomingCallMode,
    incomingCallType,
    incomingCaller,
    incomingConvId,
    incomingConvName,
    normalizedMe,
    notificationPrefs.dnd_enabled,
    notificationPrefs.show_previews,
    notificationPrefs.sound_enabled,
  ]);

  // Auto-dismiss transient call notices after 6s
  useEffect(() => {
    if (!callNotice) return;
    const t = window.setTimeout(() => setCallNotice(''), 6000);
    return () => window.clearTimeout(t);
  }, [callNotice]);

  // Cleanup on logout / unmount / pagehide
  useEffect(() => {
    if (!normalizedMe && activeCallRef.current) {
      void cleanupMediaAndTransport();
    }
  }, [cleanupMediaAndTransport, normalizedMe]);

  useEffect(() => {
    const onUnload = () => {
      const current = activeCallRef.current;
      if (current) {
        void bridge.chat('call_leave', { callId: current.id }).catch(() => undefined);
      }
      transportRef.current?.destroy();
      stopStream(audioStreamRef.current);
      stopStream(cameraStreamRef.current);
      stopStream(screenStreamRef.current);
      void bridge.chatSetCallState(false, null).catch(() => undefined);
    };
    window.addEventListener('pagehide', onUnload);
    return () => {
      window.removeEventListener('pagehide', onUnload);
      onUnload();
    };
  }, [bridge]);

  return {
    activeCall,
    incomingCall,
    activeCallsByConv,
    remotePeers,
    localCameraStream,
    localScreenStream,
    audioMuted,
    videoEnabled,
    screenSharing,
    minimized,
    busy,
    callNotice,
    callError,
    elapsedSeconds,
    audioDevices,
    videoDevices,
    selectedAudioDeviceId,
    selectedVideoDeviceId,
    startCall,
    joinCall,
    declineIncomingCall,
    leaveCall,
    endCallForAll,
    toggleMute,
    toggleCamera,
    toggleScreenShare,
    switchAudioDevice,
    switchVideoDevice,
    setMinimized,
    clearCallError: () => setCallError(''),
    clearCallNotice: () => setCallNotice(''),
  };
}
