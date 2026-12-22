import { useCallback, useEffect, useRef, useState } from 'react';
import { gatherScreenDescription } from '../browser/liveScreenPeer';
import type { LiveScreenInbox, LiveScreenRequest } from '@shared/liveScreen';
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

export function EmployeeLiveScreen({ bridge, checkedIn }: { bridge: SupabaseDesktopApi; checkedIn: boolean }) {
  const [inbox, setInbox] = useState<LiveScreenInbox>({ request: null });
  const [sharing, setSharing] = useState(false);
  const [shiftApproval, setShiftApproval] = useState<ShiftApproval | null>(null);
  const [message, setMessage] = useState('');
  const current = useRef<Share | null>(null);
  const shift = useRef<ShiftApproval | null>(null);
  const mounted = useRef(false);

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
      setSharing(false);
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
        if (share && result.request?.id !== share.id) stop('The viewer disconnected.', false);
        setInbox(result);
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
    operation: 'approve' | 'approve_shift' | 'approve_with_shift',
  ) => {
    if (!request?.offer || current.current) return;
    const existing = shift.current;
    if (operation === 'approve_with_shift' && existing?.adminId !== request.requester_id) return;
    const share: Share = { id: request.id, connected: false };
    current.current = share;
    setSharing(true);
    setMessage('');
    try {
      const stream = existing?.stream ?? await navigator.mediaDevices.getDisplayMedia({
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
      for (const track of stream.getVideoTracks()) {
        track.enabled = false;
        if (!existing) track.addEventListener('ended', () => {
          if (current.current?.stream === stream || shift.current?.stream === stream) stop('Screen access ended.');
        }, { once: true });
        peer.addTrack(track, stream);
      }
      peer.onconnectionstatechange = () => {
        if (current.current !== share) return;
        if (peer.connectionState === 'connected') {
          share.connected = true;
          bridge.setLiveScreenViewer(true);
          stream.getVideoTracks().forEach(track => { track.enabled = true; });
        }
        if (peer.connectionState === 'failed' || (share.connected && peer.connectionState === 'disconnected')) {
          stop('The live screen connection was lost.', false);
        }
      };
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
      window.setTimeout(() => {
        if (current.current === share && !share.connected) stop('The viewer could not connect.');
      }, 20000);
    } catch (error) {
      if (current.current === share) {
        const notice = error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Screen selection was canceled or screen recording permission was denied.'
          : 'Could not start screen sharing.';
        stop(notice);
      }
    }
  }, [bridge, stop]);

  const pending = inbox.request?.status === 'pending' ? inbox.request : null;
  useEffect(() => {
    if (checkedIn && shiftApproval && pending?.requester_id === shiftApproval.adminId) {
      void approve(pending, inbox.iceServers, 'approve_with_shift');
    }
  }, [approve, checkedIn, inbox.iceServers, pending, shiftApproval]);

  async function decline() {
    const id = inbox.request?.id;
    if (!id) return;
    setInbox({ request: null });
    setMessage('');
    try { await bridge.respondToLiveScreen('decline', id); }
    catch { setMessage('The live screen request could no longer be declined.'); }
  }

  if (!pending && !sharing && !shiftApproval && !message) return null;
  return (
    <section className="mt-4 rounded-xl border border-indigo-600 bg-indigo-950/50 p-3 text-sm" aria-label="Live screen sharing">
      {sharing ? (
        <>
          <p className="font-semibold">Live screen sharing</p>
          <p className="mt-1">Viewer {inbox.request?.requester_email ?? shiftApproval?.adminEmail}</p>
          <button className="mt-2 rounded-lg bg-rose-600 px-3 py-2 font-semibold" onClick={() => stop('Screen sharing stopped.')}>
            {shiftApproval ? 'Stop sharing and revoke approval' : 'Stop sharing'}
          </button>
        </>
      ) : pending && (
        <>
          <p className="font-semibold">Live screen request</p>
          <p className="mt-1">{pending.requester_email} would like to view your screen. Everything visible on the display you choose can be seen.</p>
          {checkedIn && !shiftApproval && <p className="mt-1">Shift approval lets this admin reopen the selected display until you revoke access, pause, check out, sign out, or lock your device.</p>}
          <div className="mt-2 flex gap-2">
            {!shiftApproval && <button className="rounded-lg bg-indigo-600 px-3 py-2 font-semibold"
              onClick={() => void approve(pending, inbox.iceServers, 'approve')}>Approve once</button>}
            {checkedIn && !shiftApproval && <button className="rounded-lg bg-indigo-600 px-3 py-2 font-semibold"
              onClick={() => void approve(pending, inbox.iceServers, 'approve_shift')}>Approve for this shift</button>}
            <button className="rounded-lg border border-zinc-500 px-3 py-2" onClick={() => void decline()}>Decline</button>
          </div>
        </>
      )}
      {!sharing && shiftApproval && (
        <div className="mt-2">
          <p>{shiftApproval.adminEmail} can reopen live view during this shift. No viewer is connected.</p>
          <button className="mt-2 rounded-lg border border-zinc-500 px-3 py-2" onClick={() => stop('Shift approval revoked.')}>
            Revoke shift approval
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
