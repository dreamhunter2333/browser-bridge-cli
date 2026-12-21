import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { readPackageVersion } from './client.js';
import { clickPage, fillPage, scrollPage, sendInputPair, snapshotPage, waitPage, type Target } from './page.js';

type Browser = Omit<Target, 'tabId'>;
const version = readPackageVersion();
const tabId = z.int().nonnegative().describe('Tab ID from browser_tabs');
const tab = { tabId: tabId.optional().describe('Defaults to the active tab') };
const selector = z.string().min(1).describe('Snapshot ref such as @42, CSS, text=Save or role=button[name="Save"]');
const url = z.url({ protocol: /^https?$/ });
const sessions = new Map<string, { transport: SSEServerTransport; authorization: string }>();

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value ?? { ok: true }) }] };
}

function createMcpServer(browser: () => Browser) {
  const server = new McpServer({ name: 'browser-bridge-cli', version });
  async function page(id: number | undefined, action: (target: Target) => Promise<unknown>) {
    const { send, clientId } = browser();
    const tabId = id ?? (await send('tabs.current') as { id: number }).id;
    try {
      return text(await action({ send, clientId, tabId }));
    } finally {
      await send('cdp.detach', { tabId }).catch(() => {});
    }
  }

  server.registerTool('browser_tabs', {
    description: 'List tabs in the selected paired browser.', inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => text(await browser().send('tabs.list')));
  server.registerTool('browser_open', {
    description: 'Open an HTTP(S) page in a new tab.', inputSchema: { url },
  }, async ({ url }) => text(await browser().send('tabs.create', { url })));
  server.registerTool('browser_navigate', {
    description: 'Navigate an existing tab to an HTTP(S) URL.', inputSchema: { ...tab, url },
  }, async args => text(await browser().send('navigate', args)));
  server.registerTool('browser_activate_tab', {
    description: 'Activate a tab by ID.', inputSchema: { tabId },
  }, async args => text(await browser().send('tabs.activate', args)));
  server.registerTool('browser_close_tab', {
    description: 'Close a tab by ID.', inputSchema: { tabId }, annotations: { destructiveHint: true },
  }, async args => text(await browser().send('tabs.close', args)));
  server.registerTool('browser_snapshot', {
    description: 'Read accessibility nodes and element refs. Refresh after navigation or page changes.',
    inputSchema: { ...tab, offset: z.int().nonnegative().default(0), limit: z.int().min(1).max(1000).default(200) },
    annotations: { readOnlyHint: true },
  }, ({ tabId, offset, limit }) => page(tabId, async target => {
    const nodes = await snapshotPage(target);
    return { total: nodes.length, offset, nodes: nodes.slice(offset, offset + limit).map(({ ref, role, name, value }: any) => ({ ref, role, name, value })) };
  }));
  server.registerTool('browser_screenshot', {
    description: 'Capture the visible viewport as PNG.', inputSchema: tab, annotations: { readOnlyHint: true },
  }, async ({ tabId }) => {
    const { data } = await browser().send('cdp', { tabId, method: 'Page.captureScreenshot', params: { format: 'png' } }) as { data: string };
    return { content: [{ type: 'image', mimeType: 'image/png', data }] };
  });
  server.registerTool('browser_click', {
    description: 'Click one visible element.', inputSchema: { ...tab, selector },
  }, ({ tabId, selector }) => page(tabId, target => clickPage(target, selector)));
  server.registerTool('browser_fill', {
    description: 'Replace the contents of an editable field. Empty text clears it.', inputSchema: { ...tab, selector, text: z.string() },
  }, ({ tabId, selector, text }) => page(tabId, target => fillPage(target, selector, text)));
  server.registerTool('browser_wait_for', {
    description: 'Wait for an element to become visible or hidden.',
    inputSchema: { ...tab, selector, state: z.enum(['visible', 'hidden']).default('visible'), timeout: z.int().min(0).max(30000).default(10000).describe('Milliseconds') },
  }, args => page(args.tabId, target => waitPage(target, args.selector, args)));
  server.registerTool('browser_press', {
    description: 'Press a key in the focused element.', inputSchema: { ...tab, key: z.enum(['Enter', 'Tab', 'Escape', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) },
  }, ({ tabId, key }) => page(tabId, target => {
    const codes = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };
    const event = { key, code: key, windowsVirtualKeyCode: codes[key] };
    return sendInputPair(target, 'Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' }, { ...event, type: 'keyUp' });
  }));
  server.registerTool('browser_scroll', {
    description: 'Scroll vertically in CSS pixels. Negative values scroll up.', inputSchema: { ...tab, deltaY: z.number() },
  }, ({ tabId, deltaY }) => page(tabId, target => scrollPage(target, 0, deltaY)));
  return server;
}

export async function handleMcp(req: IncomingMessage, res: ServerResponse, browser: () => Browser) {
  const { pathname, searchParams } = new URL(req.url!, 'http://localhost');
  if (pathname === '/messages') {
    if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
    const session = sessions.get(searchParams.get('sessionId') ?? '');
    if (!session || session.authorization !== req.headers.authorization) return res.writeHead(404).end();
    return session.transport.handlePostMessage(req, res);
  }
  if (pathname === '/sse') {
    if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
    const transport = new SSEServerTransport('/messages', res);
    sessions.set(transport.sessionId, { transport, authorization: req.headers.authorization! });
    res.once('close', () => sessions.delete(transport.sessionId));
    return createMcpServer(browser).connect(transport);
  }
  if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
  const server = createMcpServer(browser);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once('close', () => { void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res);
}
