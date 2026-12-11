import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apiCall, generateCode, getExtensionPopup, launchBrowserWithExtension, runCli, startServer, stateEnv, stopServer } from './helpers';

test('page CLI covers snapshots, native input, waits, uploads, dialogs, fetch, navigation, drag and downloads', async () => {
  test.setTimeout(120000);
  const bridge = await startServer();
  const source = await launchBrowserWithExtension(`ws://127.0.0.1:${bridge.port}/ext`);
  const folder = mkdtempSync(path.join(os.tmpdir(), 'bridge-page-'));
  const site = createServer((req, res) => {
    if (req.url === '/file') { res.setHeader('Content-Disposition', 'attachment; filename="native.txt"'); res.end('browser-native-download'); return; }
    if (req.url === '/data') { res.setHeader('Content-Type', 'application/octet-stream'); res.end(Buffer.from([0, 255, 1, 2])); return; }
    if (req.url === '/slow') { res.writeHead(200, { 'Content-Length': '10000000', 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="slow.bin"', 'Accept-Ranges': 'bytes', ETag: '"test"' }); res.write('x'.repeat(65536)); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<body><button id="click" onclick="this.textContent='Clicked'">Native button</button><label>Field<input id="field"></label><textarea id="area"></textarea><div id="edit" contenteditable>Old</div><input id="readonly" readonly><select id="select"><option value="a">Alpha</option><option value="b">Beta</option></select><input id="file" type="file" hidden><div id="from" style="position:absolute;top:150px;left:20px;width:100px;height:100px;background:red" onpointerdown="this.setPointerCapture(event.pointerId)" onpointermove="if(event.buttons)this.textContent='Dragged'">Drag</div><div id="to" style="position:absolute;top:150px;left:220px;width:100px;height:100px;background:blue">Target</div></body>`);
  });
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve));
  try {
    const popup = await getExtensionPopup(source);
    await popup.locator('#urlInput2').fill(`ws://127.0.0.1:${bridge.port}/ext`);
    const code = await generateCode(bridge.baseUrl, bridge.token);
    for (let i = 0; i < 6; i++) await popup.locator('#codeBoxes input').nth(i).fill(code[i]);
    await popup.locator('#pairBtn').click(); await expect(popup.locator('#statusMain')).toHaveText('Connected'); await popup.close();
    const page = await source.newPage();
    const base = `http://127.0.0.1:${(site.address() as any).port}`;
    await page.goto(base);
    const tabId = ((await apiCall(bridge.baseUrl, bridge.token, 'tabs.list')).body.data as any[]).find(t => t.url === page.url()).id;
    const cli = (args: string[]) => runCli(['--server', bridge.baseUrl, '--token', bridge.token, ...args, '-t', String(tabId)], stateEnv(bridge.stateDir));
    const ok = async (args: string[]) => { const r = await cli(args); expect(r.code, r.stderr).toBe(0); return JSON.parse(r.stdout); };
    const snapshot = await ok(['snapshot']);
    const button = snapshot.find((n: any) => n.role === 'button' && n.name === 'Native button');
    expect(button.ref).toMatch(/^@\d+$/);
    await ok(['click', button.ref]); await expect(page.locator('#click')).toHaveText('Clicked');
    await ok(['click', 'role=button[name="Clicked"]']);
    await ok(['click', 'text="Clicked"']);
    await ok(['wait', 'xpath=//button[@id="click"]']);
    await page.evaluate(() => {
      const host = document.createElement('section'); document.body.append(host);
      host.attachShadow({ mode: 'open' }).innerHTML = '<button id="shadow" onclick="this.textContent=\'Shadow clicked\'">Shadow action</button><input id="shadow-field">';
    });
    await ok(['click', 'role=button[name="Shadow action"]']);
    await ok(['wait', 'text="Shadow clicked"']);
    await ok(['fill', '#shadow-field', 'shadow text']);
    await expect(page.locator('#shadow-field')).toHaveValue('shadow text');
    await ok(['focus', '#shadow-field']);
    await ok(['focus', '#field']); expect(await page.evaluate(() => document.activeElement?.id)).toBe('field');
    for (const selector of ['#field', '#area', '#edit']) {
      await ok(['fill', selector, 'hello 世界']);
      expect(await page.locator(selector).evaluate((el: any) => el.value ?? el.textContent)).toBe('hello 世界');
      await ok(['fill', selector, '']);
      expect(await page.locator(selector).evaluate((el: any) => el.value ?? el.textContent)).toBe('');
    }
    expect((await cli(['fill', '#readonly', 'no'])).code).not.toBe(0);
    await ok(['select', '#select', 'Beta']); await expect(page.locator('#select')).toHaveValue('b');
    expect((await cli(['select', '#select', 'missing'])).code).not.toBe(0);
    await ok(['wait', '#click']); await ok(['wait', '#missing', '--state', 'detached']);
    expect((await cli(['wait', '#missing', '--timeout', '20'])).code).not.toBe(0);
    await ok(['wait-for', 'document.querySelector("#click").textContent==="Clicked"']);
    await ok(['wait-url', base + '/']); await ok(['wait-load']);
    const file = path.join(folder, 'file.txt'); writeFileSync(file, 'upload');
    await ok(['set-files', '#file', file]);
    expect(await page.locator('#file').evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe('file.txt');
    await ok(['drag', '#from', '#to']); await expect(page.locator('#from')).toHaveText('Dragged');
    await ok(['mouse', 'down', '50', '180', '-k']); await ok(['mouse', 'move', '250', '180', '--buttons', '1', '-k']); await ok(['mouse', 'up', '250', '180']);
    const fetched = path.join(folder, 'data.bin');
    await ok(['fetch', base + '/data', '-o', fetched]); expect(readFileSync(fetched)).toEqual(Buffer.from([0, 255, 1, 2]));
    expect((await ok(['fetch', base])).body).toContain('Native button');
    page.on('dialog', () => {});
    await apiCall(bridge.baseUrl, bridge.token, 'cdp', { tabId, method: 'Page.enable', keepAttached: true });
    const dialog = page.waitForEvent('dialog');
    await page.evaluate(() => { setTimeout(() => { (window as any).answer = prompt('Name'); }, 0); }); await dialog;
    await ok(['dialog', 'accept', '--text', 'native answer']); expect(await page.evaluate(() => (window as any).answer)).toBe('native answer');
    await page.goto(base + '/two'); await ok(['back']); await page.waitForURL(base + '/'); await ok(['forward']); await page.waitForURL(base + '/two');
    const stream: any = (await apiCall(bridge.baseUrl, bridge.token, 'cdp.events', { tabId })).body.data;
    await apiCall(bridge.baseUrl, bridge.token, 'cdp', { tabId, method: 'Page.enable', keepAttached: true });
    await page.goto(base + '/three');
    const events = await ok(['wait-event', 'Page.frameNavigated', '--stream', stream.streamId, '--since', String(stream.cursor)]);
    expect(events.events.some((e: any) => e.method === 'Page.frameNavigated')).toBe(true);
    const download = async (...args: string[]) => {
      const r = await runCli(['--server', bridge.baseUrl, '--token', bridge.token, 'downloads', ...args], stateEnv(bridge.stateDir));
      expect(r.code, r.stderr).toBe(0); return JSON.parse(r.stdout);
    };
    const { id } = await download('start', base + '/file');
    const completed = await download('wait', String(id));
    expect(completed.state).toBe('complete');
    expect(completed.filename).toContain('bb-chrome-');
    expect((await download('list', String(id)))[0].url).toBe(base + '/file');
    const slow = await download('start', base + '/slow');
    await download('pause', String(slow.id)); expect((await download('list', String(slow.id)))[0].paused).toBe(true);
    await download('resume', String(slow.id)); await download('cancel', String(slow.id));
    expect((await download('list', String(slow.id)))[0].state).toBe('interrupted');
    const cancelled = await runCli(['--server', bridge.baseUrl, '--token', bridge.token, 'downloads', 'wait', String(slow.id)], stateEnv(bridge.stateDir));
    expect(cancelled.code).not.toBe(0);
    const windowCommand = async (...args: string[]) => {
      const r = await runCli(['--server', bridge.baseUrl, '--token', bridge.token, 'windows', ...args], stateEnv(bridge.stateDir));
      expect(r.code, r.stderr).toBe(0); return JSON.parse(r.stdout);
    };
    const window = await windowCommand('create', base + '/window', '--width', '900', '--height', '700');
    expect((await windowCommand('list')).some((w: any) => w.id === window.id)).toBe(true);
    await expect.poll(async () => (await windowCommand('get', String(window.id))).tabs[0].url).toBe(base + '/window');
    await windowCommand('update', String(window.id), '--width', '960', '--height', '720');
    expect((await windowCommand('get', String(window.id))).width).toBe(960);
    const settings = await getExtensionPopup(source);
    await settings.evaluate(async () => {
      const chrome = (globalThis as any).chrome;
      await chrome.storage.local.set({ whitelistEnabled: true, whitelist: ['https://allowed.example/*'] });
      await chrome.runtime.sendMessage({ type: 'whitelistUpdated' });
    });
    await expect.poll(async () => (await apiCall(bridge.baseUrl, bridge.token, 'whitelist.get')).body.data).toMatchObject({ whitelistEnabled: true });
    expect((await apiCall(bridge.baseUrl, bridge.token, 'windows.close', { windowId: window.id })).body.success).toBe(false);
    expect((await apiCall(bridge.baseUrl, bridge.token, 'windows.update', { windowId: window.id, properties: { width: 800 } })).body.success).toBe(false);
    expect((await apiCall(bridge.baseUrl, bridge.token, 'downloads.start', { url: base + '/file' })).body.success).toBe(false);
    await settings.evaluate(async () => {
      const chrome = (globalThis as any).chrome;
      await chrome.storage.local.set({ whitelistEnabled: false });
      await chrome.runtime.sendMessage({ type: 'whitelistUpdated' });
    });
    await settings.close();
    await windowCommand('close', String(window.id));
    expect((await windowCommand('list')).some((w: any) => w.id === window.id)).toBe(false);
  } finally {
    await source.close(); stopServer(bridge); site.closeAllConnections();
    await new Promise<void>(resolve => site.close(() => resolve())); rmSync(folder, { recursive: true, force: true });
  }
});
