import { localSdp } from './share-media.js';

export const mediaPanel = `
<details id="media" hidden>
  <summary>音视频</summary>
  <div>
    <span>向以下网页发送已开启的设备</span><strong id="media-origin"></strong>
    <button id="media-connect">连接音视频</button>
    <span id="media-status" role="status"></span>
    <fieldset hidden>
      <button id="mic">开启麦克风</button><button id="camera">开启摄像头</button>
      <label>网页声音 <input id="volume" type="range" min="0" max="1" step=".01" value="1"></label>
      <button id="play">静音</button>
      <select id="output" aria-label="音频输出"><option value="">默认音频输出</option></select>
      <audio autoplay></audio>
    </fieldset>
  </div>
</details>`;

function mediaControls(send: (message: object) => void, sharedTab: () => number | undefined, gather: typeof localSdp) {
  const panel = document.querySelector<HTMLDetailsElement>('#media')!;
  const summary = panel.querySelector('summary')!;
  const origin = panel.querySelector<HTMLElement>('#media-origin')!;
  const connect = panel.querySelector<HTMLButtonElement>('#media-connect')!;
  const status = panel.querySelector<HTMLElement>('#media-status')!;
  const controls = panel.querySelector('fieldset')!;
  let player = panel.querySelector('audio')!;
  const play = panel.querySelector<HTMLButtonElement>('#play')!;
  const output = panel.querySelector('select')!;
  const volume = panel.querySelector('input')!;
  const buttons = { audio: panel.querySelector<HTMLButtonElement>('#mic')!, video: panel.querySelector<HTMLButtonElement>('#camera')! };
  const labels = { audio: '麦克风', video: '摄像头' };
  type Kind = keyof typeof buttons;
  const devices = navigator.mediaDevices;
  const tracks = new Map<Kind, MediaStreamTrack>();
  let peer: RTCPeerConnection | undefined;
  let request = 0;
  let timer: ReturnType<typeof setTimeout>;
  function renew() {
    if (!peer || controls.hidden) return;
    clearTimeout(timer);
    timer = setTimeout(() => stop('与 Bridge 的连接已超时，音视频已关闭'), 45000);
  }
  function update() {
    summary.textContent = tracks.size ? '发送中 · ' + [...tracks.keys()].map(k => labels[k]).join(' / ') : '音视频';
    for (const kind of ['audio', 'video'] as const) {
      buttons[kind].textContent = (tracks.has(kind) ? '关闭' : '开启') + labels[kind];
      buttons[kind].setAttribute('aria-pressed', String(tracks.has(kind)));
    }
  }
  function stop(message = '') {
    if (!peer) return;
    const current = peer;
    peer = undefined;
    clearTimeout(timer);
    for (const track of tracks.values()) track.stop();
    tracks.clear();
    for (const button of Object.values(buttons)) button.onclick = null;
    current.close();
    player.srcObject = null;
    const replacement = player.cloneNode(false) as HTMLAudioElement;
    player.replaceWith(replacement);
    player = replacement;
    player.volume = Number(volume.value);
    output.replaceChildren(new Option('默认音频输出', ''));
    controls.hidden = true;
    status.textContent = message;
    connect.textContent = '连接音视频';
    devices.removeEventListener('devicechange', outputs);
    update();
    send({ type: 'media-stop' });
  }
  async function outputs() {
    output.hidden = !player.setSinkId;
    if (output.hidden) return;
    const current = peer;
    try {
      const list = await devices.enumerateDevices();
      if (!current || current !== peer) return;
      output.replaceChildren(new Option('默认音频输出', ''));
      for (const d of list) {
        if (d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default') output.add(new Option(d.label || '扬声器 ' + output.length, d.deviceId));
      }
      if ('selectAudioOutput' in devices) output.add(new Option('选择其他输出…', 'choose'));
      output.value = player.sinkId;
    } catch { if (current === peer) status.textContent = '无法列出音频输出设备'; }
  }
  output.onchange = async () => {
    const current = peer;
    if (!current) return;
    try {
      const id = output.value === 'choose'
        ? (await (devices as MediaDevices & { selectAudioOutput(): Promise<MediaDeviceInfo> }).selectAudioOutput()).deviceId
        : output.value;
      if (current !== peer) return;
      await player.setSinkId(id);
      await outputs();
    } catch {
      if (current !== peer) return;
      output.value = player.sinkId;
      status.textContent = '无法切换音频输出，请检查浏览器授权';
    }
  };
  volume.oninput = () => { player.volume = Number(volume.value); };
  function listen() {
    play.textContent = '静音';
    player.muted = false;
    const current = peer;
    void player.play().catch(() => { if (current === peer) play.textContent = '播放声音'; });
  }
  play.onclick = () => {
    if (player.muted || player.paused) return listen();
    player.muted = true;
    play.textContent = '取消静音';
  };
  connect.onclick = async () => {
    if (peer) return stop();
    if (panel.hidden) return;
    const tabId = sharedTab();
    if (tabId === undefined) { status.textContent = '等待画面后重试'; return; }
    if (!devices || !window.RTCPeerConnection) { status.textContent = '此环境不支持音视频'; return; }
    let current: RTCPeerConnection;
    try { current = peer = new RTCPeerConnection({ iceServers: [] }); }
    catch { status.textContent = '浏览器已阻止音视频连接'; return; }
    const channel = current.createDataChannel('devices');
    const senders = {
      audio: current.addTransceiver('audio', { direction: 'sendrecv' }).sender,
      video: current.addTransceiver('video', { direction: 'sendonly' }).sender,
    };
    const fail = () => { if (current === peer) stop('音视频已断开，请检查直连网络或重新连接'); };
    timer = setTimeout(fail, 20000);
    current.onconnectionstatechange = () => {
      if (['failed', 'disconnected', 'closed'].includes(current.connectionState)) fail();
    };
    const incoming = current.getReceivers().find(r => r.track.kind === 'audio');
    if (!incoming) return fail();
    player.srcObject = new MediaStream([incoming.track]);
    listen();
    channel.onclose = fail;
    channel.onmessage = ({ data }) => {
      if (peer !== current) return;
      if (data === 'ready' && controls.hidden) {
        controls.hidden = false;
        renew();
        connect.textContent = '断开音视频';
        status.textContent = '在源浏览器点击分享声音，选择当前标签页并勾选音频';
        devices.addEventListener('devicechange', outputs);
        void outputs();
      }
      if (data === 'playing') status.textContent = '正在接收网页声音';
      if (data === 'silent') status.textContent = '网页声音已关闭';
      if (data === 'unsupported') status.textContent = '源浏览器不支持分享标签页声音';
      if (data === 'denied') status.textContent = '未共享声音，请选择当前标签页并勾选音频';
    };
    for (const kind of ['audio', 'video'] as const) {
      const disable = () => {
        if (peer !== current) return;
        tracks.get(kind)?.stop();
        tracks.delete(kind);
        status.textContent = labels[kind] + '已关闭';
        void senders[kind].replaceTrack(null).catch(fail);
        if (channel.readyState === 'open') channel.send('-' + kind);
        update();
      };
      const button = buttons[kind];
      button.disabled = false;
      button.onclick = async () => {
        if (tracks.has(kind)) return disable();
        button.disabled = true;
        let track: MediaStreamTrack | undefined;
        try {
          const stream = await devices.getUserMedia({ [kind]: true });
          track = stream.getTracks().find(t => t.kind === kind && t.readyState === 'live');
          for (const t of stream.getTracks()) if (t !== track || current !== peer) t.stop();
          if (current !== peer) return;
          if (!track) throw Error();
          tracks.set(kind, track);
          track.onended = () => { if (tracks.get(kind) === track) disable(); };
          await senders[kind].replaceTrack(track);
          if (current !== peer || tracks.get(kind) !== track) return;
          if (track.readyState !== 'live') return disable();
          channel.send('+' + kind);
          status.textContent = labels[kind] + '已发送';
          void outputs();
          update();
        } catch {
          track?.stop();
          if (current !== peer) return;
          tracks.delete(kind);
          status.textContent = labels[kind] + '不可用，请检查设备与授权';
          update();
        } finally { if (current === peer) button.disabled = false; }
      };
    }
    status.textContent = '正在连接…';
    connect.textContent = '取消连接';
    request++;
    try {
      const sdp = await gather(current);
      if (current === peer) send({ type: 'media-offer', sdp, tabId, request });
    } catch { fail(); }
  };
  window.addEventListener('pagehide', () => stop());
  return {
    configure(value?: string) {
      if (value !== origin.textContent) stop();
      panel.hidden = !value;
      origin.textContent = value || '';
    },
    stop,
    renew,
    async answer(message: { request: number; sdp?: string }) {
      const current = peer;
      if (!current || message.request !== request) return;
      if (!message.sdp) return stop('连接失败，请确认网页来源与当前画面');
      try { await current.setRemoteDescription({ type: 'answer', sdp: message.sdp }); }
      catch { if (peer === current) stop('音视频协商失败'); }
    },
  };
}

export const mediaScript = `const media=(${mediaControls})(m=>{if(ws?.readyState===1)ws.send(JSON.stringify(m))},()=>frame?.tabId,${localSdp});`;
