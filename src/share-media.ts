// Both peers gather candidates before exchanging SDP over the existing share connection.
export async function localSdp(peer: RTCPeerConnection) {
  await peer.setLocalDescription();
  if (peer.iceGatheringState !== 'complete') {
    await new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        peer.onicegatheringstatechange = null;
        resolve();
      };
      const timer = setTimeout(finish, 3000);
      peer.onicegatheringstatechange = () => {
        if (peer.iceGatheringState === 'complete' || peer.signalingState === 'closed') finish();
      };
    });
  }
  return peer.localDescription?.sdp;
}

// Serialized into the trusted top-level document. Never pass Bridge credentials here.
async function sourceMedia(origin: string, id: string, offer: string, gather: typeof localSdp) {
  if (location.origin !== origin || !isSecureContext || window !== top || !navigator.mediaDevices) return;
  const devices = navigator.mediaDevices as MediaDevices & {
    setCaptureHandleConfig?(options: { handle?: string; permittedOrigins?: string[] }): void;
  };
  const peer = new RTCPeerConnection({ iceServers: [] });
  const enabled = new Set<string>();
  const clones = new Set<MediaStreamTrack>();
  let original: PropertyDescriptor | undefined;
  const button = document.createElement('button');
  let configured = false;
  let display: MediaStream | undefined;
  let channel: RTCDataChannel | undefined;
  let closed = false;
  let deadline = setTimeout(stop, 20000);
  function renew() {
    if (closed || channel?.readyState !== 'open') return;
    clearTimeout(deadline);
    deadline = setTimeout(stop, 45000);
  }
  const audioSender = () => peer.getTransceivers().find(t => t.receiver.track.kind === 'audio')?.sender;
  function notify(message: string) {
    if (channel?.readyState === 'open' && !closed) channel.send(message);
  }
  function stopAudio() {
    if (display) {
      for (const track of display.getTracks()) track.stop();
      display = undefined;
      void audioSender()?.replaceTrack(null).catch(() => {});
      notify('silent');
    }
    if (configured) {
      configured = false;
      try { devices.setCaptureHandleConfig?.({}); } catch {}
    }
    button.textContent = '分享此标签页声音';
    button.disabled = false;
  }
  function stop() {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    window.removeEventListener('pagehide', stop);
    window.removeEventListener(id + ':stop', stop);
    window.removeEventListener(id + ':alive', renew);
    stopAudio();
    button.remove();
    for (const track of clones) track.stop();
    peer.close();
    if (devices.getUserMedia === receive) {
      if (original) Object.defineProperty(devices, 'getUserMedia', original);
      else Reflect.deleteProperty(devices, 'getUserMedia');
      devices.dispatchEvent(new Event('devicechange'));
    }
  }
  async function receive(constraints: MediaStreamConstraints = {}) {
    const kinds = (['audio', 'video'] as const).filter(kind => constraints[kind]);
    if (!kinds.length) throw new TypeError('Request audio or video');
    const tracks = kinds.map(kind => {
      const track = peer.getReceivers().find(r => r.track.kind === kind)?.track;
      if (closed || !enabled.has(kind) || track?.readyState !== 'live') {
        throw new DOMException('Viewer device is off', 'NotFoundError');
      }
      return track;
    });
    for (const track of clones) if (track.readyState === 'ended') clones.delete(track);
    return new MediaStream(tracks.map(track => {
      const clone = track.clone();
      clones.add(clone);
      return clone;
    }));
  }
  window.addEventListener('pagehide', stop);
  window.addEventListener(id + ':stop', stop);
  window.addEventListener(id + ':alive', renew);
  peer.onconnectionstatechange = () => {
    if (['failed', 'disconnected', 'closed'].includes(peer.connectionState)) stop();
  };
  peer.ondatachannel = event => {
    if (closed || channel || event.channel.label !== 'devices') return event.channel.close();
    channel = event.channel;
    channel.onclose = stop;
    channel.onopen = () => {
      if (closed) return;
      renew();
      original = Object.getOwnPropertyDescriptor(devices, 'getUserMedia');
      try { Object.defineProperty(devices, 'getUserMedia', { configurable: true, writable: true, value: receive }); }
      catch { return stop(); }
      notify('ready');
      if (!devices.getDisplayMedia || !devices.setCaptureHandleConfig) return notify('unsupported');
      button.type = 'button';
      button.style.cssText = 'all:initial;position:fixed;bottom:12px;right:12px;z-index:2147483647;padding:8px 12px;border-radius:6px;background:#182128;color:white;font:13px system-ui;cursor:pointer';
      stopAudio();
      document.documentElement.append(button);
    };
    channel.onmessage = ({ data }) => {
      if (closed || !['+audio', '-audio', '+video', '-video'].includes(data)) return;
      const kind = data.slice(1);
      if (data[0] === '+') {
        enabled.add(kind);
      } else {
        enabled.delete(kind);
        for (const track of clones) if (track.kind === kind) { track.stop(); clones.delete(track); }
      }
      devices.dispatchEvent(new Event('devicechange'));
    };
  };
  button.onclick = async () => {
    if (closed || button.disabled) return;
    if (display) return stopAudio();
    button.disabled = true;
    let stream: MediaStream | undefined;
    try {
      devices.setCaptureHandleConfig!({ handle: id, permittedOrigins: [origin] });
      configured = true;
      const options = {
        preferCurrentTab: true, surfaceSwitching: 'exclude', systemAudio: 'exclude',
        video: { frameRate: { ideal: 1 } },
        audio: { restrictOwnAudio: false, echoCancellation: false, autoGainControl: false, noiseSuppression: false },
      } as DisplayMediaStreamOptions;
      stream = await devices.getDisplayMedia(options);
      const video = stream.getVideoTracks()[0] as MediaStreamTrack & { getCaptureHandle?(): { handle: string } | null };
      const audio = stream.getAudioTracks()[0];
      const valid = () => video?.getSettings().displaySurface === 'browser' && video.getCaptureHandle?.()?.handle === id;
      if (closed || audio?.readyState !== 'live' || video?.readyState !== 'live' || !valid()) throw Error();
      display = stream;
      video.addEventListener('capturehandlechange', () => { if (stream === display && !valid()) stopAudio(); });
      for (const track of stream.getTracks()) track.onended = () => { if (stream === display) stopAudio(); };
      await audioSender()!.replaceTrack(audio);
      if (stream !== display) return;
      button.textContent = '停止分享声音';
      notify('playing');
    } catch {
      for (const track of stream?.getTracks() ?? []) track.stop();
      stopAudio();
      notify('denied');
    } finally {
      button.disabled = false;
    }
  };
  try {
    await peer.setRemoteDescription({ type: 'offer', sdp: offer });
    for (const t of peer.getTransceivers()) t.direction = t.receiver.track.kind === 'audio' ? 'sendrecv' : 'recvonly';
    return await gather(peer);
  } catch { stop(); return; }
}

export function mediaOffer(origin: string, id: string, offer: string) {
  return `(${sourceMedia})(${JSON.stringify(origin)},${JSON.stringify(id)},${JSON.stringify(offer)},${localSdp})`;
}

export function mediaEvent(id: string, action: 'alive' | 'stop') {
  return `window.dispatchEvent(new Event(${JSON.stringify(id + ':' + action)}))`;
}
