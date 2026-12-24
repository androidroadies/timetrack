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
  iceRestarted: boolean;
  pendingIce: RTCIceCandidateInit[];
  outboundIceBuffer: RTCIceCandidateInit[];
  outboundIceTimer: number | null;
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
      iceRestarted: false,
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
      if (this.disposed || !event.candidate) return;
      slot.outboundIceBuffer.push(event.candidate.toJSON());
      if (slot.outboundIceTimer === null) {
        slot.outboundIceTimer = window.setTimeout(() => {
          slot.outboundIceTimer = null;
          if (this.disposed || slot.outboundIceBuffer.length === 0) return;
          const batch = slot.outboundIceBuffer.splice(0, slot.outboundIceBuffer.length);
          void this.sendSignal(remoteEmail, 'ice', { candidates: batch }).catch(() => undefined);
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

    pc.onconnectionstatechange = () => {
      if (this.disposed) return;
      if (pc.connectionState === 'connected') {
        slot.iceRestarted = false;
      } else if (pc.connectionState === 'failed' && !slot.iceRestarted && !slot.polite) {
        slot.iceRestarted = true;
        void this.negotiateOffer(slot, true);
      }
      this.emitPeersChanged();
    };

    this.peers.set(remoteEmail, slot);

    // Attach current local tracks (or recvonly audio transceiver for listen-only participants)
    void this.attachInitialMedia(slot);
    return slot;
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
    if (this.disposed || slot.pc.signalingState === 'closed' || slot.makingOffer) return;
    try {
      slot.makingOffer = true;
      const offer = await slot.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (this.disposed || slot.pc.signalingState !== 'stable') return;
      await slot.pc.setLocalDescription(offer);
      const localDesc = slot.pc.localDescription;
      if (!localDesc) return;
      await this.sendSignal(slot.email, 'offer', {
        sdp: { type: localDesc.type, sdp: localDesc.sdp },
        screenStreamId: this.localMedia.screenStream?.id ?? null,
      });
    } catch {
      // Glare or closed peer; handled cleanly by perfect negotiation
    } finally {
      slot.makingOffer = false;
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

    const payload = signal.payload ?? {};
    if (typeof payload.screenStreamId === 'string' || payload.screenStreamId === null) {
      slot.remoteScreenStreamId = payload.screenStreamId;
      this.classifyRemoteVideoStreams(slot);
      this.emitPeersChanged();
    }

    if (signal.signal_type === 'offer' || signal.signal_type === 'renegotiate') {
      const sdp = payload.sdp as RTCSessionDescriptionInit | undefined;
      if (!sdp?.type || !sdp?.sdp) return;

      const offerCollision = slot.makingOffer || slot.pc.signalingState !== 'stable';
      slot.ignoreOffer = !slot.polite && offerCollision;
      if (slot.ignoreOffer) return;

      try {
        if (offerCollision) {
          await Promise.all([
            slot.pc.setLocalDescription({ type: 'rollback' }),
            slot.pc.setRemoteDescription(new RTCSessionDescription(sdp)),
          ]);
        } else {
          await slot.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        }
        await this.flushPendingIce(slot);
        const answer = await slot.pc.createAnswer();
        await slot.pc.setLocalDescription(answer);
        const localDesc = slot.pc.localDescription;
        if (localDesc) {
          await this.sendSignal(fromEmail, 'answer', {
            sdp: { type: localDesc.type, sdp: localDesc.sdp },
            screenStreamId: this.localMedia.screenStream?.id ?? null,
          });
        }
      } catch {
        // Ignore transient signaling race; next negotiation reconciles
      }
      return;
    }

    if (signal.signal_type === 'answer') {
      const sdp = payload.sdp as RTCSessionDescriptionInit | undefined;
      if (!sdp?.type || !sdp?.sdp) return;
      if (slot.pc.signalingState !== 'have-local-offer') return;
      try {
        await slot.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await this.flushPendingIce(slot);
      } catch {
        // Ignore duplicate/stale answers
      }
      return;
    }

    if (signal.signal_type === 'ice') {
      const candidates: RTCIceCandidateInit[] = Array.isArray(payload.candidates)
        ? (payload.candidates as RTCIceCandidateInit[])
        : payload.candidate
          ? [payload.candidate as RTCIceCandidateInit]
          : [];
      for (const cand of candidates) {
        if (!cand || typeof cand !== 'object') continue;
        if (!slot.pc.remoteDescription) {
          slot.pendingIce.push(cand);
        } else {
          try {
            await slot.pc.addIceCandidate(cand);
          } catch {
            if (!slot.ignoreOffer) {
              // Ignore benign ICE candidate failures
            }
          }
        }
      }
    }
  }

  private closeSlot(slot: PeerSlot): void {
    if (slot.outboundIceTimer !== null) {
      window.clearTimeout(slot.outboundIceTimer);
      slot.outboundIceTimer = null;
    }
    slot.pc.onicecandidate = null;
    slot.pc.onnegotiationneeded = null;
    slot.pc.ontrack = null;
    slot.pc.onconnectionstatechange = null;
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
