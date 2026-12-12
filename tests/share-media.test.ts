import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { shareMediaOrigin } from '../src/share-access';
import { apiCall, generateCode, getExtensionPopup, launchBrowserWithExtension, runCli, startServer, stateEnv, stopServer } from './helpers';

test('media is opt-in and limited to a single exact secure origin', () => {
  expect(shareMediaOrigin(undefined)).toBeUndefined();
  expect(shareMediaOrigin(null)).toBeUndefined();
  for (const value of ['https://site.example', 'http://127.0.0.1:1234', 'http://localhost']) expect(shareMediaOrigin(value)).toBe(value);
  for (const value of ['http://site.example', 'https://*', 'https://site.example/path', 'https://user@site.example', [], '', true]) {
    expect(() => shareMediaOrigin(value)).toThrow();
  }
});

function tone() {
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const dest = context.createMediaStreamDestination();
  oscillator.connect(dest);
  oscillator.start();
  void context.resume();
  return dest.stream.getAudioTracks()[0];
}

test('live media uses opt-in WebRTC, routes synthetic sound and devices, and releases tracks', async ({ browser }) => {
  test.setTimeout(120000);
  const bridge = await startServer();
  const source = await launchBrowserWithExtension(`ws://127.0.0.1:${bridge.port}/ext`, { testTabAudio: true });
  const site = createServer((req, res) => res.end('<body>Test</body>'));
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(site.address() as any).port}`;
  const viewer = await browser.newPage();
  const errors: string[] = [];
  viewer.on('pageerror', error => errors.push(error.message));
  try {
    const popup = await getExtensionPopup(source);
    await popup.locator('#urlInput2').fill(`ws://127.0.0.1:${bridge.port}/ext`);
    const code = await generateCode(bridge.baseUrl, bridge.token);
    for (let i = 0; i < 6; i++) await popup.locator('#codeBoxes input').nth(i).fill(code[i]);
    await popup.locator('#pairBtn').click();
    await expect(popup.locator('#statusMain')).toHaveText('Connected');
    await popup.close();
    const target = await source.newPage();
    target.on('pageerror', error => errors.push(error.message));
    await target.goto(origin);
    const tabId = ((await apiCall(bridge.baseUrl, bridge.token, 'tabs.list')).body.data as any[]).find(t => t.url === target.url()).id;
    const cli = (...args: string[]) => runCli(['--server', bridge.baseUrl, '--token', bridge.token, 'share', 'links', '--tab', String(tabId), ...args], stateEnv(bridge.stateDir));
    const url = JSON.parse((await cli()).stdout).links.tab.url;
    await viewer.goto(url);
    await expect(viewer.locator('canvas')).toBeVisible();
    await expect(viewer.locator('#media')).toBeHidden();
    expect((await cli('--media-origin', origin, '--clear-media-origin')).code).not.toBe(0);
    expect((await cli('--media-origin', 'https://other.example')).code).toBe(0);
    await viewer.reload();
    await expect(viewer.locator('canvas')).toBeVisible();
    await viewer.locator('summary').click();
    await viewer.locator('#media-connect').click();
    await expect(viewer.locator('#media-status')).toContainText('连接失败');
    expect((await cli('--media-origin', origin)).code).toBe(0);
    expect(JSON.parse((await cli()).stdout).links.tab.mediaOrigin).toBe(origin);
    await viewer.reload();
    await expect(viewer.locator('canvas')).toBeVisible();
    for (const page of [viewer, target]) {
      await page.evaluate(`window.tone = ${tone}`);
      await page.evaluate(() => {
        const w = window as any;
        w.analyse = async (stream: MediaStream) => {
          const context = new AudioContext();
          await context.resume();
          const analyser = context.createAnalyser();
          context.createMediaStreamSource(stream).connect(analyser);
          const samples = new Float32Array(1024);
          w.hasSound = () => {
            analyser.getFloatTimeDomainData(samples);
            return samples.some(n => Math.abs(n) > 0.01);
          };
        };
      });
    }
    await target.evaluate(() => {
      const w = window as any;
      const devices = navigator.mediaDevices as any;
      w.original = devices.getUserMedia;
      const capture = devices.getDisplayMedia.bind(devices);
      devices.getDisplayMedia = async (options: DisplayMediaStreamOptions) => {
        const stream = await capture(options);
        if (!w.match) stream.getVideoTracks()[0].getCaptureHandle = () => ({ handle: 'wrong' });
        w.display = stream;
        return stream;
      };
    });
    await viewer.evaluate(() => {
      const w = window as any;
      w.tracks = [];
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (w.deny) throw new DOMException('Denied', 'NotAllowedError');
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d')!;
        setInterval(() => { ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 300, 150); }, 80);
        const track = constraints?.audio ? w.tone() : canvas.captureStream(12).getVideoTracks()[0];
        w.tracks.push(track);
        return new MediaStream([track]);
      };
      navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'audiooutput', deviceId: 'speaker', label: 'Test speaker' } as MediaDeviceInfo];
      document.querySelector('audio')!.setSinkId = async id => { w.selected = id; };
    });
    await viewer.locator('summary').click();
    await viewer.locator('#media-connect').click();
    await expect(viewer.locator('#mic')).toBeVisible({ timeout: 10000 });
    expect(await viewer.evaluate(() => (window as any).tracks.length)).toBe(0);
    expect(await target.evaluate(async () => {
      if (navigator.mediaDevices.getUserMedia === (window as any).original) return 'native';
      return navigator.mediaDevices.getUserMedia({ video: true }).catch(e => e.name);
    })).toBe('NotFoundError');
    await viewer.locator('#output').selectOption('speaker');
    expect(await viewer.evaluate(() => (window as any).selected)).toBe('speaker');
    const share = target.getByRole('button', { name: '分享此标签页声音' });
    await target.evaluate(() => {
      const ctx = new AudioContext();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.05;
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start();
      document.addEventListener('click', () => void ctx.resume());
    });
    await share.click();
    await expect(viewer.locator('#media-status')).toContainText('未共享声音');
    const displayStopped = () => target.evaluate(() => (window as any).display.getTracks().every((t: MediaStreamTrack) => t.readyState === 'ended'));
    expect(await displayStopped()).toBe(true);
    await target.evaluate(() => (window as any).match = true);
    await share.click();
    await expect(viewer.locator('#media-status')).toContainText('正在接收');
    await viewer.evaluate(() => (window as any).analyse(document.querySelector('audio')!.srcObject));
    await expect.poll(() => viewer.evaluate(() => (window as any).hasSound())).toBe(true);
    await viewer.locator('#play').click();
    expect(await viewer.locator('audio').evaluate((el: HTMLAudioElement) => el.muted)).toBe(true);
    await viewer.evaluate(() => (window as any).deny = true);
    await viewer.locator('#mic').click();
    await expect(viewer.locator('#media-status')).toContainText('不可用');
    await viewer.evaluate(() => (window as any).deny = false);
    await viewer.locator('#mic').click();
    await viewer.locator('#camera').click();
    await expect(viewer.locator('summary')).toContainText('麦克风 / 摄像头');
    await expect.poll(() => target.evaluate(async () => {
      const w = window as any;
      if (navigator.mediaDevices.getUserMedia === w.original) return false;
      try {
        w.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        return true;
      } catch { return false; }
    })).toBe(true);
    await target.evaluate(async () => {
      const w = window as any;
      w.video = document.createElement('video');
      w.video.muted = true;
      w.video.srcObject = w.stream;
      await Promise.all([w.video.play(), w.analyse(w.stream)]);
    });
    await expect.poll(() => target.evaluate(() => (window as any).hasSound())).toBe(true);
    await expect.poll(() => target.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage((window as any).video, 0, 0);
      return ctx.getImageData(10, 10, 1, 1).data[0];
    })).toBeGreaterThan(200);
    await viewer.locator('#mic').click();
    await expect.poll(() => target.evaluate(() => (window as any).stream.getAudioTracks()[0].readyState)).toBe('ended');
    expect(await target.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).catch(e => e.name))).toBe('NotFoundError');
    await viewer.evaluate(() => {
      const w = window as any;
      navigator.mediaDevices.getUserMedia = async () => new Promise(resolve => {
        w.allow = () => {
          const track = w.tone();
          w.tracks.push(track);
          resolve(new MediaStream([track]));
        };
      });
    });
    await viewer.locator('#mic').click();
    await expect(viewer.locator('#mic')).toBeDisabled();
    await viewer.evaluate(() => {
      const w = window as any;
      w.applied = [];
      (navigator.mediaDevices as any).selectAudioOutput = () => new Promise(resolve => {
        w.completeOutput = () => resolve({ deviceId: 'late' });
      });
      document.querySelector('audio')!.setSinkId = async id => { w.applied.push(id); };
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    });
    await viewer.locator('#output').selectOption('choose');
    expect((await cli('--clear-media-origin')).code).toBe(0);
    await expect(viewer.locator('#media')).toBeHidden();
    await viewer.evaluate(() => {
      (window as any).completeOutput();
      (window as any).allow();
    });
    expect(await viewer.evaluate(() => (window as any).applied)).toEqual([]);
    expect(await viewer.evaluate(() => (window as any).tracks.length)).toBe(3);
    await expect.poll(() => viewer.evaluate(() => (window as any).tracks.every((t: MediaStreamTrack) => t.readyState === 'ended'))).toBe(true);
    await expect.poll(displayStopped).toBe(true);
    expect(await target.evaluate(() => navigator.mediaDevices.getUserMedia === (window as any).original)).toBe(true);
    await viewer.reload();
    await expect(viewer.locator('canvas')).toBeVisible();
    await expect(viewer.locator('#media')).toBeHidden();
    const links = JSON.parse((await cli('--media-origin', origin, '--embed-origin', origin)).stdout).links;
    const other = await source.newPage();
    await other.goto(origin + '/other');
    await target.bringToFront();
    await viewer.goto(origin);
    await viewer.evaluate(url => {
      const frame = document.createElement('iframe');
      frame.allow = 'microphone; camera; autoplay; speaker-selection';
      frame.src = url;
      frame.width = '760';
      frame.height = '570';
      document.body.append(frame);
    }, links.browser.url);
    const embedded = viewer.frameLocator('iframe');
    await expect(embedded.locator('canvas')).toBeVisible();
    await embedded.locator('summary').click();
    await embedded.locator('#media-connect').click();
    await expect(embedded.locator('#camera')).toBeVisible();
    const remote = viewer.frames().find(f => f.url() === links.browser.url)!;
    await remote.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const stream = document.createElement('canvas').captureStream(1);
        (window as any).camera = stream.getVideoTracks()[0];
        return stream;
      };
    });
    await embedded.locator('#camera').click();
    await expect(embedded.locator('summary')).toContainText('发送中');
    await embedded.locator('button.tab[aria-selected=false]').first().click();
    await expect.poll(() => remote.evaluate(() => (window as any).camera.readyState)).toBe('ended');
    await expect(target.getByRole('button', { name: '分享此标签页声音' })).toHaveCount(0);
    await expect(embedded.locator('#media-connect')).toHaveText('连接音视频');
    await expect(embedded.locator('canvas')).toBeVisible();
    await embedded.locator('#media-connect').click();
    await expect(embedded.locator('#camera')).toBeVisible();
    await embedded.locator('#camera').click();
    await expect(embedded.locator('summary')).toContainText('发送中');
    await other.reload();
    await expect.poll(() => remote.evaluate(() => (window as any).camera.readyState), { timeout: 15000 }).toBe('ended');
    await expect(embedded.locator('#media-connect')).toHaveText('连接音视频');
    await remote.evaluate(() => {
      const schedule = window.setTimeout.bind(window);
      window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: any[]) => {
        if (delay === 45000) (window as any).expire = fn;
        return schedule(fn, delay, ...args);
      }) as typeof window.setTimeout;
    });
    await embedded.locator('#media-connect').click();
    await expect(embedded.locator('#camera')).toBeVisible();
    await embedded.locator('#camera').click();
    await expect(embedded.locator('summary')).toContainText('发送中');
    await remote.evaluate(() => (window as any).expire());
    await expect(embedded.locator('#media-status')).toContainText('超时');
    expect(await remote.evaluate(() => (window as any).camera.readyState)).toBe('ended');
    await expect(embedded.locator('canvas')).toBeVisible();
    await embedded.locator('#media-connect').click();
    await expect(embedded.locator('#camera')).toBeVisible();
    await embedded.locator('#camera').click();
    await expect(embedded.locator('summary')).toContainText('发送中');
    bridge.proc.kill('SIGTERM');
    await expect.poll(() => remote.evaluate(() => (window as any).camera.readyState)).toBe('ended');
    await expect(other.getByRole('button', { name: '分享此标签页声音' })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await viewer.close();
    await source.close();
    stopServer(bridge);
    site.close();
  }
});
