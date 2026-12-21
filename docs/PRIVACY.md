# Privacy Policy

Browser Bridge lets a user connect a CLI or authorized MCP client to their own Chrome or Edge tabs for debugging and automation tasks.

## Data Collection

Browser Bridge does not collect, sell, or share user data with the extension author or any third-party service.

The extension can access browser data only to perform commands requested by the user through their paired Bridge Server. Depending on the command, this may include:

- Tab metadata such as URL, title, active state, tab id, window id, and group membership; group titles, colors, and collapsed state.
- Page content returned by JavaScript evaluation or DOM query commands.
- Screenshots or PDFs generated from a target tab.
- Browser download metadata and explicitly requested download actions; page fetch responses and selected file paths.
- Network metadata for a target tab through Chrome DevTools Protocol.
- Cookies for a target tab URL context through Chrome DevTools Protocol.
- Live page frames and mouse, keyboard, or text input when the user enables tab sharing.

## Data Transmission

Command results are sent from the browser extension to the Bridge Server configured by the user. By default, the Bridge Server runs locally at `127.0.0.1`.

If the user configures a remote Bridge Server, browser data may be transmitted to that user-configured server. Browser Bridge does not transmit data to servers operated by the extension author.

When the user authorizes an MCP client, the Bridge returns requested tab details, page snapshots, screenshots and action results to that client. The client may pass this information to its AI provider according to its own configuration and privacy policy.

When the user creates a live share, the configured Bridge Server relays page frames to connected viewers and viewer input to the source browser. Share access uses the server's configured viewer authentication; sharing outside loopback requires a username and password. Users choose the server and who can access the share.

Optional media requires a trusted source origin configured by the CLI user. The Bridge exchanges WebRTC session descriptions, which may include network addresses. The viewer can send separately enabled microphone and camera tracks directly to that source page, whose scripts can access them. The source user can share tab audio through the browser picker. Browser Bridge does not store these tracks or configure third-party media relays.

## Local Storage

The extension stores the following data in `chrome.storage.local`:

- Enabled or disabled state.
- Bridge Server WebSocket URL.
- Pairing token and client name.
- Whitelist settings.
- Idle timeout and retry settings.
- Operation cursor visibility preference.

The CLI and Bridge Server store their local state under `~/.browser-bridge/`.
This includes pairing credentials, an optional MCP token, CLI configuration, and saved share definitions and login settings.

## Permissions

Browser Bridge requests only the permissions needed for its browser-control purpose:

- `debugger`: Uses Chrome DevTools Protocol for tab automation, JavaScript evaluation, screenshots, PDF export, network inspection, cookies, and raw CDP commands.
- `tabs`: Lists, creates, activates, closes, navigates, and reloads browser tabs.
- `tabGroups`: Reads and changes native tab groups, including titles, colors, collapsed state, position, and member tabs.
- `storage`: Stores pairing state and extension settings locally.
- `alarms`: Handles Manifest V3 service worker keepalive, reconnects, and idle timeout.
- `offscreen`: Runs browser-native video encoding in a local extension document for live sharing.
- `downloads`: Starts, lists, pauses, resumes and cancels user-requested browser downloads. Downloaded files remain on the browser machine; the extension does not read arbitrary filesystem contents.

## Limited Use

Browser Bridge uses browser data only to provide user-requested browser debugging and automation features through the paired Bridge Server.

Browser Bridge does not sell user data, use user data for advertising, transfer user data for unrelated purposes, or use user data to determine creditworthiness or lending eligibility.

## User Control

Users can disable the extension from the popup at any time. Users can also unpair the extension, revoke stored credentials, reset CLI configuration, or stop the Bridge Server.
Users can restrict page operations with the popup whitelist and stop individual live shares through the CLI.

## Remote Code

Browser Bridge does not load or execute remotely hosted extension code.

## Contact

For privacy or security issues, open an issue at:

https://github.com/dreamhunter2333/browser-bridge-cli/issues
