import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Monitor } from 'lucide-react';
import { gatherScreenDescription } from '../../src/browser/liveScreenPeer';
import type { Device } from './api';

type Props = {
  employeeId: string;
  devices: Device[];
  call: <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;
};

type View = {
  deviceName: string;
  peer?: RTCPeerConnection;
  id?: string;
  answerApplied: boolean;
  connected: boolean;
};

export function AdminLiveScreen({ employeeId, devices, call }: Props) {
  const [deviceId, setDeviceId] = useState('');
  const [status, setStatus] = useState('');
  const [active, setActive] = useState(false);
  const [live, setLive] = useState(false);
  const current = useRef<View | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const closeView = useCallback(() => {
    const view = current.current;
    current.current = null;
    view?.peer?.close();
    if (video.current) video.current.srcObject = null;
    if (view?.id) void call('live_screen', { operation: 'end', id: view.id }).catch(() => undefined);
  }, [call]);

  useEffect(() => {
    window.addEventListener('pagehide', closeView);
    return () => {
      window.removeEventListener('pagehide', closeView);
      closeView();
    };
  }, [closeView]);

  const stop = useCallback((message: string) => {
    closeView();
    setActive(false);
    setLive(false);
    setStatus(message);
  }, [closeView]);

  useEffect(() => {
    if (!active) return;
    let polling = false;
    let connectionDeadline = 0;
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      const view = current.current;
      if (!view?.id || !view.peer || polling) return;
      if (connectionDeadline && Date.now() > connectionDeadline && !view.connected) {
        stop('Could not connect to the employee’s screen.');
        return;
      }
      polling = true;
      try {
        const response = await call<{ status: string; answer?: string }>('live_screen', { operation: 'poll', id: view.id });
        if (current.current !== view) return;
        if (response.status === 'declined') stop('The employee declined the request.');
        if (response.status === 'ended') stop('The live screen request or session ended.');
        if (response.status === 'approved' && response.answer && !view.answerApplied) {
          view.answerApplied = true;
          connectionDeadline = Date.now() + 20000;
          setStatus('Employee approved. Connecting…');
          await view.peer.setRemoteDescription({ type: 'answer', sdp: response.answer });
        }
      } catch {
        if (current.current === view) stop('The live screen request could not be verified.');
      } finally {
        polling = false;
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [active, call, stop]);

  const selectedDevice = devices.find(device => device.device_id === deviceId) ?? devices[0];

  async function request() {
    if (!selectedDevice || current.current) return;
    const view: View = { deviceName: selectedDevice.device_name, answerApplied: false, connected: false };
    current.current = view;
    setActive(true);
    setStatus('Preparing live screen request…');
    try {
      const { iceServers } = await call<{ iceServers: RTCIceServer[] }>('live_screen', { operation: 'ice' });
      if (current.current !== view) return;
      const peer = new RTCPeerConnection({ iceServers });
      view.peer = peer;
      peer.addTransceiver('video', { direction: 'recvonly' });
      peer.ontrack = ({ track }) => {
        if (current.current !== view || !video.current) return;
        video.current.srcObject = new MediaStream([track]);
      };
      peer.onconnectionstatechange = () => {
        if (current.current !== view) return;
        if (peer.connectionState === 'connected') {
          view.connected = true;
          setLive(true);
          setStatus(`Viewing ${view.deviceName} live`);
        }
        if (peer.connectionState === 'failed' || (peer.connectionState === 'disconnected' && view.connected)) {
          stop('The live screen connection was lost.');
        }
      };
      const offer = await gatherScreenDescription(peer, await peer.createOffer());
      if (current.current !== view) return;
      const { id } = await call<{ id: string }>('live_screen', {
        operation: 'request', employeeId, deviceId: selectedDevice.device_id, offer,
      });
      if (current.current !== view) {
        void call('live_screen', { operation: 'end', id }).catch(() => undefined);
        return;
      }
      view.id = id;
      setStatus(`Connecting to ${view.deviceName}. The employee can approve if access is needed…`);
    } catch (error) {
      if (current.current === view) stop(error instanceof Error ? error.message : 'Could not request live screen viewing.');
    }
  }

  if (!selectedDevice) return null;
  return (
    <section className="emp-card @container" aria-label="Live screen view">
      <div className="emp-card-head">
        <h4 className="flex items-center gap-[8px]"><Monitor size={16} aria-hidden="true" className="shrink-0 text-[color:var(--accent-text)]" /> Live screen</h4>
      </div>
      <div className="grid items-end gap-[10px] @min-[440px]:grid-cols-[minmax(0,1fr)_auto]">
        <label className="field">
          <span className="field-label">Employee device</span>
          <select className="select truncate" value={selectedDevice.device_id} onChange={event => setDeviceId(event.target.value)} disabled={active}>
            {devices.map(device => <option key={device.device_id} value={device.device_id}>{device.device_name}</option>)}
          </select>
        </label>
        {active
          ? (
            <div className="flex items-center gap-[8px]">
              {live && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-label="Full screen"
                  title="Full screen"
                  onClick={() => void video.current?.requestFullscreen().catch(() => undefined)}
                >
                  <Maximize2 size={16} />
                </button>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => stop('Live screen view closed.')}>{live ? 'End live view' : 'Cancel request'}</button>
            </div>
          )
          : <button type="button" className="btn btn-primary" onClick={() => void request()}>Open live view</button>}
      </div>
      {status && <p className="mt-[10px] wrap-anywhere text-[color:var(--text-secondary)]" role="status">{status}</p>}
      <video ref={video} hidden={!live} className="live-screen-video" aria-label="Employee’s shared screen" autoPlay playsInline muted />
    </section>
  );
}
