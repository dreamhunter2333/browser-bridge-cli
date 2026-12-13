import { test, expect, type Locator } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { apiCall, generateCode, getExtensionPopup, launchBrowserWithExtension, runCli, startServer, stateEnv, stopServer } from './helpers';

test('a scoped resolution change never reaches a legacy Bridge that would update every link', async () => {
  const actions: string[] = [];
  const legacy = createServer(async (req, res) => {
    if (req.method === 'GET') return res.end('{}');
    let body = '';
    for await (const chunk of req) body += chunk;
    actions.push(JSON.parse(body).action);
    res.end(JSON.stringify({ success: true, data: [{ id: 'a', active: true, paired: true }] }));
  });
  await new Promise<void>(resolve => legacy.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(legacy.address() as AddressInfo).port}`;
    const result = await runCli(['--server', url, '--token', 'test', 'share', 'links', '--tab', '123', '--resolution', 'client']);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('restart the Bridge server');
    expect(actions).toEqual(['client.list']);
  } finally {
    await new Promise<void>(resolve => legacy.close(() => resolve()));
  }
});

test('CLI resolution modes adapt video, preserve clicks, switch live and restore source viewports', async ({ browser }) => {
  test.setTimeout(120000);
  const bridge = await startServer();
  let embedUrl = '';
  const source = await launchBrowserWithExtension(`ws://127.0.0.1:${bridge.port}/ext`, { viewport: null });
  const site = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/app') { res.end(`<body style="margin:0;background:#111;color:#ddd;display:flex;font:18px system-ui"><aside style="width:240px;padding:24px;box-sizing:border-box"><h2>Host APP</h2><p>Remote browser panel</p><p>Client resolution follows the panel.</p></aside><iframe id="remote" src="${embedUrl}" style="border:0;width:760px;height:0"></iframe></body>`); return; }
    res.end(`<body style="margin:0;background:#182338;color:#e6e9ef;font:24px system-ui"><main style="padding:40px"><h1>Client resolution sync</h1><p id="size"></p><p>Resize the viewer, then click the bottom-right button.</p><p id="result">Clicks: 0</p></main><button id="hit" style="position:fixed;right:24px;bottom:24px;width:180px;height:64px;background:#d020e0;color:white;border:0;border-radius:8px;font:20px system-ui">Click target</button><script>function size(){document.querySelector('#size').textContent=innerWidth+' × '+innerHeight+' CSS pixels · DPR '+devicePixelRatio}onresize=size;size();setInterval(size,250);let count=0;document.querySelector('#hit').onclick=e=>{document.querySelector('#result').textContent='Clicks: '+(++count);document.body.dataset.click=JSON.stringify({x:e.clientX,y:e.clientY})}</script>`);
  });
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve));
  const viewers = await browser.newContext({ deviceScaleFactor: 2, ...(process.env.BB_RESOLUTION_DEMO ? { recordVideo: { dir: process.env.BB_RESOLUTION_DEMO, size: { width: 1280, height: 900 } } } : {}) });
  try {
    const popup = await getExtensionPopup(source);
    await popup.locator('#urlInput2').fill(`ws://127.0.0.1:${bridge.port}/ext`);
    const code = await generateCode(bridge.baseUrl, bridge.token);
    for (let i = 0; i < 6; i++) await popup.locator('#codeBoxes input').nth(i).fill(code[i]);
    await popup.locator('#pairBtn').click();
    await expect(popup.locator('#statusMain')).toHaveText('Connected');
    await popup.close();
    const target = await source.newPage();
    await target.goto(`http://127.0.0.1:${(site.address() as any).port}`);
    const tabId = ((await apiCall(bridge.baseUrl, bridge.token, 'tabs.list')).body.data as any[]).find(t => t.url === target.url()).id;
    const cli = (...args: string[]) => runCli(['--server', bridge.baseUrl, '--token', bridge.token, 'share', 'links', '--tab', String(tabId), ...args], stateEnv(bridge.stateDir));
    const nativeOriginal = await target.evaluate(() => ({ width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio }));
    const links = await cli('--resolution', 'server');
    expect(links.code, links.stderr).toBe(0);
    const { tab, browser: browserLink, active } = JSON.parse(links.stdout).links;
    expect(tab.resolution).toBe('server');
    expect((await fetch(tab.url)).headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    const viewer = await viewers.newPage();
    await viewer.setViewportSize({ width: 900, height: 650 });
    const headers: any[] = [];
    const errors: string[] = [];
    viewer.on('pageerror', error => errors.push(error.message));
    viewer.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
      if (Buffer.isBuffer(payload)) headers.push(JSON.parse(payload.subarray(4, 4 + payload.readUInt32BE(0)).toString()));
    }));
    await viewer.goto(tab.url);
    await expect(viewer.locator('canvas')).toBeVisible();
    const original = await target.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    await viewer.setViewportSize({ width: 700, height: 800 });
    expect(await target.evaluate(() => innerWidth)).toBe(original.width);
    expect(await target.evaluate(() => innerHeight)).not.toBe(800);
    expect((await cli('--resolution', 'invalid')).code).not.toBe(0);
    expect((await apiCall(bridge.baseUrl, bridge.token, 'share.links', { tabId, resolution: 'invalid' })).body.success).toBe(false);
    expect((await cli('--resolution-target', 'browser')).code).not.toBe(0);
    expect((await cli('--resolution', 'client', '--resolution-target', 'invalid')).code).not.toBe(0);
    expect((await apiCall(bridge.baseUrl, bridge.token, 'share.links', { tabId, resolution: 'client', resolutionTarget: 'invalid' })).body.success).toBe(false);
    const worker = source.serviceWorkers()[0];
    const zoom = (factor: number) => worker.evaluate(({ tabId, factor }) =>
      (globalThis as any).chrome.tabs.setZoom(tabId, factor), { tabId, factor });
    const sourceSize = () => target.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const canvas = viewer.locator('canvas');
    let clicks = 0;
    async function clickTarget(surface: Locator) {
      // Locate the target in the decoded video independently of the source CSS and frame headers.
      const center = await surface.evaluate((c: HTMLCanvasElement) => {
        const { width, height } = c;
        const pixels = c.getContext('2d')!.getImageData(0, 0, width, height).data;
        let left = width, right = 0, top = height, bottom = 0;
        for (let y = Math.floor(height / 2); y < height; y++) {
          for (let x = Math.floor(width / 2); x < width; x++) {
            const i = (y * width + x) * 4;
            if (pixels[i] < 160 || pixels[i + 1] > 90 || pixels[i + 2] < 150) continue;
            left = Math.min(left, x); right = Math.max(right, x);
            top = Math.min(top, y); bottom = Math.max(bottom, y);
          }
        }
        if (right <= left || bottom <= top) throw new Error('Missing target');
        return { x: (left + right + 1) / (2 * width), y: (top + bottom + 1) / (2 * height) };
      });
      const box = (await surface.boundingBox())!;
      const remote = (await target.locator('#hit').boundingBox())!;
      await viewer.mouse.click(box.x + center.x * box.width, box.y + center.y * box.height);
      await expect(target.locator('#result')).toHaveText(`Clicks: ${++clicks}`);
      const actual = JSON.parse((await target.locator('body').getAttribute('data-click'))!);
      expect(Math.abs(actual.x - remote.x - remote.width / 2)).toBeLessThanOrEqual(2);
      expect(Math.abs(actual.y - remote.y - remote.height / 2)).toBeLessThanOrEqual(2);
      if (process.env.BB_RESOLUTION_DEMO) await viewer.waitForTimeout(800);
    }
    const waitForSize = async (surface: Locator, size: { width: number; height: number }) => {
      await expect.poll(sourceSize).toEqual(size);
      await expect.poll(() => target.evaluate(() => devicePixelRatio)).toBeCloseTo(2, 5);
      await expect.poll(() => surface.evaluate((c: HTMLCanvasElement) => ({ width: c.width, height: c.height })))
        .toEqual({ width: size.width * 2, height: size.height * 2 });
    };
    await zoom(1.25);
    await expect.poll(() => target.evaluate(() => innerWidth)).toBeLessThan(original.width);
    await expect.poll(() => viewer.evaluate('frame?.width')).toBe((await sourceSize()).width);
    await clickTarget(canvas);
    const native = await worker.evaluate(async id => {
      const { windows, tabs } = (globalThis as any).chrome;
      return windows.get((await tabs.get(id)).windowId);
    }, tabId);
    for (const height of [native.height + 80, native.height]) {
      const before = await sourceSize();
      await worker.evaluate(({ id, height }) => (globalThis as any).chrome.windows.update(id, { height }),
        { id: native.id, height });
      await expect.poll(async () => (await sourceSize()).height).not.toBe(before.height);
      const current = await sourceSize();
      await expect.poll(() => viewer.evaluate('frame?.height')).toBe(current.height);
      await clickTarget(canvas);
    }
    const resized = await cli('--resolution', 'client');
    expect(resized.code, resized.stderr).toBe(0);
    expect(JSON.parse(resized.stdout).links).toEqual({ tab: { ...tab, resolution: 'client' }, active, browser: browserLink });
    for (const size of [{ width: 900, height: 650 }, { width: 480, height: 800 }, { width: 641, height: 479 }, { width: 1100, height: 720 }]) {
      await viewer.setViewportSize(size);
      await waitForSize(canvas, size);
      await clickTarget(canvas);
    }
    for (const factor of [0.8, 1.5, 1]) {
      const previous = headers.at(-1).geometry;
      await zoom(factor);
      await expect.poll(() => headers.at(-1).geometry).not.toBe(previous);
      await expect.poll(() => viewer.evaluate('frame?.geometry')).toBe(headers.at(-1).geometry);
      await waitForSize(canvas, { width: 1100, height: 720 });
      await clickTarget(canvas);
      await target.evaluate((factor) => { document.body.style.background = factor === 1.5 ? '#20dd20' : '#dd2020'; }, factor);
      await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => {
        const pixel = c.getContext('2d')!.getImageData(10, 10, 1, 1).data;
        return Math.abs(pixel[1] - pixel[0]) > 100 ? Math.sign(pixel[1] - pixel[0]) : 0;
      })).toBe(factor === 1.5 ? 1 : -1);
    }
    await target.evaluate(() => { document.body.style.background = '#182338'; });
    const saved = await cli();
    expect(JSON.parse(saved.stdout).links).toEqual(JSON.parse(resized.stdout).links);
    expect((await (await fetch(tab.url + 'status')).json()).resolution).toBe('client');
    await viewer.setViewportSize({ width: 800, height: 600 });
    await viewer.setViewportSize({ width: 1100, height: 720 });
    await expect.poll(() => target.evaluate(() => innerWidth)).toBe(1100);
    await viewer.reload();
    await expect(viewer.locator('canvas')).toBeVisible();
    await expect.poll(() => viewer.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width)).toBe(2200);
    const browserMode = await cli('--resolution', 'client', '--resolution-target', 'browser');
    expect(JSON.parse(browserMode.stdout).links).toMatchObject({ active, browser: { ...browserLink, resolution: 'client' } });
    await viewer.goto(browserLink.url);
    await viewer.locator(`[data-id="${tabId}"]`).click();
    await expect.poll(async () => {
      const area = await viewer.locator('main').boundingBox();
      return { remote: await target.evaluate(() => innerWidth), viewer: Math.round(area!.width) };
    }).toEqual({ remote: 856, viewer: 856 });
    await viewer.locator('#collapse').click();
    await expect.poll(() => target.evaluate(() => innerWidth)).toBe(1042);
    await viewer.locator('#collapse').click();
    await viewer.locator('#layout').click();
    await expect.poll(async () => {
      const area = await viewer.locator('main').boundingBox();
      return await target.evaluate(() => innerHeight) === Math.round(area!.height);
    }).toBe(true);
    const start = await runCli(['share', 'start', '--resolution', 'client', '--resolution-target', 'active'], stateEnv(bridge.stateDir));
    expect(JSON.parse(start.stdout).links.active).toEqual({ ...active, resolution: 'client' });
    await viewer.goto(active.url);
    await expect(viewer.locator('canvas')).toBeVisible();
    await expect.poll(() => target.evaluate(() => ({ width: innerWidth, height: innerHeight }))).toEqual({ width: 1100, height: 720 });
    expect((await cli('--resolution', 'server')).code).toBe(0);
    expect(await (await fetch(active.url + 'status')).json()).toMatchObject({ resolution: 'client', connected: true });
    expect(await (await fetch(browserLink.url + 'status')).json()).toMatchObject({ resolution: 'client' });
    await viewer.setViewportSize({ width: 920, height: 630 });
    await waitForSize(canvas, { width: 920, height: 630 });
    const reset = await cli('--resolution', 'server', '--resolution-target', 'active');
    expect(JSON.parse(reset.stdout).links).toEqual({ tab, active, browser: { ...browserLink, resolution: 'client' } });
    await expect.poll(() => target.evaluate(() => innerWidth)).toBe(original.width);
    await expect.poll(() => headers.at(-1)?.viewportRevision).toBeUndefined();
    const all = await cli('--resolution', 'client', '--resolution-target', 'all');
    expect(JSON.parse(all.stdout).links).toEqual({
      tab: { ...tab, resolution: 'client' }, active: { ...active, resolution: 'client' }, browser: { ...browserLink, resolution: 'client' },
    });
    await waitForSize(canvas, { width: 920, height: 630 });
    await viewer.setViewportSize({ width: 1100, height: 720 });
    const appOrigin = new URL(target.url()).origin;
    expect((await cli('--embed-origin', 'https://*.example.com')).code).not.toBe(0);
    expect((await cli('--embed-origin', appOrigin)).code).toBe(0);
    expect((await apiCall(bridge.baseUrl, bridge.token, 'share.links', { tabId, embedOrigins: ['https://*'] })).body.success).toBe(false);
    expect((await fetch(tab.url)).headers.get('content-security-policy')).toContain('frame-ancestors ' + appOrigin);
    embedUrl = tab.url;
    await viewer.goto(appOrigin + '/app');
    const embedded = viewer.frameLocator('#remote');
    await expect(embedded.locator('#status')).toHaveText('等待连接');
    expect((await (await fetch(tab.url + 'status')).json()).connected).toBe(false);
    await zoom(1.25);
    for (const size of [{ width: 760, height: 620 }, { width: 480, height: 660 }, { width: 480, height: 530 }]) {
      await viewer.locator('#remote').evaluate((el, size) => { el.style.width = size.width + 'px'; el.style.height = size.height + 'px'; }, size);
      await waitForSize(embedded.locator('canvas'), size);
      await clickTarget(embedded.locator('canvas'));
    }
    expect((await cli('--clear-embed-origins')).code).toBe(0);
    expect((await fetch(tab.url)).headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    await viewer.reload();
    expect(viewer.frames().some(f => f.url() === tab.url)).toBe(false);
    await viewer.close();
    await expect.poll(async () => (await (await fetch(tab.url + 'status')).json()).capturing).toBe(false);
    await expect.poll(() => target.evaluate(() => devicePixelRatio)).toBeCloseTo(nativeOriginal.deviceScaleFactor * 1.25, 5);
    expect(await worker.evaluate(id => (globalThis as any).chrome.tabs.getZoom(id), tabId)).toBeCloseTo(1.25);
    await zoom(1);
    await expect.poll(() => target.evaluate(() => innerWidth)).toBe(nativeOriginal.width);
    expect(await target.evaluate(() => devicePixelRatio)).toBe(nativeOriginal.deviceScaleFactor);
    expect(errors).toEqual([]);
  } finally {
    await viewers.close();
    await source.close();
    stopServer(bridge);
    await new Promise<void>(resolve => site.close(() => resolve()));
  }
});
