import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatCallSignal, ChatCallSignalType } from '@shared/chatCalls';
import { WebRtcMeshTransport } from '../src/renderer/services/callTransport';

class FakeMediaStreamTrack {
  id: string;
  kind: 'audio' | 'video';
  readyState: 'live' | 'ended' = 'live';
  enabled = true;
  onended: (() => void) | null = null;
  onmute: (() => void) | null = null;
  onunmute: (() => void) | null = null;

  constructor(kind: 'audio' | 'video', id = `${kind}-${Math.random().toString(36).slice(2, 8)}`) {
    this.kind = kind;
    this.id = id;
  }

  stop() {
    this.readyState = 'ended';
    this.onended?.();
  }
}

class FakeMediaStream {
  id: string;
  private tracks: FakeMediaStreamTrack[];

  constructor(tracks: FakeMediaStreamTrack[] = [], id = `stream-${Math.random().toString(36).slice(2, 8)}`) {
    this.id = id;
    this.tracks = [...tracks];
  }

  addTrack(track: FakeMediaStreamTrack) {
    if (!this.tracks.some((t) => t.id === track.id)) {
      this.tracks.push(track);
    }
  }

  removeTrack(track: FakeMediaStreamTrack) {
    this.tracks = this.tracks.filter((t) => t.id !== track.id);
  }

  getTrackById(id: string) {
    return this.tracks.find((t) => t.id === id) ?? null;
  }

  getTracks() {
    return [...this.tracks];
  }

  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }

  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
}

/**
 * Strict spec-compliant RTCPeerConnection fake:
 * - Throws InvalidStateError if setLocalDescription({ type: 'rollback' }) is called while stable.
 * - Supports controllable async createOffer delay to reproduce glare mid-createOffer.
 */
class FakeRTCPeerConnection {
  static instances: FakeRTCPeerConnection[] = [];
  static nextOfferDelayMs = 0;

  signalingState: RTCSignalingState = 'stable';
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;

  onicecandidate: ((ev: { candidate: { toJSON: () => RTCIceCandidateInit } | null }) => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  ontrack: ((ev: { track: FakeMediaStreamTrack; streams: FakeMediaStream[] }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;

  addedIceCandidates: RTCIceCandidateInit[] = [];
  rollbackCount = 0;
  invalidRollbackErrors = 0;
  offerOptionsHistory: Array<RTCOfferOptions | undefined> = [];
  private offerCounter = 0;
  private answerCounter = 0;

  constructor(public readonly config: RTCConfiguration) {
    FakeRTCPeerConnection.instances.push(this);
  }

  addTrack(track: FakeMediaStreamTrack, _stream: FakeMediaStream): RTCRtpSender {
    queueMicrotask(() => {
      if (this.signalingState !== 'closed') {
        this.onnegotiationneeded?.();
      }
    });
    return {
      track: track as unknown as MediaStreamTrack,
      replaceTrack: async () => undefined,
    } as unknown as RTCRtpSender;
  }

  removeTrack(_sender: RTCRtpSender) {
    queueMicrotask(() => {
      if (this.signalingState !== 'closed') {
        this.onnegotiationneeded?.();
      }
    });
  }

  addTransceiver(_kind: string, _init?: RTCRtpTransceiverInit) {
    queueMicrotask(() => {
      if (this.signalingState !== 'closed') {
        this.onnegotiationneeded?.();
      }
    });
    return {} as RTCRtpTransceiver;
  }

  async createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit> {
    this.offerOptionsHistory.push(options);
    const delay = FakeRTCPeerConnection.nextOfferDelayMs;
    if (delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
    this.offerCounter += 1;
    return { type: 'offer', sdp: `v=0\r\no=fake-offer-${this.offerCounter}${options?.iceRestart ? '-restart' : ''}` };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    if (this.signalingState !== 'have-remote-offer') {
      throw new Error(`InvalidStateError: cannot createAnswer in state ${this.signalingState}`);
    }
    this.answerCounter += 1;
    return { type: 'answer', sdp: `v=0\r\no=fake-answer-${this.answerCounter}` };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    if (desc.type === 'rollback') {
      if (this.signalingState === 'stable') {
        this.invalidRollbackErrors += 1;
        throw new Error("InvalidStateError: Cannot rollback in state stable");
      }
      this.rollbackCount += 1;
      this.localDescription = null;
      this.signalingState = 'stable';
      return;
    }
    if (desc.type === 'offer') {
      if (this.signalingState !== 'stable') {
        throw new Error(`InvalidStateError: cannot set local offer in state ${this.signalingState}`);
      }
      this.localDescription = desc;
      this.signalingState = 'have-local-offer';
      return;
    }
    if (desc.type === 'answer') {
      if (this.signalingState !== 'have-remote-offer') {
        throw new Error(`InvalidStateError: cannot set local answer in state ${this.signalingState}`);
      }
      this.localDescription = desc;
      this.signalingState = 'stable';
      this.connectionState = 'connected';
      this.iceConnectionState = 'connected';
      this.onconnectionstatechange?.();
    }
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    if (desc.type === 'offer') {
      if (this.signalingState !== 'stable') {
        throw new Error(`InvalidStateError: cannot set remote offer in state ${this.signalingState}`);
      }
      this.remoteDescription = desc;
      this.signalingState = 'have-remote-offer';
      return;
    }
    if (desc.type === 'answer') {
      if (this.signalingState !== 'have-local-offer') {
        throw new Error(`InvalidStateError: cannot set remote answer in state ${this.signalingState}`);
      }
      this.remoteDescription = desc;
      this.signalingState = 'stable';
      this.connectionState = 'connected';
      this.iceConnectionState = 'connected';
      this.onconnectionstatechange?.();
    }
  }

  async addIceCandidate(cand: RTCIceCandidateInit): Promise<void> {
    if (!this.remoteDescription) {
      throw new Error('InvalidStateError: remoteDescription is null');
    }
    this.addedIceCandidates.push(cand);
  }

  emitIceCandidate(candidate: RTCIceCandidateInit | null) {
    this.onicecandidate?.({
      candidate: candidate ? { toJSON: () => candidate } : null,
    });
  }

  triggerIceFailure() {
    this.iceConnectionState = 'failed';
    this.connectionState = 'failed';
    this.oniceconnectionstatechange?.();
    this.onconnectionstatechange?.();
  }

  close() {
    this.signalingState = 'closed';
    this.connectionState = 'closed';
  }
}

async function flushAsync(ms = 30) {
  await new Promise((r) => setTimeout(r, ms));
}

describe('WebRtcMeshTransport signaling, glare handling & ICE reliability', () => {
  const origPc = globalThis.RTCPeerConnection;
  const origStream = globalThis.MediaStream;

  beforeEach(() => {
    FakeRTCPeerConnection.instances = [];
    FakeRTCPeerConnection.nextOfferDelayMs = 0;
    (globalThis as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection = FakeRTCPeerConnection;
    (globalThis as unknown as { MediaStream: unknown }).MediaStream = FakeMediaStream;
  });

  afterEach(() => {
    (globalThis as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection = origPc;
    (globalThis as unknown as { MediaStream: unknown }).MediaStream = origStream;
  });

  it('resolves simultaneous offer glare cleanly without InvalidStateError rollback deadlocks', async () => {
    const queueForAlice: ChatCallSignal[] = [];
    const queueForBob: ChatCallSignal[] = [];
    let seq = 0;

    const alice = new WebRtcMeshTransport({
      myEmail: 'alice@org.test', // polite (alice < bob)
      iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
      sendSignal: async (toEmail, signalType, payload) => {
        const sig: ChatCallSignal = {
          id: `sig-${++seq}`,
          call_id: 'call-1',
          from_email: 'alice@org.test',
          to_email: toEmail,
          signal_type: signalType,
          payload,
          created_at: new Date().toISOString(),
        };
        queueForBob.push(sig);
      },
      onPeersChanged: () => undefined,
    });

    const bob = new WebRtcMeshTransport({
      myEmail: 'bob@org.test', // impolite (bob > alice)
      iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
      sendSignal: async (toEmail, signalType, payload) => {
        const sig: ChatCallSignal = {
          id: `sig-${++seq}`,
          call_id: 'call-1',
          from_email: 'bob@org.test',
          to_email: toEmail,
          signal_type: signalType,
          payload,
          created_at: new Date().toISOString(),
        };
        queueForAlice.push(sig);
      },
      onPeersChanged: () => undefined,
    });

    const aliceTrack = new FakeMediaStreamTrack('audio');
    const bobTrack = new FakeMediaStreamTrack('audio');
    await alice.setLocalMedia({
      audioTrack: aliceTrack as unknown as MediaStreamTrack,
      audioStream: new FakeMediaStream([aliceTrack]) as unknown as MediaStream,
      cameraTrack: null,
      cameraStream: null,
      screenTrack: null,
      screenStream: null,
    });
    await bob.setLocalMedia({
      audioTrack: bobTrack as unknown as MediaStreamTrack,
      audioStream: new FakeMediaStream([bobTrack]) as unknown as MediaStream,
      cameraTrack: null,
      cameraStream: null,
      screenTrack: null,
      screenStream: null,
    });

    // Both sides add each other at the exact same time -> simultaneous offers (glare)
    alice.syncPeers(['alice@org.test', 'bob@org.test']);
    bob.syncPeers(['alice@org.test', 'bob@org.test']);
    await flushAsync();

    // Deliver all signals in rounds until signaling settles
    for (let round = 0; round < 5; round++) {
      const aBatch = queueForAlice.splice(0);
      const bBatch = queueForBob.splice(0);
      for (const s of aBatch) await alice.handleSignal(s);
      for (const s of bBatch) await bob.handleSignal(s);
      await flushAsync();
    }

    const [alicePc, bobPc] = FakeRTCPeerConnection.instances;
    expect(alicePc?.invalidRollbackErrors).toBe(0);
    expect(bobPc?.invalidRollbackErrors).toBe(0);
    expect(alicePc?.rollbackCount).toBe(1);
    expect(alicePc?.signalingState).toBe('stable');
    expect(bobPc?.signalingState).toBe('stable');
    expect(alice.getRemotePeers()['bob@org.test']?.connectionState).toBe('connected');
    expect(bob.getRemotePeers()['alice@org.test']?.connectionState).toBe('connected');

    alice.destroy();
    bob.destroy();
  });

  it('does not throw rollback-in-stable when an offer arrives mid-createOffer on the polite peer', async () => {
    // Delay createOffer so the polite peer is mid-offer (signalingState === 'stable') when remote offer arrives
    FakeRTCPeerConnection.nextOfferDelayMs = 25;

    const sentByAlice: Array<{ signalType: ChatCallSignalType; payload: Record<string, unknown> }> = [];
    const alice = new WebRtcMeshTransport({
      myEmail: 'alice@org.test',
      iceServers: [],
      sendSignal: async (_toEmail, signalType, payload) => {
        sentByAlice.push({ signalType, payload });
      },
      onPeersChanged: () => undefined,
    });

    const aliceTrack = new FakeMediaStreamTrack('audio');
    await alice.setLocalMedia({
      audioTrack: aliceTrack as unknown as MediaStreamTrack,
      audioStream: new FakeMediaStream([aliceTrack]) as unknown as MediaStream,
      cameraTrack: null,
      cameraStream: null,
      screenTrack: null,
      screenStream: null,
    });

    // Starts onnegotiationneeded -> createOffer() is now in flight while signalingState === 'stable'
    alice.syncPeers(['alice@org.test', 'bob@org.test']);
    await flushAsync(5);

    // Remote offer from impolite Bob arrives while Alice's createOffer is still pending
    await alice.handleSignal({
      id: 'sig-remote-offer',
      call_id: 'call-1',
      from_email: 'bob@org.test',
      to_email: 'alice@org.test',
      signal_type: 'offer',
      payload: { sdp: { type: 'offer', sdp: 'v=0\r\no=bob-offer' }, screenStreamId: null },
      created_at: new Date().toISOString(),
    });
    await flushAsync(40);

    const alicePc = FakeRTCPeerConnection.instances[0]!;
    expect(alicePc.invalidRollbackErrors).toBe(0);
    expect(alicePc.signalingState).toBe('stable');
    expect(sentByAlice.some((s) => s.signalType === 'answer')).toBe(true);
    expect(alice.getRemotePeers()['bob@org.test']?.connectionState).toBe('connected');

    alice.destroy();
  });

  it('buffers early ICE candidates until remoteDescription is set and flushes outbound ICE on null candidate', async () => {
    const outbound: Array<{ signalType: ChatCallSignalType; payload: Record<string, unknown> }> = [];
    const alice = new WebRtcMeshTransport({
      myEmail: 'alice@org.test',
      iceServers: [],
      sendSignal: async (_toEmail, signalType, payload) => {
        outbound.push({ signalType, payload });
      },
      onPeersChanged: () => undefined,
    });

    // ICE arrives BEFORE remote offer
    await alice.handleSignal({
      id: 'sig-early-ice',
      call_id: 'call-1',
      from_email: 'bob@org.test',
      to_email: 'alice@org.test',
      signal_type: 'ice',
      payload: { candidates: [{ candidate: 'candidate:1 1 udp 1 10.0.0.2 5000 typ host' }] },
      created_at: new Date().toISOString(),
    });

    const alicePc = FakeRTCPeerConnection.instances[0]!;
    expect(alicePc.addedIceCandidates).toHaveLength(0);

    // Now the offer arrives -> early ICE should flush immediately after setRemoteDescription
    await alice.handleSignal({
      id: 'sig-offer',
      call_id: 'call-1',
      from_email: 'bob@org.test',
      to_email: 'alice@org.test',
      signal_type: 'offer',
      payload: { sdp: { type: 'offer', sdp: 'v=0\r\no=bob' } },
      created_at: new Date().toISOString(),
    });
    expect(alicePc.addedIceCandidates).toHaveLength(1);

    // Emit outbound candidate followed immediately by end-of-candidates (null) -> flushes without waiting 120ms
    alicePc.emitIceCandidate({ candidate: 'candidate:2 1 udp 1 10.0.0.1 5001 typ host' });
    alicePc.emitIceCandidate(null);
    await flushAsync(5);
    expect(outbound.some((o) => o.signalType === 'ice')).toBe(true);

    alice.destroy();
  });

  it('retries transient sendSignal failures for SDP and triggers ICE restart on failure for impolite peer', async () => {
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const sentTypes: ChatCallSignalType[] = [];
      const bob = new WebRtcMeshTransport({
        myEmail: 'bob@org.test', // impolite vs alice@org.test
        iceServers: [],
        sendSignal: async (_toEmail, signalType) => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('Transient 503');
          }
          sentTypes.push(signalType);
        },
        onPeersChanged: () => undefined,
      });

      // Listen-only impolite peer still creates recvonly transceiver & negotiates offer
      bob.syncPeers(['bob@org.test', 'alice@org.test']);
      await vi.advanceTimersByTimeAsync(500);

      expect(attempts).toBe(2);
      expect(sentTypes).toEqual(['offer']);

      // Complete handshake with Alice's answer
      await bob.handleSignal({
        id: 'sig-ans',
        call_id: 'call-1',
        from_email: 'alice@org.test',
        to_email: 'bob@org.test',
        signal_type: 'answer',
        payload: { sdp: { type: 'answer', sdp: 'v=0\r\no=alice-ans' } },
        created_at: new Date().toISOString(),
      });

      const bobPc = FakeRTCPeerConnection.instances[0]!;
      expect(bobPc.signalingState).toBe('stable');

      // Simulate ICE failure -> impolite peer triggers ICE restart offer
      bobPc.triggerIceFailure();
      await vi.advanceTimersByTimeAsync(50);

      expect(bobPc.offerOptionsHistory.some((opt) => opt?.iceRestart === true)).toBe(true);
      expect(sentTypes).toEqual(['offer', 'offer']);

      bob.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});
