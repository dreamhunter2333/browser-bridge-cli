import { test, expect } from '@playwright/test';
import { WebSocket } from 'ws';
import { shareIdentity, startShare } from '../src/share';
import { frameLayout, pointerCoordinate } from '../src/share-geometry';
import { shareEmbedOrigins, shareCsp } from '../src/share-access';

test('embedding requires exact HTTP(S) origins and defaults to blocked', () => {
  expect(shareCsp()).toContain("frame-ancestors 'none'");
  expect(shareEmbedOrigins(['https://app.example', 'https://app.example'])).toEqual(['https://app.example']);
  for (const origin of ['https://*', 'https://*.example.com', 'http://*.example.com:8080', 'https://app.example/path', 'https://app.example; script-src *', '*', 'null', 'file:///app', 'https://user:password@app.example']) {
    expect(() => shareEmbedOrigins([origin])).toThrow();
    expect(() => shareCsp([origin])).toThrow();
  }
});

test('coordinates use visible CSS dimensions independently of video pixels and device zoom', () => {
  const frame = { metadata: { deviceWidth: 1125 }, layout: { width: 900, height: 650 }, video: { width: 1800, height: 1300 } };
  expect(frameLayout(frame)).toEqual(frame.layout);
  expect(pointerCoordinate(0.75, frameLayout(frame).width)).toBe(675);
  expect(pointerCoordinate(1, 1)).toBe(0);
  for (const n of [-0.1, 1.01, Infinity, NaN]) expect(() => pointerCoordinate(n, 100)).toThrow();
  expect(() => frameLayout({ ...frame, layout: { width: 0, height: 650 } })).toThrow();
});

test('viewport revisions discard stale input, release held controls and survive reconnect and mode changes', async () => {
  const commands: any[] = [];
  let current: any, sequence = 0;
  const call = async (action: string, params: any = {}) => {
    commands.push({ action, ...params });
    if (action === 'cdp.retain') return { tabId: 1, leaseId: 'viewport-lease' };
    if (action !== 'cdp.frames') return {};
    if (params.start || params.resize) { current = params.viewport; return { video: true, adaptive: true }; }
    const width = current?.width ?? 1280, height = current?.height ?? 720;
    return { frame: { sequence: ++sequence, metadata: { deviceWidth: width }, viewportRevision: current?.revision,
      video: { data: Buffer.from([1]), codec: 'vp8', type: 'key', timestamp: sequence, width, height } } };
  };
  const identity = shareIdentity('viewport-test');
  const session = await startShare(call, { ...identity, resolution: 'client', host: '127.0.0.1', port: 0, tabId: 1 });
  let ws: WebSocket;
  const frames: any[] = [];
  const open = async (viewport: any) => {
    const socket = new WebSocket(`ws://127.0.0.1:${(session.server.address() as any).port}${identity.basePath}stream`);
    socket.on('message', (data: Buffer, binary) => { if (binary) frames.push(JSON.parse(data.subarray(4, 4 + data.readUInt32BE(0)).toString())); });
    await new Promise<void>(resolve => socket.once('open', () => { socket.send(JSON.stringify({ type: 'hello', video: true, viewport })); resolve(); }));
    return socket;
  };
  try {
    ws = await open({ width: 800, height: 600, deviceScaleFactor: 1, revision: 0 });
    await expect.poll(() => frames.length).toBeGreaterThan(0);
    const old = frames.at(-1);
    ws.send(JSON.stringify({ type: 'input', geometry: old.geometry, event: 'down', x: 0.5, y: 0.5 }));
    ws.send(JSON.stringify({ type: 'input', geometry: old.geometry, event: 'key', phase: 'down', key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, modifiers: 0 }));
    await expect.poll(() => commands.some(c => c.params?.type === 'rawKeyDown')).toBe(true);
    ws.send(JSON.stringify({ type: 'viewport', viewport: { width: 641, height: 479, deviceScaleFactor: 2, revision: 1 } }));
    ws.send(JSON.stringify({ type: 'input', geometry: old.geometry, event: 'text', text: 'stale' }));
    await expect.poll(() => frames.at(-1)?.viewportRevision).toBe(1);
    expect(commands.some(c => c.method === 'Input.insertText')).toBe(false);
    expect(commands.some(c => c.params?.type === 'keyUp')).toBe(true);
    expect(commands.some(c => c.params?.type === 'mouseReleased')).toBe(true);
    const fresh = frames.at(-1);
    ws.send(JSON.stringify({ type: 'input', geometry: fresh.geometry, event: 'down', x: 1, y: 1 }));
    await expect.poll(() => commands.some(c => c.params?.type === 'mousePressed' && c.params.x === 640 && c.params.y === 478)).toBe(true);
    ws.send(JSON.stringify({ type: 'viewport', viewport: { width: 800, height: 600, deviceScaleFactor: 1, revision: 0 } }));
    session.setResolution('server');
    await expect.poll(() => frames.at(-1)?.width).toBe(1280);
    expect(commands.some(c => c.resize && c.viewport === null)).toBe(true);
    session.setResolution('client');
    await expect.poll(() => frames.at(-1)?.width).toBe(641);
    ws.close();
    await expect.poll(() => session.connected).toBe(false);
    frames.length = 0;
    ws = await open({ width: 375, height: 812, deviceScaleFactor: 2, revision: 0 });
    await expect.poll(() => frames.at(-1)?.width).toBe(375);
    ws.send(JSON.stringify({ type: 'viewport', viewport: { width: 100000, height: 600, deviceScaleFactor: 1, revision: 1 } }));
    const code = await new Promise<number>(resolve => ws.once('close', resolve));
    expect(code).toBe(1008);
    expect(commands.some(c => c.viewport?.width === 100000)).toBe(false);
  } finally { ws!?.terminate(); await session.stop(); }
});
