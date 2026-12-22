export async function gatherScreenDescription(peer: RTCPeerConnection, description: RTCSessionDescriptionInit) {
  await peer.setLocalDescription(description);
  await new Promise<void>((resolve) => {
    function done() {
      clearTimeout(timeout);
      peer.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() {
      if (peer.iceGatheringState === 'complete') done();
    }
    const timeout = setTimeout(done, 6000);
    peer.addEventListener('icegatheringstatechange', check);
    check();
  });
  const sdp = peer.localDescription?.sdp;
  if (peer.signalingState === 'closed' || !sdp || !sdp.includes('a=candidate:')) {
    throw new Error('Could not gather a network route for live viewing.');
  }
  return sdp;
}
