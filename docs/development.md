# Development and releases

[Documentation](README.md) · [中文](development_CN.md) · [Contributor instructions](../CLAUDE.md)

This guide contains implementation and maintainer details. Installation and everyday operations start in the [README](../README.md).

## Architecture

```text
CLI (TypeScript)
  └─ HTTP /api + X-Browser-Bridge token
       └─ Bridge Server (:52853)
            ├─ WebSocket /ext → MV3 extension → chrome.debugger / tabs / tabGroups
            └─ /share/<hash>/ → viewer HTML + input/video WebSocket
```

The Bridge routes requests to the selected extension client, namespaces request IDs and expires pending commands after 30 seconds. Page work uses `chrome.debugger`, subject to browser-protected-page restrictions. Group work uses native `chrome.tabGroups` / `chrome.tabs` APIs; group mutations preflight affected tabs against the whitelist.

Input and group commands pin a browser for multi-request operations. CDP input also retains the target tab for its sequence. Most commands detach after completing; `-k` retains attachment with a five-minute idle timeout. Capture leases defer physical detachment during live sharing.

The extension's DOM cursor is click-through, uses a closed shadow root and a manual popover to remain above modal dialogs, and avoids HTML injection for Trusted Types compatibility. Long screenshots stitch PNG rows. Sharing encodes frames as VP8 in an offscreen document and forwards binary chunks without server transcoding; see [sharing internals](tab-sharing.md#webcodecs-streaming).

## Source map

| Location | Responsibility |
| --- | --- |
| `src/cli.ts` | CLI commands, validation, input sequences and output. |
| `src/groups.ts` | Group command registration, browser pinning and metadata enrichment. |
| `src/client.ts` | Configuration, local auto-start and authenticated HTTP calls. |
| `src/server.ts` | HTTP API, pairing, client routing and WebSocket broker. |
| `src/share-cli.ts`, `src/share.ts` | Share commands, live sessions, transport and input. |
| `src/share-access.ts`, `src/share-geometry.ts` | Authentication, iframe policy, viewport validation and pointer coordinates. |
| `src/share-view.ts` | Viewer layout, decoding and input events. |
| `extension/capture.js` | Tab zoom, viewport emulation, frame capture and layout changes. |
| `extension/background.js` | Browser APIs, CDP, whitelist, cursor, debugger/capture leases. |
| `extension/popup.html`, `extension/popup.js` | Pairing, enable/disable, whitelist and settings. |
| `extension/video.html`, `extension/video.js` | Offscreen video encoding. |
| `tests/` | CLI/server/extension integration and behavior regressions. |
| `skills/` | Independently installable agent workflows. |
| `.github/workflows/` | Cross-platform tests and tagged releases. |

## Build and test

Use Bun 1.5.0 to match the test and npm publishing workflows. The build targets Node.js for the published CLI and Bridge server.

```bash
bun install
bun run build
```

### Test prerequisites

The suite requires the Chromium runtime matching the project's Playwright version (`channel: 'chromium'`). It starts temporary browser profiles and does not attach to an installed Chrome, Edge or EGO session. An existing matching Playwright cache can be reused; `bun install` alone does not prepare the browser executable.

<details>
<summary>Preparing a fresh disposable environment or CI runner</summary>

Download the test runtime into the Playwright cache in that environment:

```bash
bun x playwright install chromium
```

For a Linux CI runner that also needs system dependencies:

```bash
bun x playwright install --with-deps chromium
```

These are environment preparation steps, separate from running tests. Do not install a user's system browser without authorization.

</details>

With the runtime ready, run:

```bash
bun run test
```

The suite isolates CLI/server state using HOME/USERPROFILE in `tests/helpers.ts`; never point test state at a real `~/.browser-bridge/`.

### Local development

Choose one server mode. CLI development auto-starts a background Bridge when needed:

```bash
bun run dev -- info
```

For foreground server development, stop the background Bridge first, then keep this terminal running:

```bash
bun run dev -- server stop
bun run dev:server
```

Use another terminal for `bun run dev -- <command>`. Do not run foreground and background servers on the same port. The build and test commands above do not require starting a development server.

CI builds and tests on Ubuntu and Windows for pull requests and pushes to `main` / `feat/**`. Linux uses Xvfb; failures upload `test-results` for seven days. Coverage includes group CRUD/moves/whitelist/invalid inputs, input routing and cleanup, cursor screenshots/modal/Trusted Types, debugger idle behavior, sharing and video geometry/keyframes. A suite pass does not imply that a particular installed Chrome/Edge/EGO build was tested; report local-browser checks separately.

## Release pipeline

The CLI and extension have independent versions. Each workflow checks its tag against its own version file.

| Component | Version file | Git tag | Workflow | Output |
| --- | --- | --- | --- | --- |
| CLI and Bridge server | `package.json` | `vX.Y.Z` | `publish.yml` | npm package and GitHub Release |
| Browser extension | `extension/manifest.json` | `extension-vX.Y.Z` | `publish-extension.yml` | GitHub Release with `browser-bridge-extension-vX.Y.Z.zip` |

The npm package contains the CLI, server and package documentation. Extension releases leave npm untouched. Chrome Web Store submission remains manual. Earlier extension ZIPs remain on their original releases.

<details>
<summary>One-time npm Trusted Publisher configuration</summary>

In the npm package's Trusted Publisher settings, select GitHub Actions:

| Field | Value |
| --- | --- |
| Organization/user | `dreamhunter2333` |
| Repository | `browser-bridge-cli` |
| Workflow filename | `publish.yml` |
| Environment | Leave empty unless the job is changed to use one. |

Allow npm publishing. The workflow requires `id-token: write`; GitHub Release creation requires `contents: write`. No long-lived npm token is needed. The repository/workflow identity must match npm's configuration.

</details>

### Release checklist

1. Bump only the component being released and update its documentation. Run `bun run build` and `bun run test`.
2. Commit and push to `main`. Verify that Ubuntu and Windows CI pass on that commit.
3. Pick the tag from the table above and replace `X.Y.Z` with the component version. Run `git tag <tag> <verified-commit>` and `git push origin <tag>`. Never reuse or move a published tag.
4. For the CLI, check the GitHub Release and `npm view browser-bridge-cli version`. For the extension, check the ZIP on the corresponding release and submit it for store review when ready.

### Chrome Web Store upload

1. Download the **ZIP asset attached to the GitHub Release**. Do not use a source archive, locally repackaged folder or CRX.
2. Verify the ZIP's `manifest.json` version matches the release and inspect any permission changes.
3. Sign in to the correct publisher account in the Developer Dashboard, open the existing Browser Bridge item and upload the new ZIP in its package section.
4. Complete any required permission/privacy declarations. `tabGroups` manages native groups; `offscreen` supports local video encoding; `downloads` supports user-requested native download management. Keep declarations consistent with [PRIVACY.md](../PRIVACY.md).
5. Submit for review and verify the dashboard status. Review submission, approval and public availability are separate states.

Chrome may reject extension debugger control of its own store/dashboard (`The extensions gallery cannot be scripted`). In that case, perform the upload through normal browser UI manually. Do not weaken browser protections to bypass this restriction.

## Documentation maintenance

Keep README focused on installation, features and user workflows. Put command semantics in `commands*`, remote/config/error guidance in `deployment*`, viewer behavior in `tab-sharing*`, and implementation/release details here. Add links through [the documentation index](README.md), keep English/Chinese editions synchronized, and keep installable skills self-contained.
