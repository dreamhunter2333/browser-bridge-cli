import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { apiCall, generateCode, getExtensionPopup, launchBrowserWithExtension, runCli, startServer, stateEnv, stopServer } from './helpers';

test('CLI resolution modes adapt video, preserve clicks, switch live and restore source viewports', async ({ browser }) => {
  test.setTimeout(120000);
  const bridge = await startServer();
  let embedUrl = '';
  const source = await launchBrowserWithExtension(`ws://127.0.0.1:${bridge.port}/ext`, { viewport: null });
  const site = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/app') { res.end(`<body style="margin:0;background:#111;color:#ddd;display:flex;font:18px system-ui"><aside style="width:240px;padding:24px;box-sizing:border-box"><h2>Host APP</h2><p>Remote browser panel</p><p>Client resolution follows the panel.</p></aside><iframe id="remote" src="${embedUrl}" style="border:0;width:760px;height:620px"></iframe></body>`); return; }
    res.end(`<body style="margin:0;background:#182338;color:#e6e9ef;font:24px system-ui"><main style="padding:40px"><h1>Client resolution sync</h1><p id="size"></p><p>Resize the viewer, then click the bottom-right button.</p><p id="result">Clicks: 0</p></main><button id="hit" style="position:fixed;right:24px;bottom:24px;width:180px;height:64px;background:#2563eb;color:white;border:0;border-radius:8px;font:20px system-ui">Click target</button><script>function size(){document.querySelector('#size').textContent=innerWidth+' × '+innerHeight+' CSS pixels · DPR '+devicePixelRatio}onresize=size;size();setInterval(size,250);let count=0;document.querySelector('#hit').onclick=e=>{document.querySelector('#result').textContent='Clicks: '+(++count);document.body.dataset.click=JSON.stringify({x:e.clientX,y:e.clientY})}</script>`);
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
    expect((await cli('--resolution', 'client')).code).toBe(0);
    let clicks = 0;
    for (const size of [{ width: 900, height: 650 }, { width: 480, height: 800 }, { width: 641, height: 479 }, { width: 1100, height: 720 }]) {
      await viewer.setViewportSize(size);
      await expect.poll(() => target.evaluate(() => ({ width: innerWidth, height: innerHeight }))).toEqual(size);
      await expect.poll(() => target.evaluate(() => devicePixelRatio)).toBe(2);
      await expect.poll(() => viewer.locator('canvas').evaluate((canvas: HTMLCanvasElement) => ({ width: canvas.width, height: canvas.height }))).toEqual({ width: size.width * 2, height: size.height * 2 });
      await expect.poll(() => viewer.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
        const pixel = canvas.getContext('2d')!.getImageData(canvas.width - 100, canvas.height - 100, 1, 1).data;
        return pixel[2] > 150 && pixel[0] < 100;
      })).toBe(true);
      const box = await viewer.locator('canvas').boundingBox();
      const remote = await target.locator('#hit').boundingBox();
      const x = box!.x + (remote!.x + remote!.width / 2) / size.width * box!.width;
      const y = box!.y + (remote!.y + remote!.height / 2) / size.height * box!.height;
      await viewer.mouse.click(x, y);
      await expect(target.locator('#result')).toHaveText(`Clicks: ${++clicks}`);
      if (process.env.BB_RESOLUTION_DEMO) await viewer.waitForTimeout(800);
      const actual = JSON.parse((await target.locator('body').getAttribute('data-click'))!);
      expect(Math.abs(actual.x - remote!.x - remote!.width / 2)).toBeLessThanOrEqual(2);
      expect(Math.abs(actual.y - remote!.y - remote!.height / 2)).toBeLessThanOrEqual(2);
    }
    const saved = await cli();
    expect(JSON.parse(saved.stdout).links.tab.resolution).toBe('client');
    expect((await (await fetch(tab.url + 'status')).json()).resolution).toBe('client');
    await viewer.setViewportSize({ width: 800, height: 600 });
    await viewer.setViewportSize({ width: 1100, height: 720 });
    await expect.poll(() => target.evaluate(() => innerWidth)).toBe(1100);
    await viewer.reload();
    await expect(viewer.locator('canvas')).toBeVisible();
    await expect.poll(() => viewer.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width)).toBe(2200);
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
    await viewer.goto(active.url);
    await expect(viewer.locator('canvas')).toBeVisible();
    await expect.poll(() => target.evaluate(() => ({ width: innerWidth, height: innerHeight }))).toEqual({ width: 1100, height: 720 });
    expect((await cli('--resolution', 'server')).code).toBe(0);
    await expect.poll(() => target.evaluate(() => innerWidth)).toBe(original.width);
    await expect.poll(() => headers.at(-1)?.viewportRevision).toBeUndefined();
    expect((await cli('--resolution', 'client')).code).toBe(0);
    await expect.poll(() => target.evaluate(() => innerWidth)).toBe(1100);
    const appOrigin = new URL(target.url()).origin;
    expect((await cli('--embed-origin', appOrigin)).code).toBe(0);
    expect((await fetch(tab.url)).headers.get('content-security-policy')).toContain('frame-ancestors ' + appOrigin);
    embedUrl = tab.url;
    await viewer.goto(appOrigin + '/app');
    const embedded = viewer.frameLocator('#remote');
    await expect(embedded.locator('canvas')).toBeVisible();
    for (const size of [{ width: 760, height: 620 }, { width: 480, height: 660 }]) {
      await viewer.locator('#remote').evaluate((el, size) => { el.style.width = size.width + 'px'; el.style.height = size.height + 'px'; }, size);
      await expect.poll(() => target.evaluate(() => ({ width: innerWidth, height: innerHeight }))).toEqual(size);
      await expect.poll(() => target.evaluate(() => devicePixelRatio)).toBe(2);
      await expect.poll(() => embedded.locator('canvas').evaluate((c: HTMLCanvasElement) => ({ width: c.width, height: c.height }))).toEqual({ width: size.width * 2, height: size.height * 2 });
      const box = await embedded.locator('canvas').boundingBox();
      const remote = await target.locator('#hit').boundingBox();
      await viewer.mouse.click(box!.x + (remote!.x + 90) / size.width * box!.width, box!.y + (remote!.y + 32) / size.height * box!.height);
      await expect(target.locator('#result')).toHaveText(`Clicks: ${++clicks}`);
      if (process.env.BB_RESOLUTION_DEMO) await viewer.waitForTimeout(1000);
    }
    expect((await cli('--clear-embed-origins')).code).toBe(0);
    expect((await fetch(tab.url)).headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    await viewer.close();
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
