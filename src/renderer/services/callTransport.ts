import {
  isPolitePeer,
  type ChatCallIceServer,
  type ChatCallSignal,
  type ChatCallSignalType,
} from '@shared/chatCalls';

export interface RemotePeerMedia {
  email: string;
  audioStream: MediaStream | null;
  cameraStream: MediaStream | null;
  screenStream: MediaStream | null;
  connectionState: RTCPeerConnectionState;
}

export interface LocalCallMedia {
  audioTrack: MediaStreamTrack | null;
  cameraTrack: MediaStreamTrack | null;
  screenTrack: MediaStreamTrack | null;
  audioStream: MediaStream | null;
  cameraStream: MediaStream | null;
  screenStream: MediaStream | null;
}

export interface CallMediaTransport {
  setLocalMedia(media: LocalCallMedia): Promise<void>;
  syncPeers(joinedEmails: string[]): void;
  handleSignal(signal: ChatCallSignal): Promise<void>;
  getRemotePeers(): Record<string, RemotePeerMedia>;
  destroy(): void;
}

interface PeerSlot {
  email: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  iceRestartCount: number;
  signalingChain: Promise<void>;
  outboundSignalChain: Promise<void>;
  pendingIce: RTCIceCandidateInit[];
  outboundIceBuffer: RTCIceCandidateInit[];
  outboundIceTimer: ReturnType<typeof setTimeout> | null;
  audioSender: RTCRtpSender | null;
  cameraSender: RTCRtpSender | null;
  screenSender: RTCRtpSender | null;
  remoteScreenStreamId: string | null;
  remoteAudioStream: MediaStream;
  remoteCameraStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  remoteVideoStreams: Map<string, MediaStream>;
}

/**
 * Built-in WebRTC Mesh transport implementing Perfect Negotiation,
 * batched trickle ICE, listen-only fallback, and simultaneous camera + screen share.
 * Structured behind CallMediaTransport so an SFU adapter (e.g., LiveKit) can be
 * swapped in later without changing call signaling or UI components.
 */
export class WebRtcMeshTransport implements CallMediaTransport {
  private readonly myEmail: string;
  private readonly iceServers: ChatCallIceServer[];
  private readonly sendSignal: (
    toEmail: string,
    signalType: ChatCallSignalType,
    payload: Record<string, unknown>,
  ) => Promise<void>;
  private readonly onPeersChanged: (peers: Record<string, RemotePeerMedia>) => void;

  private readonly peers = new Map<string, PeerSlot>();
  private localMedia: LocalCallMedia = {
    audioTrack: null,
    cameraTrack: null,
    screenTrack: null,
    audioStream: null,
    cameraStream: null,
    screenStream: null,
  };
  private disposed = false;

  constructor(opts: {
    myEmail: string;
    iceServers: ChatCallIceServer[];
    sendSignal: (
      toEmail: string,
      signalType: ChatCallSignalType,
      payload: Record<string, unknown>,
    ) => Promise<void>;
    onPeersChanged: (peers: Record<string, RemotePeerMedia>) => void;
  }) {
    this.myEmail = opts.myEmail.trim().toLowerCase();
    this.iceServers = opts.iceServers.length > 0
      ? opts.iceServers
      : [{ urls: 'stun:stun.cloudflare.com:3478' }];
    this.sendSignal = opts.sendSignal;
    this.onPeersChanged = opts.onPeersChanged;
  }

  getRemotePeers(): Record<string, RemotePeerMedia> {
    const snapshot: Record<string, RemotePeerMedia> = {};
    for (const [email, slot] of this.peers.entries()) {
      snapshot[email] = {
        email,
        audioStream: slot.remoteAudioStream.getAudioTracks().length > 0 ? slot.remoteAudioStream : null,
        cameraStream: slot.remoteCameraStream,
        screenStream: slot.remoteScreenStream,
        connectionState: slot.pc.connectionState,
      };
    }
    return snapshot;
  }

  private emitPeersChanged(): void {
    if (this.disposed) return;
    this.onPeersChanged(this.getRemotePeers());
  }

  async setLocalMedia(media: LocalCallMedia): Promise<void> {
    this.localMedia = media;
    if (this.disposed) return;
    const tasks: Array<Promise<void>> = [];
    for (const slot of this.peers.values()) {
      tasks.push(this.applyLocalMediaToSlot(slot));
    }
    await Promise.all(tasks);
  }

  syncPeers(joinedEmails: string[]): void {
    if (this.disposed) return;
    const desired = new Set(
      joinedEmails
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e && e !== this.myEmail),
    );

    let changed = false;
    for (const [email, slot] of this.peers.entries()) {
      if (!desired.has(email)) {
        this.closeSlot(slot);
        this.peers.delete(email);
        changed = true;
      }
    }

    for (const email of desired) {
      if (!this.peers.has(email)) {
        this.createSlot(email);
        changed = true;
      }
    }

    if (changed) {
      this.emitPeersChanged();
    }
  }

  private createSlot(remoteEmail: string): PeerSlot {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const slot: PeerSlot = {
      email: remoteEmail,
      pc,
      polite: isPolitePeer(this.myEmail, remoteEmail),
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      iceRestartCount: 0,
      signalingChain: Promise.resolve(),
      outboundSignalChain: Promise.resolve(),
      pendingIce: [],
      outboundIceBuffer: [],
      outboundIceTimer: null,
      audioSender: null,
      cameraSender: null,
      screenSender: null,
      remoteScreenStreamId: null,
      remoteAudioStream: new MediaStream(),
      remoteCameraStream: null,
      remoteScreenStream: null,
      remoteVideoStreams: new Map(),
    };

    pc.onicecandidate = (event) => {
      if (this.disposed) return;
      if (!event.candidate) {
        this.flushOutboundIce(slot);
        return;
      }
      slot.outboundIceBuffer.push(event.candidate.toJSON());
      if (slot.outboundIceTimer === null) {
        slot.outboundIceTimer = globalThis.setTimeout(() => {
          slot.outboundIceTimer = null;
          this.flushOutboundIce(slot);
        }, 120);
      }
    };

    pc.onnegotiationneeded = () => {
      void this.negotiateOffer(slot);
    };

    pc.ontrack = (event) => {
      if (this.disposed) return;
      const track = event.track;
      const stream = event.streams[0] ?? new MediaStream([track]);

      if (track.kind === 'audio') {
        if (!slot.remoteAudioStream.getTrackById(track.id)) {
          slot.remoteAudioStream.addTrack(track);
        }
        track.onended = () => {
          slot.remoteAudioStream.removeTrack(track);
          this.emitPeersChanged();
        };
        this.emitPeersChanged();
        return;
      }

      if (track.kind === 'video') {
        slot.remoteVideoStreams.set(stream.id, stream);
        this.classifyRemoteVideoStreams(slot);
        track.onended = () => {
          slot.remoteVideoStreams.delete(stream.id);
          this.classifyRemoteVideoStreams(slot);
          this.emitPeersChanged();
        };
        track.onmute = () => {
          this.classifyRemoteVideoStreams(slot);
          this.emitPeersChanged();
        };
        track.onunmute = () => {
          this.classifyRemoteVideoStreams(slot);
          this.emitPeersChanged();
        };
        this.emitPeersChanged();
      }
    };

    const handleConnectionState = () => {
      if (this.disposed || this.peers.get(remoteEmail) !== slot) return;
      if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        slot.iceRestartCount = 0;
      } else if (
        (pc.connectionState === 'failed' || pc.iceConnectionState === 'failed') &&
        slot.iceRestartCount < 2 &&
        !slot.polite
      ) {
        slot.iceRestartCount += 1;
        void this.negotiateOffer(slot, true);
      }
      this.emitPeersChanged();
    };

    pc.onconnectionstatechange = handleConnectionState;
    pc.oniceconnectionstatechange = handleConnectionState;

    this.peers.set(remoteEmail, slot);

    // Attach current local tracks (or recvonly audio transceiver for listen-only participants)
    void this.attachInitialMedia(slot);
    return slot;
  }

  private isSlotOpen(slot: PeerSlot): boolean {
    return !this.disposed && this.peers.get(slot.email) === slot && slot.pc.signalingState !== 'closed';
  }

  private flushOutboundIce(slot: PeerSlot): void {
    if (slot.outboundIceTimer !== null) {
      globalThis.clearTimeout(slot.outboundIceTimer);
      slot.outboundIceTimer = null;
    }
    if (!this.isSlotOpen(slot) || slot.outboundIceBuffer.length === 0) return;
    const batch = slot.outboundIceBuffer.splice(0, slot.outboundIceBuffer.length);
    void this.sendSignal(slot.email, 'ice', { candidates: batch }).catch(() => undefined);
  }

  private enqueueSignaling(slot: PeerSlot, task: () => Promise<void>): Promise<void> {
    const run = slot.signalingChain.then(async () => {
      if (!this.isSlotOpen(slot)) return;
      await task();
    });
    slot.signalingChain = run.catch(() => undefined);
    return run;
  }

  private enqueueOutboundSdp(
    slot: PeerSlot,
    signalType: ChatCallSignalType,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const run = slot.outboundSignalChain.then(async () => {
      const delays = [0, 350, 700];
      for (let attempt = 0; attempt < delays.length; attempt++) {
        if (!this.isSlotOpen(slot)) return;
        const delayMs = delays[attempt] ?? 0;
        if (delayMs > 0) {
          await new Promise<void>((resolve) => {
            globalThis.setTimeout(resolve, delayMs);
          });
          if (!this.isSlotOpen(slot)) return;
        }
        try {
          await this.sendSignal(slot.email, signalType, payload);
          return;
        } catch {
          // Retry transient signaling failures before giving up
        }
      }
    });
    slot.outboundSignalChain = run.catch(() => undefined);
    return run;
  }

  private async attachInitialMedia(slot: PeerSlot): Promise<void> {
    if (this.disposed || slot.pc.signalingState === 'closed') return;
    if (this.localMedia.audioTrack && this.localMedia.audioStream) {
      slot.audioSender = slot.pc.addTrack(this.localMedia.audioTrack, this.localMedia.audioStream);
    } else if (!slot.polite) {
      // Ensure listen-only impolite caller still negotiates an audio m-line to hear remote peers
      slot.pc.addTransceiver('audio', { direction: 'recvonly' });
    }
    if (this.localMedia.cameraTrack && this.localMedia.cameraStream) {
      slot.cameraSender = slot.pc.addTrack(this.localMedia.cameraTrack, this.localMedia.cameraStream);
    }
    if (this.localMedia.screenTrack && this.localMedia.screenStream) {
      slot.screenSender = slot.pc.addTrack(this.localMedia.screenTrack, this.localMedia.screenStream);
    }
  }

  private async applyLocalMediaToSlot(slot: PeerSlot): Promise<void> {
    if (this.disposed || slot.pc.signalingState === 'closed') return;
    const { audioTrack, audioStream, cameraTrack, cameraStream, screenTrack, screenStream } = this.localMedia;

    // Audio track
    if (audioTrack && audioStream) {
      if (slot.audioSender) {
        await slot.audioSender.replaceTrack(audioTrack).catch(() => undefined);
      } else {
        slot.audioSender = slot.pc.addTrack(audioTrack, audioStream);
      }
    } else if (slot.audioSender) {
      await slot.audioSender.replaceTrack(null).catch(() => undefined);
    }

    // Camera video track
    if (cameraTrack && cameraStream) {
      if (slot.cameraSender) {
        await slot.cameraSender.replaceTrack(cameraTrack).catch(() => undefined);
      } else {
        slot.cameraSender = slot.pc.addTrack(cameraTrack, cameraStream);
      }
    } else if (slot.cameraSender) {
      try {
        slot.pc.removeTrack(slot.cameraSender);
      } catch {
        await slot.cameraSender.replaceTrack(null).catch(() => undefined);
      }
      slot.cameraSender = null;
    }

    // Screen share video track
    if (screenTrack && screenStream) {
      if (slot.screenSender) {
        await slot.screenSender.replaceTrack(screenTrack).catch(() => undefined);
      } else {
        slot.screenSender = slot.pc.addTrack(screenTrack, screenStream);
      }
    } else if (slot.screenSender) {
      try {
        slot.pc.removeTrack(slot.screenSender);
      } catch {
        await slot.screenSender.replaceTrack(null).catch(() => undefined);
      }
      slot.screenSender = null;
    }
  }

  private classifyRemoteVideoStreams(slot: PeerSlot): void {
    let camera: MediaStream | null = null;
    let screen: MediaStream | null = null;

    for (const [streamId, stream] of slot.remoteVideoStreams.entries()) {
      const liveVideoTracks = stream.getVideoTracks().filter((t) => t.readyState === 'live');
      if (liveVideoTracks.length === 0) continue;
      if (slot.remoteScreenStreamId && streamId === slot.remoteScreenStreamId) {
        screen = stream;
      } else if (!camera) {
        camera = stream;
      } else if (!screen) {
        screen = stream;
      }
    }

    slot.remoteCameraStream = camera;
    slot.remoteScreenStream = screen;
  }

  private async negotiateOffer(slot: PeerSlot, iceRestart = false): Promise<void> {
    if (!this.isSlotOpen(slot)) return;
    let descToSend: { type: RTCSdpType; sdp: string } | null = null;
    await this.enqueueSignaling(slot, async () => {
      if (slot.makingOffer) return;
      try {
        slot.makingOffer = true;
        if (slot.pc.signalingState !== 'stable') return;
        const offer = await slot.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
        if (this.disposed || slot.pc.signalingState !== 'stable') return;
        await slot.pc.setLocalDescription(offer);
        const localDesc = slot.pc.localDescription;
        if (localDesc?.sdp) {
          descToSend = { type: localDesc.type, sdp: localDesc.sdp };
        }
      } catch {
        // Glare or closed peer; handled cleanly by perfect negotiation
      } finally {
        slot.makingOffer = false;
      }
    });
    if (descToSend && this.isSlotOpen(slot)) {
      await this.enqueueOutboundSdp(slot, 'offer', {
        sdp: descToSend,
        screenStreamId: this.localMedia.screenStream?.id ?? null,
      });
    }
  }

  private async flushPendingIce(slot: PeerSlot): Promise<void> {
    if (slot.pendingIce.length === 0 || !slot.pc.remoteDescription) return;
    const queued = slot.pendingIce.splice(0, slot.pendingIce.length);
    for (const cand of queued) {
      try {
        await slot.pc.addIceCandidate(cand);
      } catch {
        // Ignore stale candidates
      }
    }
  }

  async handleSignal(signal: ChatCallSignal): Promise<void> {
    if (this.disposed) return;
    const fromEmail = signal.from_email.trim().toLowerCase();
    if (!fromEmail || fromEmail === this.myEmail) return;

    let slot = this.peers.get(fromEmail);
    if (!slot) {
      slot = this.createSlot(fromEmail);
    }
    const activeSlot = slot;

    const payload = signal.payload ?? {};
    if (typeof payload.screenStreamId === 'string' || payload.screenStreamId === null) {
      activeSlot.remoteScreenStreamId = payload.screenStreamId;
      this.classifyRemoteVideoStreams(activeSlot);
      this.emitPeersChanged();
    }

    if (signal.signal_type === 'offer' || signal.signal_type === 'renegotiate') {
      const sdp = payload.sdp as RTCSessionDescriptionInit | undefined;
      if (!sdp?.type || !sdp?.sdp) return;

      let answerToSend: { type: RTCSdpType; sdp: string } | null = null;
      await this.enqueueSignaling(activeSlot, async () => {
        const readyForOffer =
          !activeSlot.makingOffer &&
          (activeSlot.pc.signalingState === 'stable' || activeSlot.isSettingRemoteAnswerPending);
        const offerCollision = !readyForOffer;
        activeSlot.ignoreOffer = !activeSlot.polite && offerCollision;
        if (activeSlot.ignoreOffer) return;

        try {
          // Only rollback when RTCPeerConnection is actually in a non-stable state (e.g. have-local-offer).
          // Calling rollback while signalingState === 'stable' throws InvalidStateError and deadlocks negotiation.
          if (activeSlot.pc.signalingState !== 'stable') {
            await activeSlot.pc.setLocalDescription({ type: 'rollback' });
          }
          await activeSlot.pc.setRemoteDescription(sdp);
          await this.flushPendingIce(activeSlot);
          const answer = await activeSlot.pc.createAnswer();
          await activeSlot.pc.setLocalDescription(answer);
          const localDesc = activeSlot.pc.localDescription;
          if (localDesc?.sdp) {
            answerToSend = { type: localDesc.type, sdp: localDesc.sdp };
          }
        } catch {
          // Ignore transient signaling race; next negotiation reconciles
        }
      });

      if (answerToSend && this.isSlotOpen(activeSlot)) {
        await this.enqueueOutboundSdp(activeSlot, 'answer', {
          sdp: answerToSend,
          screenStreamId: this.localMedia.screenStream?.id ?? null,
        });
      }
      return;
    }

    if (signal.signal_type === 'answer') {
      const sdp = payload.sdp as RTCSessionDescriptionInit | undefined;
      if (!sdp?.type || !sdp?.sdp) return;
      await this.enqueueSignaling(activeSlot, async () => {
        if (activeSlot.pc.signalingState !== 'have-local-offer') return;
        activeSlot.isSettingRemoteAnswerPending = true;
        try {
          await activeSlot.pc.setRemoteDescription(sdp);
          activeSlot.ignoreOffer = false;
          await this.flushPendingIce(activeSlot);
        } catch {
          // Ignore duplicate/stale answers
        } finally {
          activeSlot.isSettingRemoteAnswerPending = false;
        }
      });
      return;
    }

    if (signal.signal_type === 'ice') {
      const candidates: RTCIceCandidateInit[] = Array.isArray(payload.candidates)
        ? (payload.candidates as RTCIceCandidateInit[])
        : payload.candidate
          ? [payload.candidate as RTCIceCandidateInit]
          : [];
      await this.enqueueSignaling(activeSlot, async () => {
        for (const cand of candidates) {
          if (!cand || typeof cand !== 'object') continue;
          if (!activeSlot.pc.remoteDescription) {
            activeSlot.pendingIce.push(cand);
          } else {
            try {
              await activeSlot.pc.addIceCandidate(cand);
            } catch {
              if (!activeSlot.ignoreOffer) {
                // Ignore benign ICE candidate failures
              }
            }
          }
        }
      });
    }
  }

  private closeSlot(slot: PeerSlot): void {
    if (slot.outboundIceTimer !== null) {
      globalThis.clearTimeout(slot.outboundIceTimer);
      slot.outboundIceTimer = null;
    }
    slot.pc.onicecandidate = null;
    slot.pc.onnegotiationneeded = null;
    slot.pc.ontrack = null;
    slot.pc.onconnectionstatechange = null;
    slot.pc.oniceconnectionstatechange = null;
    try {
      slot.pc.close();
    } catch {
      // Already closed
    }
  }

  destroy(): void {
    this.disposed = true;
    for (const slot of this.peers.values()) {
      this.closeSlot(slot);
    }
    this.peers.clear();
  }
}
