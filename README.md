# Browser Bridge CLI

**Control your open Chrome or Edge tabs from a terminal or AI agent, using your existing logins.** Your browser stays on your computer, even when the agent runs on a remote server. Watch it work and take over the same tab at any time.

[中文](README_CN.md) · [Quick start](#quick-start) · [Live control](#resize-a-shared-tab) · [Commands](docs/commands.md)

![The CLI finds tab 42, clicks Save and captures a screenshot of the result](docs/browser-bridge-demo.gif)

- **[Automate a workflow](docs/automation.md)** — Find controls by text or role, fill forms, upload files and wait for a report to finish before downloading it.
- **[Debug a page](docs/commands.md)** — Inspect the DOM and network requests, run JavaScript or CDP commands and capture the result as a long screenshot or PDF.
- **[Work across machines](docs/deployment.md#remote-setup)** — Switch between paired browsers from one terminal. Target a tab by ID so you can keep browsing in another tab.

## Quick start

Install the [Browser Bridge extension](https://chromewebstore.google.com/detail/browser-bridge/cmakbjpcmibhleibmgaiflpoencnelol) in Chrome or Edge. On the same computer, run this command with Node.js 20+.

```bash
npx browser-bridge-cli pair
```

Enable the extension, enter the six-digit code from your terminal and click **Pair browser**. Once you see **Connected**, switch to a regular web page. Read its accessibility tree and save a full-page screenshot.

```bash
npx browser-bridge-cli snapshot
npx browser-bridge-cli screenshot --full -o page.png
```

## Give your agent a task

For MCP clients, [connect to the running Bridge over HTTP or SSE](docs/deployment.md#mcp). For agents that run CLI commands, install the [browser control skill](skills/browser-bridge-cli/SKILL.md) with Node.js 22.20+ and try the prompt below.

```bash
npx skills add dreamhunter2333/browser-bridge-cli --skill browser-bridge-cli
```

> In the GitHub repository I have open, find the latest failed Actions run. Expand the failed step, take a screenshot of the error and explain what went wrong. Leave the tab on the error so I can take over.

## Resize a shared tab

```bash
npx browser-bridge-cli share links --resolution client
```

Open `links.tab.url` from the output to click, scroll and type in the [live viewer](docs/tab-sharing.md). Resize the viewer and the source page reflows. Watch GitHub’s **About** section move from the right sidebar to the top of the file list.

![A live GitHub page resizes from 1280 × 720 to 390 × 844 and back. A blue outline tracks the About section.](docs/browser-bridge-responsive.webp)

Only pair clients you trust. A viewer link also grants control of the signed-in page. [Review access permissions](docs/deployment.md#permissions-and-boundaries)

[All guides](docs/README.md) · [Deployment and troubleshooting](docs/deployment.md) · [Privacy](docs/PRIVACY.md) · MIT
