import { type Command, Option } from 'commander';
import { getBridgeUrl, request } from './client.js';

export function registerShareCommands(program: Command) {
  const shareCmd = program.command('share').description('View and control a tab in an adaptive browser Canvas');

  for (const action of ['start', 'links']) {
    const command = shareCmd.command(action)
      .description(action === 'start' ? 'Start sharing with all three viewer modes' : 'Get fixed-tab, active-tab and browser-viewer links');
    if (action === 'links') command.option('-t, --tab <id>', 'Fixed-tab link target (default: current tab)', Number);
    command
      .option('--client <id>', 'Fixed extension client ID (default: active client)')
      .addOption(new Option('--resolution <mode>', 'Set viewport authority for the fixed tab by default').choices(['server', 'client']))
      .addOption(new Option('--resolution-target <link>', 'Choose which link to update with --resolution (default: tab)').choices(['tab', 'active', 'browser', 'all']))
      .option('--embed-origin <origins...>', 'Allow iframe embedding by these exact HTTP(S) origins (saved per share)')
      .option('--clear-embed-origins', 'Remove saved iframe embedding origins')
      .option('--media-origin <origin>', 'Enable optional media for one trusted HTTPS or localhost origin (saved per share)')
      .option('--clear-media-origin', 'Disable media on these shares')
      .option('--username <name>', 'HTTP login username (required for non-local listeners)')
      .option('--password-env <variable>', 'Environment variable holding the login password', 'BROWSER_BRIDGE_SHARE_PASSWORD')
      .addHelpText('after', '\nOpen or bookmark the printed permanent URL; no fragment or saved browser credentials are required.\nSupports click, drag, scroll, direct typing and IME input.\nRequires WebCodecs VP8, the updated extension, and a localhost or HTTPS viewer.\nReturns three links: fixed current tab, follow active tab, and selectable browser tabs.\nStable URLs survive service restarts on the Bridge port; definitions survive server restarts.\nOther CLI commands can run during sharing without --keep-attached.\nExamples:\n  browser-bridge-cli share start\n  browser-bridge-cli share links --tab 123\n  browser-bridge-cli share status \'http://127.0.0.1:52853/share/HASH/\'\n  browser-bridge-cli share stop \'http://127.0.0.1:52853/share/HASH/\'')
      .action(async opts => {
        if (opts.resolutionTarget && !opts.resolution) throw new Error('--resolution-target requires --resolution');
        if (opts.clearEmbedOrigins && opts.embedOrigin) throw new Error('Use --embed-origin or --clear-embed-origins');
        if (opts.clearMediaOrigin && opts.mediaOrigin !== undefined) throw new Error('Use --media-origin or --clear-media-origin');
        const password = process.env[opts.passwordEnv];
        if (opts.username && !password) throw new Error('Missing password environment variable');
        if (opts.tab !== undefined && (!Number.isSafeInteger(opts.tab) || opts.tab < 0)) throw new Error('Invalid tab ID');
        const clients = await request('client.list', {}, undefined, AbortSignal.timeout(35000)) as Array<{
          id: string; paired: boolean; active: boolean; shareResolutionTarget?: boolean;
        }>;
        const client = clients.find(c => c.paired && (opts.client ? c.id === opts.client : c.active));
        if (!client) throw new Error('No matching connected extension client');
        if (opts.resolution && opts.resolutionTarget !== 'all' && !client.shareResolutionTarget) {
          throw new Error('Update and restart the Bridge server before changing resolution for a single share');
        }
        const session = await request('share.' + action, {
          tabId: opts.tab, resolution: opts.resolution, resolutionTarget: opts.resolutionTarget,
          mediaOrigin: opts.clearMediaOrigin ? null : opts.mediaOrigin,
          embedOrigins: opts.clearEmbedOrigins ? [] : opts.embedOrigin,
          username: opts.username, password: opts.username ? password : undefined,
        }, client.id, AbortSignal.timeout(35000)) as { clientId: string; links: Record<string, { path: string }> };
        const base = getBridgeUrl();
        const links = Object.fromEntries(Object.entries(session.links).map(([mode, link]) =>
          [mode, { ...link, url: new URL(link.path, base).href }]));
        console.log(JSON.stringify({ clientId: session.clientId, links }, null, 2));
      });
  }

  for (const action of ['status', 'stop']) {
    shareCmd.command(`${action} <url>`)
      .description(`${action === 'status' ? 'Inspect' : 'Stop'} a share using its complete viewer URL`)
      .option('--username <name>', 'HTTP login username')
      .option('--password-env <variable>', 'Environment variable holding the login password', 'BROWSER_BRIDGE_SHARE_PASSWORD')
      .action(async (value: string, opts) => {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || !/^\/share\/[a-f0-9]{24}\/$/.test(url.pathname)) throw new Error('Use the complete share URL');
        const password = process.env[opts.passwordEnv];
        if (opts.username && !password) throw new Error('Missing password environment variable');
        url.hash = ''; url.pathname += action; url.search = '';
        const headers: Record<string, string> = {};
        if (opts.username) headers.Authorization = 'Basic ' + Buffer.from(opts.username + ':' + password).toString('base64');
        const res = await fetch(url, { method: action === 'stop' ? 'POST' : 'GET', headers, signal: AbortSignal.timeout(action === 'stop' ? 45000 : 10000), redirect: 'error' });
        if (!res.ok) throw new Error(`Share ${action} failed: HTTP ${res.status}`);
        console.log(JSON.stringify(await res.json(), null, 2));
      });
  }
}
