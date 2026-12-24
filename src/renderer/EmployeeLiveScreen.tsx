import { useCallback, useEffect, useRef, useState } from 'react';
import { Monitor, ShieldCheck } from 'lucide-react';
import { gatherScreenDescription } from '../browser/liveScreenPeer';
import type { LiveScreenInbox, LiveScreenOperation, LiveScreenRequest } from '@shared/liveScreen';
import type { SupabaseDesktopApi } from '@shared/supabaseDesktop';

type Share = {
  id: string;
  stream?: MediaStream;
  peer?: RTCPeerConnection;
  connected: boolean;
};

type ShiftApproval = {
  adminId: string;
  adminEmail: string;
  stream: MediaStream;
};

type ApprovalOperation = Exclude<LiveScreenOperation, 'poll' | 'decline' | 'end'>;

export function EmployeeLiveScreen({ bridge, checkedIn }: { bridge: SupabaseDesktopApi; checkedIn: boolean }) {
  const [inbox, setInbox] = useState<LiveScreenInbox>({ request: null });
  const [sharing, setSharing] = useState<'session' | 'lifetime' | null>(null);
  const [shiftApproval, setShiftApproval] = useState<ShiftApproval | null>(null);
  const [lifetimeApproval, setLifetimeApproval] = useState<LiveScreenInbox['lifetimeApproval']>();
  const [message, setMessage] = useState('');
  const current = useRef<Share | null>(null);
  const shift = useRef<ShiftApproval | null>(null);
  const mounted = useRef(false);
  const attemptedLifetime = useRef<string | undefined>(undefined);

  const stop = useCallback((notice = '', revoke = true) => {
    const share = current.current;
    const grant = shift.current;
    current.current = null;
    if (revoke) {
      shift.current = null;
      grant?.stream.getTracks().forEach(track => track.stop());
    }
    if (share) {
      if (!revoke && grant?.stream === share.stream) {
        share.stream?.getTracks().forEach(track => { track.enabled = false; });
      } else if (grant?.stream !== share.stream) {
        share.stream?.getTracks().forEach(track => track.stop());
      }
      share.peer?.close();
      void bridge.respondToLiveScreen('end', share.id).catch(() => undefined);
    }
    bridge.setLiveScreenViewer(false);
    if ((share || grant) && !shift.current) bridge.clearLiveScreenIndicator();
    if (mounted.current) {
      setSharing(null);
      setShiftApproval(shift.current);
      setInbox({ request: null });
      setMessage(notice);
    }
  }, [bridge]);

  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    let polling = false;
    let lastPoll = Date.now();
    let nextPoll = 0;
    const poll = async () => {
      if ((current.current || shift.current) && Date.now() - lastPoll > 12000) stop('Screen sharing stopped because access could not be verified.');
      if (polling || (!current.current && !shift.current && Date.now() < nextPoll)) return;
      polling = true;
      try {
        const result = await bridge.pollLiveScreen();
        if (disposed) return;
        lastPoll = Date.now();
        nextPoll = lastPoll + (result.request ? 2500 : 10000);
        const share = current.current;
        if (result.unavailable && (share || shift.current)) stop('Screen sharing stopped because access could not be verified.');
        else if (share && result.request?.id !== share.id) stop('', false);
        setInbox(result);
        if (result.lifetimeAvailable) setLifetimeApproval(result.lifetimeApproval);
      } catch {
        if (!disposed && (current.current || shift.current)) stop('Screen sharing stopped because access could not be verified.');
        nextPoll = Date.now() + 10000;
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2500);
    const unsubscribe = bridge.onStopLiveScreen(() => stop());
    window.addEventListener('pagehide', stopOnPageHide);
    function stopOnPageHide() { stop(); }
    return () => {
      disposed = true;
      mounted.current = false;
      window.clearInterval(timer);
      window.removeEventListener('pagehide', stopOnPageHide);
      unsubscribe();
      stop();
    };
  }, [bridge, stop]);

  const approve = useCallback(async (
    request: LiveScreenRequest | null,
    iceServers: LiveScreenInbox['iceServers'],
    operation: ApprovalOperation,
  ) => {
    if (!request?.offer || current.current) return;
    const existing = shift.current;
    if (operation === 'approve_with_shift' && existing?.adminId !== request.requester_id) return;
    const share: Share = { id: request.id, connected: false };
    current.current = share;
    setSharing(operation === 'approve_lifetime' || operation === 'approve_with_lifetime' ? 'lifetime' : 'session');
    setMessage('');
    try {
      let stream = existing?.stream;
      if (!stream && operation === 'approve_with_lifetime') {
        const sourceId = await bridge.prepareLifetimeScreen(request.id);
        if (current.current !== share) return;
        // Electron accepts a desktop source ID in its desktop-specific media constraints.
        const video = { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxFrameRate: 15,
          maxWidth: 1280, maxHeight: 720 } } as MediaTrackConstraints;
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      }
      stream ??= await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 12, max: 15 } },
        audio: false,
      });
      if (current.current !== share) {
        stream.getTracks().forEach(track => track.stop());
        bridge.clearLiveScreenIndicator();
        return;
      }
      share.stream = stream;
      const peer = new RTCPeerConnection({ iceServers });
      share.peer = peer;
      let authorized = false;
      const updateConnection = () => {
        if (current.current !== share) return;
        if (authorized && peer.connectionState === 'connected') {
          share.connected = true;
          bridge.setLiveScreenViewer(true);
          stream.getVideoTracks().forEach(track => { track.enabled = true; });
        }
        if (peer.connectionState === 'failed' || (share.connected && peer.connectionState === 'disconnected')) {
          stop('The live screen connection was lost.', false);
        }
      };
      for (const track of stream.getVideoTracks()) {
        track.enabled = false;
        if (!existing) track.addEventListener('ended', () => {
          if (current.current?.stream === stream || shift.current?.stream === stream) stop('Screen access ended.');
        }, { once: true });
        peer.addTrack(track, stream);
      }
      peer.onconnectionstatechange = updateConnection;
      await peer.setRemoteDescription({ type: 'offer', sdp: request.offer });
      const answer = await gatherScreenDescription(peer, await peer.createAnswer());
      if (current.current !== share) return;
      await bridge.respondToLiveScreen(operation, request.id, answer);
      if (current.current !== share) {
        void bridge.respondToLiveScreen('end', request.id).catch(() => undefined);
        return;
      }
      if (operation === 'approve_shift') {
        shift.current = { adminId: request.requester_id, adminEmail: request.requester_email, stream };
        setShiftApproval(shift.current);
      }
      if (operation === 'approve_lifetime') {
        setLifetimeApproval({ adminId: request.requester_id, adminEmail: request.requester_email });
      }
      authorized = true;
      updateConnection();
      window.setTimeout(() => {
        if (current.current === share && !share.connected) stop('The viewer could not connect.');
      }, 20000);
    } catch (error) {
      if (current.current === share) {
        const notice = error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Screen selection was canceled or screen recording permission was denied.'
          : operation === 'approve_with_lifetime'
            ? 'Could not reopen the approved display. To select another display, revoke lifetime approval and approve again.'
            : 'Could not start screen sharing.';
        stop(notice);
      }
    }
  }, [bridge, stop]);

  const pending = inbox.request?.status === 'pending' ? inbox.request : null;
  const reopensWithLifetime = checkedIn && !!pending;
  useEffect(() => {
    if (checkedIn && shiftApproval && pending?.requester_id === shiftApproval.adminId) {
      void approve(pending, inbox.iceServers, 'approve_with_shift');
    } else if (reopensWithLifetime && !shiftApproval && pending &&
        pending.id !== attemptedLifetime.current) {
      attemptedLifetime.current = pending.id;
      void approve(pending, inbox.iceServers, 'approve_with_lifetime');
    }
  }, [approve, checkedIn, inbox.iceServers, pending, reopensWithLifetime, shiftApproval]);

  async function revokeLifetime() {
    stop();
    try {
      await bridge.revokeLifetimeScreen();
      setLifetimeApproval(undefined);
      setMessage('Lifetime approval revoked.');
    } catch {
      setMessage('Could not remove the saved approval. Try revoking it again.');
    }
  }

  async function decline() {
    const id = inbox.request?.id;
    if (!id) return;
    setInbox({ request: null });
    setMessage('');
    try { await bridge.respondToLiveScreen('decline', id); }
    catch { setMessage('The live screen request could no longer be declined.'); }
  }

  const lifetimeOnly = inbox.lifetimeOnly === true || !!lifetimeApproval;
  const showRequest = pending && !reopensWithLifetime;
  const showLifetimeStatus = !sharing && !shiftApproval && Boolean(lifetimeApproval);
  const showPanel = showRequest || (!sharing && shiftApproval) || showLifetimeStatus || message;
  const panel = showPanel ? (
    <section
      className="mt-2 rounded-xl border p-3 text-xs"
      style={{
        background: 'var(--dt-accent-soft)',
        borderColor: 'var(--dt-accent)',
        color: 'var(--dt-text)',
      }}
      aria-label="Live screen sharing"
    >
      {showRequest && (
        <>
          <div className="flex items-center gap-1.5 font-semibold text-[var(--dt-accent-text)]">
            <Monitor className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Live screen view requested</span>
          </div>
          <p className="mt-1 leading-relaxed text-[var(--dt-text-secondary)]">
            <strong className="text-[var(--dt-text)]">{pending.requester_email}</strong> would like to view your screen. Everything visible on the display you choose can be seen.
          </p>
          {!lifetimeOnly && checkedIn && !shiftApproval && (
            <p className="mt-1 text-[11px] text-[var(--dt-text-secondary)]">
              Shift approval lets this admin reopen the selected display until you revoke access, pause, check out, sign out, or lock your device.
            </p>
          )}
          {checkedIn && inbox.lifetimeAvailable && !shiftApproval && !lifetimeApproval && (
            <p className="mt-1 text-[11px] text-[var(--dt-text-secondary)]">
              Lifetime approval lets this admin reopen the selected display across shifts while you’re checked in. You can revoke it anytime.
            </p>
          )}
          {lifetimeOnly && !checkedIn && (
            <p className="mt-1 text-[11px] text-[var(--dt-warning-text)]">Check in to approve live screen access.</p>
          )}
          {lifetimeOnly && checkedIn && !inbox.lifetimeAvailable && (
            <p className="mt-1 text-[11px] text-[var(--dt-warning-text)]">Secure Windows storage is required to save approval.</p>
          )}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {!lifetimeOnly && !shiftApproval && (
              <button
                type="button"
                className="dt-btn-primary rounded-lg px-3 py-1.5 text-xs font-semibold"
                onClick={() => void approve(pending, inbox.iceServers, 'approve')}
              >
                Approve once
              </button>
            )}
            {!lifetimeOnly && checkedIn && !shiftApproval && (
              <button
                type="button"
                className="dt-btn-primary rounded-lg px-3 py-1.5 text-xs font-semibold"
                onClick={() => void approve(pending, inbox.iceServers, 'approve_shift')}
              >
                Approve for this shift
              </button>
            )}
            {checkedIn && inbox.lifetimeAvailable && !shiftApproval && !lifetimeApproval && (
              <button
                type="button"
                className="dt-btn-primary rounded-lg px-3 py-1.5 text-xs font-semibold"
                onClick={() => void approve(pending, inbox.iceServers, 'approve_lifetime')}
              >
                Approve for lifetime
              </button>
            )}
            <button
              type="button"
              className="dt-btn-secondary rounded-lg px-3 py-1.5 text-xs font-semibold"
              onClick={() => void decline()}
            >
              Decline
            </button>
          </div>
        </>
      )}
      {!sharing && shiftApproval && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--dt-accent-text)]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Shift screen access active</span>
          </div>
          <p className="text-[var(--dt-text-secondary)]">
            {shiftApproval.adminEmail} can reopen live view during this shift. No viewer is connected.
          </p>
          <button
            type="button"
            className="dt-btn-secondary rounded-lg px-3 py-1.5 text-xs font-semibold"
            onClick={() => stop('Shift approval revoked.')}
          >
            Revoke shift approval
          </button>
        </div>
      )}
      {showLifetimeStatus && lifetimeApproval && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--dt-accent-text)]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Lifetime screen access active</span>
          </div>
          <p className="text-[var(--dt-text-secondary)]">
            {lifetimeApproval.adminEmail} can reopen live view while you’re checked in. No viewer is connected.
          </p>
          <button
            type="button"
            className="dt-btn-secondary rounded-lg px-3 py-1.5 text-xs font-semibold"
            onClick={() => void revokeLifetime()}
          >
            Revoke lifetime approval
          </button>
        </div>
      )}
      {message && <p role="status" className="text-[var(--dt-text-secondary)]">{message}</p>}
    </section>
  ) : null;

  return panel;
}
