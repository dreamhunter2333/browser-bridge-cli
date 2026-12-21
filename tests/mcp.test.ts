import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { apiCall, generateCode, getExtensionPopup, launchBrowserWithExtension, runCli, startServer, stateEnv, stopServer } from './helpers';

test('MCP requires its own bearer on every route, rejects foreign origins and supports rotation', async () => {
  const bridge = await startServer();
  try {
    const token = async (...args: string[]) => {
      const result = await runCli(['server', 'mcp-token', ...args], stateEnv(bridge.stateDir));
      expect(result.code, result.stderr).toBe(0);
      return result.stdout.trim();
    };
    const first = await token();
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(await token()).toBe(first);
    expect((await apiCall(bridge.baseUrl, first, 'pair.request')).status).toBe(403);
    for (const path of ['/mcp', '/sse', '/messages?sessionId=missing']) {
      const endpoint = bridge.baseUrl + path;
      const method = path === '/sse' ? 'GET' : 'POST';
      for (const authorization of ['', 'Bearer ' + bridge.token, 'Bearer ' + '0'.repeat(64)]) {
        expect((await fetch(endpoint, { method, headers: { authorization } })).status).toBe(401);
      }
      const headers = { authorization: 'Bearer ' + first, origin: 'https://example.org' };
      expect((await fetch(endpoint, { method, headers })).status).toBe(403);
    }
    const response = await fetch(bridge.baseUrl + '/sse', { headers: { authorization: 'Bearer ' + first } });
    const reader = response.body!.getReader();
    const endpoint = new TextDecoder().decode((await reader.read()).value).match(/data: (\S+)/)![1];
    const next = await token('--rotate');
    expect(next).not.toBe(first);
    for (const [key, status] of [[first, 401], [next, 404]] as const) {
      const post = await fetch(bridge.baseUrl + endpoint, { method: 'POST', headers: { authorization: 'Bearer ' + key } });
      expect(post.status).toBe(status);
    }
    await reader.cancel();
    expect((await fetch(bridge.baseUrl + '/mcp', { headers: { authorization: 'Bearer ' + next } })).status).toBe(405);
  } finally {
    stopServer(bridge);
  }
});

test('Streamable HTTP and SSE control the same paired browser via MCP', async () => {
  const bridge = await startServer();
  const ws = 'ws://127.0.0.1:' + bridge.port + '/ext';
  const context = await launchBrowserWithExtension(ws);
  const http = new Client({ name: 'http-test', version: '1' });
  const sse = new Client({ name: 'sse-test', version: '1' });
  try {
    const token = await runCli(['server', 'mcp-token'], stateEnv(bridge.stateDir));
    const options = { requestInit: { headers: { Authorization: 'Bearer ' + token.stdout.trim() } } };
    await http.connect(new StreamableHTTPClientTransport(new URL('/mcp', bridge.baseUrl), options));
    await sse.connect(new SSEClientTransport(new URL('/sse', bridge.baseUrl), options));
    const tools = (await http.listTools()).tools.map(t => t.name);
    expect(tools).toEqual((await sse.listTools()).tools.map(t => t.name));
    expect(tools).toContain('browser_snapshot');
    expect((await http.callTool({ name: 'browser_tabs' })).isError).toBe(true);
    const popup = await getExtensionPopup(context);
    await popup.locator('#urlInput2').fill(ws);
    const code = await generateCode(bridge.baseUrl, bridge.token);
    for (let i = 0; i < 6; i++) await popup.locator('#codeBoxes input').nth(i).fill(code[i]);
    await popup.locator('#pairBtn').click();
    await expect(popup.locator('#statusMain')).toHaveText('Connected');
    await popup.close();
    const page = await context.newPage();
    await page.goto(bridge.baseUrl + '/api/health');
    await page.setContent('<input id="q"><button onclick="this.textContent=document.querySelector(\'#q\').value">Save</button>');
    async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content).slice(0, 180)).toBeFalsy();
      const item = (result.content as any[])[0];
      return item.type === 'text' ? JSON.parse(item.text) : item;
    }
    const tabId = (await call(http, 'browser_tabs')).find((t: any) => t.url === page.url()).id;
    const opened = await call(http, 'browser_open', { url: bridge.baseUrl + '/api/health#new' });
    await call(sse, 'browser_navigate', { tabId: opened.id, url: bridge.baseUrl + '/api/health#other' });
    await call(http, 'browser_activate_tab', { tabId });
    await call(http, 'browser_close_tab', { tabId: opened.id });
    const { nodes } = await call(sse, 'browser_snapshot', { tabId });
    const selector = nodes.find((n: any) => n.role === 'button').ref;
    await call(http, 'browser_fill', { tabId, selector: '#q', text: '已保存' });
    await call(http, 'browser_press', { tabId, key: 'Tab' });
    await expect(page.locator('button')).toBeFocused();
    await call(sse, 'browser_click', { tabId, selector });
    await call(http, 'browser_scroll', { tabId, deltaY: 200 });
    await call(http, 'browser_wait_for', { tabId, selector: 'text=已保存' });
    await expect(page.locator('button')).toHaveText('已保存');
    const image = await call(http, 'browser_screenshot', { tabId });
    expect(image).toMatchObject({ type: 'image', mimeType: 'image/png', data: expect.stringMatching(/^iVBOR/) });
    expect((await http.callTool({ name: 'browser_navigate', arguments: { url: 'file:///tmp/' } })).isError).toBe(true);
  } finally {
    await Promise.all([http.close(), sse.close()]);
    await context.close();
    stopServer(bridge);
  }
});
