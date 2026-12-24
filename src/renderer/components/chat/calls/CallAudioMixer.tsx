import { useEffect, useRef } from 'react';
import type { RemotePeerMedia } from '../../../services/callTransport';

function PeerAudioElement({ stream }: { stream: MediaStream }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  return <audio ref={audioRef} autoPlay playsInline />;
}

/**
 * Always mounted while a call is active so remote audio keeps playing
 * smoothly even when the call stage is minimized or the user switches tabs.
 */
export function CallAudioMixer({ remotePeers }: { remotePeers: Record<string, RemotePeerMedia> }) {
  const peersWithAudio = Object.values(remotePeers).filter((p) => Boolean(p.audioStream));
  if (peersWithAudio.length === 0) return null;

  return (
    <div className="sr-only" aria-hidden="true">
      {peersWithAudio.map((peer) => (
        <PeerAudioElement key={peer.email} stream={peer.audioStream!} />
      ))}
    </div>
  );
}
