# Browser Bridge CLI

**Control the Chrome or Edge tabs you already have open.** Pair the extension once and use your existing login sessions from a terminal or AI agent, locally or from another machine.

![Browser Bridge lists open tabs, clicks Save in tab 42 and saves the updated page as screenshot.png](docs/browser-bridge-demo.gif)

[中文](README_CN.md) · [Quick start](#quick-start) · [Tab sharing](#resize-a-shared-tab) · [AI agent skills](#ai-agent-skills) · [Commands](docs/commands.md) · [All guides](docs/README.md) · [Releases](https://github.com/dreamhunter2333/browser-bridge-cli/releases)

## Quick start

The npm examples use **Node.js 20+** with **Chrome or Edge** on macOS, Windows or Linux. If the browser runs on another machine, follow the [remote setup guide](docs/deployment.md#remote-setup).

### 1. Install the CLI and extension

```bash
npm install -g browser-bridge-cli
```

Install [Browser Bridge from the Chrome Web Store](https://chromewebstore.google.com/detail/browser-bridge/cmakbjpcmibhleibmgaiflpoencnelol) in the browser profile you want to control.

<details>
<summary>Use npx or Bun, or load the extension manually</summary>

To skip the global install, replace `browser-bridge-cli` with `npx browser-bridge-cli` or `bunx browser-bridge-cli`. We recommend [Bun 1.5 for development](docs/development.md#build-and-test).

The CLI and extension ship independently. To load the extension manually, download and unzip the newest `browser-bridge-extension-v*.zip` from [Releases](https://github.com/dreamhunter2333/browser-bridge-cli/releases). Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, select **Load unpacked** and choose the extracted folder or this repository’s `extension/` directory. Reload the extension after updating it.

</details>

### 2. Pair your browser

```bash
browser-bridge-cli pair
```

With the default local settings, `pair` starts the Bridge if needed and prints a **six-digit code**. Each code works once and expires after five minutes.

1. Open the Browser Bridge extension and turn it on.
2. Keep **Bridge server** set to `ws://127.0.0.1:52853/ext`.
3. Enter the code, click **Pair browser** and wait for **Connected**.

### 3. Capture your first tab

Switch to a regular web page in the paired browser. Chrome and Edge restrict access to internal pages and the extension store.

```bash
browser-bridge-cli tabs
browser-bridge-cli eval document.title
browser-bridge-cli screenshot -o page.png
```

`tabs` marks the active tab in each window with `*`. Check the printed title, then look for `Saved to page.png` in the terminal. The file is in your current directory.

If the browser is missing, run `browser-bridge-cli info` and check the extension switch and server address. See [troubleshooting](docs/deployment.md#troubleshooting).

## Target a specific tab

Use `-t` with an ID from `tabs` to keep working on the same page while you switch tabs. In the opening animation, the page is tab `42` and its **Save** button has the ID `save`.

```bash
browser-bridge-cli query "button" --in-viewport -t 42
browser-bridge-cli click "#save" -t 42
browser-bridge-cli screenshot -t 42
```

Substitute your own tab ID and a selector that matches one visible button. A successful click confirms that the input was sent. Check the result in `screenshot.png`, or use [`wait` and `snapshot`](docs/automation.md#page-commands) to verify it in a script.

## Resize a shared tab

With `--resolution client`, the source tab follows the viewer’s size. Watch **About** in this recording of the GitHub repository. When the viewport narrows from **768 to 767 CSS pixels**, GitHub moves it from the right sidebar to above the file list.

![The shared GitHub page resizes from 1280 × 720 to 390 × 844 and back. A blue outline tracks the About section as the page switches to one column.](docs/browser-bridge-responsive.webp)

Replace `42` with your tab ID, then open `links.tab.url` from the output and resize the viewer.

```bash
browser-bridge-cli share links --tab 42 --resolution client
```

Only the fixed-tab link changes resolution mode by default. See [live sharing](docs/tab-sharing.md#resolution-authority-and-embedded-apps) for other modes and embedding.

## AI agent skills

After pairing, install the [browser control skill](skills/browser-bridge-cli/SKILL.md) for Claude Code, Codex or both. The [skills installer](https://github.com/vercel-labs/skills#quick-start) requires Node.js 22.20+. Keep only the agents you use and add `-g` for a global install.

```bash
npx skills add dreamhunter2333/browser-bridge-cli --skill browser-bridge-cli -a claude-code codex
```

Try asking your agent to do something read-only first.

> Find the tab titled “Release notes”, summarize the changes and save a full-page screenshot as notes.png. Leave the tab open.

<details>
<summary>Turn a recurring website task into a reusable skill</summary>

Install the [website workflow skill generator](skills/browser-bridge-cli-skill-generator/SKILL.md) to document a sequence of browser actions for your agent.

```bash
npx skills add dreamhunter2333/browser-bridge-cli --skill browser-bridge-cli-skill-generator -a claude-code codex
```

</details>

## More workflows

| Task | Where to start |
| --- | --- |
| [Organize tabs and windows](docs/commands.md#tabs-and-groups) | Find ungrouped tabs with `tabs --group -1`, group related pages and move groups between windows. |
| [Automate a page](docs/automation.md) | Inspect the accessibility tree, fill forms, send keyboard input, wait for results and handle files or dialogs. |
| [Capture a long page](docs/commands.md#screenshots-pdf-network-and-cookies) | Use `screenshot --full`, stitch a scrolling page with `--long`, capture a region or export a PDF. |
| [Inspect a session](docs/commands.md) | Query the DOM, run JavaScript, inspect network logs and cookies, or send CDP commands and read events. |
| [Control a tab remotely](docs/tab-sharing.md) | Run `share start` for fixed-tab, follow-active and selectable-tab links. Viewers can send input and optionally use [audio and devices](docs/tab-sharing.md#optional-audio-and-devices). |
| [Switch browsers](docs/deployment.md) | Pair multiple browsers, list them with `clients` and select one with `switch`. |

Run `browser-bridge-cli --help` to list commands or `browser-bridge-cli screenshot --help` to see the options for one command.

## Access and privacy

Only pair clients you trust with your signed-in browser. The extension’s site whitelist covers page actions and group changes. Tab and group listings, network logs and cookie reads are outside its scope. Turn off the extension to disconnect.

[Permissions](docs/deployment.md#permissions-and-boundaries) · [Privacy policy](PRIVACY.md) · [Development and releases](docs/development.md) · MIT License
