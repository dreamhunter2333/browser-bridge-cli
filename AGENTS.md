# AGENTS.md

## Project

Browser Bridge CLI controls an already-open Chrome/Edge browser from a CLI through a paired Manifest V3 extension.

Core topology:

```text
CLI (TypeScript) --HTTP + X-Browser-Bridge token--> Bridge Server (:52853)
Bridge Server --WebSocket /ext--> Extension service worker
Extension --chrome.debugger / tabs APIs--> Browser tabs
```

## Commands

```bash
# Development
bun run dev -- <command>             # Run CLI from src/cli.ts
bun run dev:server                   # Run bridge server from src/server.ts
bun run build                        # Bundle src/cli.ts and src/server.ts to dist/
bun run test                         # Run Playwright e2e tests

# Production after npm install -g
browser-bridge-cli server start
browser-bridge-cli <command>

# Release tags (choose the component being published)
git tag vX.Y.Z                       # CLI and Bridge server
git tag extension-vX.Y.Z             # Extension ZIP
```

## Important Files

- `src/cli.ts` — Commander CLI and browser command implementations.
- `src/page.ts` — accessibility snapshots, form actions, waits, downloads and windows.
- `src/groups.ts` — tab group commands, browser pinning, metadata and membership.
- `src/client.ts` — CLI config resolution, local server auto-start, HTTP request helpers.
- `src/server.ts` — HTTP API, WebSocket broker, pairing, auth, active client routing.
- `src/mcp.ts` / `src/mcp-token.ts` — MCP tools, HTTP and legacy SSE transports, dedicated bearer authentication.
- `src/share-cli.ts` / `src/share.ts` / `src/share-view.ts` — share commands, live sessions and viewer.
- `src/share-access.ts` / `src/share-geometry.ts` — share authentication, embedding rules and input coordinates.
- `extension/capture.js` — zoom compensation, viewport emulation and frame capture.
- `extension/background.js` — MV3 service worker, WebSocket client, Chrome APIs and CDP dispatch.
- `extension/popup.html` / `extension/popup.js` — popup UI for enable/disable, pairing, whitelist, settings.
- `extension/video.html` / `extension/video.js` — offscreen VP8 encoding.
- `tests/e2e.test.ts` / `tests/helpers.ts` — Playwright tests for server, extension, CLI, screenshots.
- `skills/browser-bridge-cli/SKILL.md` — installable Browser Bridge CLI agent skill.
- `skills/browser-bridge-cli-skill-generator/SKILL.md` — skill for creating website workflow skills backed by Browser Bridge CLI.
- `docs/browser-bridge-intro.png` — README/Chrome Web Store product image.
- `docs/browser-bridge-icon.png` — source product icon used to derive extension icons.
- `docs/README.md` — bilingual documentation index; README files are user guides, with technical details in topic guides.

## CLI Surface

Primary browser commands:

- `info`, `tabs`, `tab`, `activate`, `new-tab`, `close-tab`
- `groups list|get|create|update|delete|move|add-tabs|remove-tabs`
- `click`, `hover`, `move`, `scroll`, `type`, `press`
- `eval`, `eval-file`, `query`, `cdp`, `cdp-events`, `detach`
- `navigate`, `reload`, `screenshot`, `pdf`, `network`, `cookies`
- `share start|links|status|stop`
- `pair`, `unpair`, `disable`, `whitelist`, `clients`, `switch`

Management commands:

- `server start|stop|status|gen-pair|mcp-token|install-service`
- `config get|set|reset`

CLI config precedence is explicit flags, environment variables, saved config, then local server state.

## State And Auth

State lives under `~/.browser-bridge/`:

- `state.json` — server token, host, port.
- `token` — server token for quick local reads.
- `mcp-token` — MCP-only bearer, created by `server mcp-token` and replaced with `--rotate`.
- `tokens.json` — extension/CLI client tokens keyed by client name.
- `config.json` — CLI persistent config (`server`, `token`, `name`).
- `server.pid` — local server PID.
- `shares.json` — persistent sharing definitions and login settings.

Auth model:

1. Server owns a master token used by local/admin CLI calls.
2. `pair.request` creates a one-time 6-digit code with 5 minute TTL.
3. Extension or remote CLI submits the code and receives a client UUID token.
4. All CLI HTTP calls authenticate with `X-Browser-Bridge`.
5. Client tokens can execute browser commands; only the server token can generate pairing codes.

MCP requires its own bearer token on `/mcp`, `/sse` and `/messages`, including loopback. Keep MCP credentials separate from CLI and extension tokens.

## Architecture Notes

- The bridge supports multiple extension clients and one active client. `clients` lists them; `switch <clientId>` changes the active target.
- Browser actions are routed through the extension over WebSocket. Request IDs are namespaced by client ID and time out after 30 seconds.
- JS execution and most advanced actions use CDP via `chrome.debugger`, not `chrome.scripting.executeScript`, so page CSP is bypassed.
- CDP commands default to auto-detach after each command to avoid a persistent Chrome debugger warning bar.
- Screenshots use `Page.captureScreenshot`; long screenshots stitch viewport captures with PNG row copying.
- The extension uses `chrome.alarms` for keepalive and reconnect because MV3 service workers do not reliably survive `setTimeout`.
- Whitelist enforcement applies to configured tab/page actions and all tabs affected by group mutations. Metadata listing, network/cookie retrieval and `ping` are intentionally unrestricted.
- `bun build` bundles all dependencies into single JS files for npm distribution.

## Extension Notes

- Manifest: `extension/manifest.json`.
- Required permissions: `tabs`, `tabGroups`, `debugger`, `storage`, `alarms`, `offscreen`, `downloads`.
- Popup state is stored in `chrome.storage.local`.
- The extension auto-disables after idle timeout or too many consecutive command failures.
- Chrome Web Store uploads should use the extension zip asset from the GitHub Release. Do not upload CRX unless intentionally using Verified CRX Uploads.
- The extension version in `extension/manifest.json` is independent of the CLI version in `package.json`.

## Testing Notes

- Use `bun run test` for the full Playwright suite.
- Tests isolate CLI/server state by overriding HOME/USERPROFILE through helpers in `tests/helpers.ts`.
- `launchBrowserWithExtension()` uses a temporary Chromium user data dir and cleans it up on context close.
- `runCli()` creates an isolated temp home when no env is supplied, so tests should not write to the real `~/.browser-bridge/`.
- Screenshot tests inspect PNG dimensions and pixels; avoid changing screenshot behavior without updating assertions.

## Release Checklist

1. Bump only the component being released. Run `bun run build` and `bun run test`.
2. Commit and push to `main`. Verify Ubuntu and Windows CI on that commit before tagging it.
3. For the CLI and Bridge, push `vX.Y.Z` matching `package.json`. Verify npm Trusted Publishing via `publish.yml` and the CLI GitHub Release.
4. For the extension, push `extension-vX.Y.Z` matching `extension/manifest.json`. Verify the ZIP in the extension GitHub Release. Chrome Web Store submission and review are separate.

Detailed architecture, CI and release instructions: [docs/development.md](docs/development.md).

## Development Guidelines

- Prefer small, targeted changes. Avoid speculative abstractions.
- Preserve the CLI command surface and output formats unless intentionally changing behavior.
- Keep server token and client token responsibilities separate.
- When adding browser actions, decide whether the action is tab-scoped and should be whitelist-checked.
- Avoid writing tests or commands that touch the user's real `~/.browser-bridge/`; use isolated HOME envs.
- Do not commit generated temporary screenshots or icon candidates. Keep only intentional assets in `docs/` and `extension/icons/`.
- Keep README focused on installation, feature coverage and usage; link technical details from `docs/README.md`. Synchronize English/Chinese guides when behavior changes.
