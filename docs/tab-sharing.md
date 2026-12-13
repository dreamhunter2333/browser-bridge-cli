# Live tab sharing

[Documentation](README.md) · [中文](tab-sharing_CN.md) · [Deployment](deployment.md)

Sharing is served by the existing Bridge HTTP server, on the same host and port
(default `127.0.0.1:52853`). `/api/...` serves CLI commands, `/ext` connects the
extension, and `/share/<stable-hash>/` serves viewers and their WebSockets.

## Start and use

```bash
browser-bridge-cli server start
browser-bridge-cli share start                 # Start all three viewer modes
browser-bridge-cli share links --tab 123       # Get three links; fixed-tab target is optional
browser-bridge-cli share status 'http://127.0.0.1:52853/share/HASH/'
browser-bridge-cli share stop 'http://127.0.0.1:52853/share/HASH/'
```

Use `share start` to initialize sharing, and `share links [--tab <id>]` to get
all three links. Both return `links.tab`, `links.active` and `links.browser`.
The fixed-tab target defaults to the current tab; `--client` selects the browser.
Capture starts only after a compatible viewer connects, independently of the CLI process. No second listener or viewer port is started. `share stop`
removes that share's saved definition and releases its capture without stopping
the Bridge or another share.

The path hashes the paired browser's name and tab ID, `active`, or `browser`.
It contains no credential or fragment token. Share definitions are saved in
`~/.browser-bridge/shares.json`; reopening a saved URL after a Bridge restart
starts the share again when the browser is connected. Browser names and target IDs
must stay the same. Tab IDs may change after a browser restart; fixed-tab links
never silently switch to a different target. The server must be running to serve
the link.

## Authentication

Loopback listeners (`127.0.0.1`, `localhost`, `::1`) require no viewer login by
default. Only loopback Host headers are accepted, and foreign browser origins
are rejected. The existing CLI and extension token authentication stays unchanged.

A Bridge listening outside loopback requires a username and password for each
share, even when the viewing connection originates locally. The browser uses
its standard HTTP Basic login prompt; WebSocket upgrades use the same login.
Passwords are supplied from an environment variable, not embedded in URLs.
Stop the existing Bridge before changing its bind address; `server start` does
not reconfigure an already-running process.

```bash
# Set BROWSER_BRIDGE_SHARE_PASSWORD securely in the CLI environment first.
browser-bridge-cli server stop
browser-bridge-cli server start --host 0.0.0.0
browser-bridge-cli share start --username viewer
browser-bridge-cli share status 'http://bridge-host:52853/share/HASH/' --username viewer
```

The default password variable is `BROWSER_BRIDGE_SHARE_PASSWORD`; override its
name with `--password-env`. Login protection may also be enabled on loopback by
supplying a username and password. Existing share login settings persist across
restarts. For public networks, use HTTPS through a reverse proxy that preserves
`/share/<hash>/` and its `stream`, `status`, and `stop` subpaths and supports
WebSocket upgrades. HTTP Basic credentials need TLS on untrusted networks.

## Optional audio and devices

Media is off by default. Use the exact origin of the **source page** you trust to receive your devices. This is separate from the host app allowed to embed the viewer.

```bash
browser-bridge-cli share links --tab 123 --media-origin https://meet.example.com
browser-bridge-cli share links --tab 123 --clear-media-origin
```

1. Open a viewer link, expand **音视频**, check the displayed origin and choose **连接音视频**. This connects without turning on either device.
2. To listen, click **分享此标签页声音** in the source browser. Select the same tab and include tab audio in the browser prompt. A missing audio track or a tab that cannot be verified stops capture. Adjust volume, mute or select an available audio output on the viewer.
3. To send a microphone or camera, enable each in the viewer and grant the browser request. Then open the device in the source app. The page and its scripts can use the media you send. Disconnect media to release all tracks. Switching shared tabs or navigating to another document requires a fresh connection. If Bridge heartbeats stop, both pages close media after 45 seconds without a heartbeat.

Both `share start` and `share links` save this setting for the three returned links. Omission keeps the saved value. Changing or clearing it disconnects affected viewers. Use HTTPS or localhost on both ends and specify an exact origin without a path or wildcard. No new extension permissions are required. With the updated CLI and Bridge, audio and devices also work with the v0.1.12 extension in `server` resolution mode. Adaptive `client` sizing needs the newer extension.

<details>
<summary>App integration and limits</summary>

- For an embedded viewer also configure `--embed-origin` and delegate only needed features, for example `allow="microphone; camera; autoplay; speaker-selection"` on the iframe. Browser support and site permissions determine the available outputs.
- Bridge exchanges session descriptions. Audio and device tracks use direct WebRTC with no configured STUN or TURN server. Both peers need direct connectivity, for example on a LAN. A reverse proxy for the viewer alone cannot relay media. Video stays on the existing VP8 connection and can drift relative to audio.
- The source uses the browser's share picker and Capture Handle to verify the tab. The picker also produces a video track for verification. Only audio is sent over this connection. This sets and then clears the page's capture handle, which can conflict with an app that manages its own handle.
- Once media connects, the adapter routes new top-level `navigator.mediaDevices.getUserMedia` audio/video requests to viewer tracks until disconnect. Missing kinds reject with `NotFoundError`. Reopen the device after toggling it. Existing streams, cached API references, nested frames, specific device constraints and OS device lists are outside this adapter.

</details>

## Viewer and capture

- Browser mode (`links.browser`) has a searchable sidebar with collapse, resizing and a
  top-tab option. It excludes internal pages, whitelist-blocked pages and its own
  viewer. Selecting a tab activates and shares it. Closing it selects another
  available webpage. External tab activation does not change manual selection.
- Active mode pauses on restricted pages and resumes when a webpage is selected.
  Switching releases held keys/buttons and discards input from the old frame.
- Fixed mode keeps its target even if another tab is activated. Closing that
  target stops capture. A disconnected browser can be retried by reopening the
  permanent URL after reconnection.
- Click, drag, scroll, text, Chinese IME commits and plain-text paste are supported.
  Click the input in the picture before typing. Ctrl+A/Cmd+A are forwarded without
  forcing select-all. Remote clipboard reads, browser chrome and OS dialogs are
  not included; host-intercepted shortcuts may not reach the source.
- In `server` resolution mode, screencast bounds are 1920 × 1080, preserving the source aspect ratio. The
  viewer fits available space without resizing the source viewport; a very wide
  source still displays small text in a narrow panel.
- One controller per share and one capture lease per source tab. Different share
  paths can coexist on the Bridge port; two shares cannot capture the same tab
  simultaneously. The viewer skips outdated frames and updates tab rows only
  when their listing changes.
- Other CLI commands work with their normal options while sharing. Physical
  detach is deferred while a capture lease exists. Ordinary debugger connections
  detach after five idle minutes; operations refresh the deadline and live
  capture keeps it alive. A crashed capture's lease expires after 45 seconds.

<details>
<summary>WebCodecs streaming and capture lifecycle</summary>

## WebCodecs streaming

All three link modes use VP8 streaming by default.
No transport or JPEG-quality flag is needed. Reload the updated extension first:
its offscreen document and `offscreen` permission are required.

The extension captures PNG frames locally and encodes VP8 using browser-native
WebCodecs in `video.html`. No native executables or system libraries are required.
Chrome runtime messages use local base64 data; both network WebSocket hops carry
binary encoded chunks. Bridge forwards the chunks without transcoding.

Server-mode VP8 targets 2 Mbps; client mode scales the bitrate with frame size up to 16 Mbps. Both target at most about 15 fps. Actual throughput depends on page
changes and encoder performance. Identical PNG frames are skipped. No frames are
encoded while no viewer is connected or the outgoing buffer is congested. VP8
is lossy, not lossless text streaming.

Unsupported encoders/decoders and codec errors are reported explicitly. Reconnects
and tab switches resume with a keyframe. `share status` reports `transport: "vp8"`.
A secure viewer context (localhost or HTTPS) is required for WebCodecs.

## Viewer idle timeout

Loading the HTML page or reading `share status` does not attach a debugger. Capture starts only after a viewer completes the WebSocket handshake and a shareable source tab exists. If no source tab is available, the viewer remains connected in a paused state without an attachment.

When the viewer disconnects, the screencast, encoder and share lease are released immediately. The in-memory channel remains available for a quick reconnect and is destroyed no later than 5 minutes after the viewer was last confirmed alive. HTTP status requests do not create or reset the channel. The saved definition and permanent URL remain, so reopening the link recreates the channel. A connected viewer keeps the share alive even without keyboard or mouse input. Explicit `share stop` still removes the definition.

</details>

## Resolution authority and embedded apps

```bash
browser-bridge-cli share links --tab 123 --resolution client
browser-bridge-cli share links --resolution client --resolution-target active
browser-bridge-cli share links --resolution client --resolution-target browser
browser-bridge-cli share start --resolution server --resolution-target all
```

`server` is the default: the source browser keeps its viewport and video stays
within 1920 × 1080. `client` sizes the source viewport to the viewer's **content
area**, including sidebar/top-bar layout changes. Window and panel resizes are
coalesced; input is paused until a frame for the new viewport arrives. Held keys
and mouse buttons are released before resizing. Old frame input is discarded.

Both modes preserve the source tab’s page zoom. In `client` mode the extension
compensates for zoom changes while sharing. Chrome rounds the emulated dimensions
to whole device-independent pixels, so the source CSS size can differ slightly
from the panel size. Input follows the actual visible area of the captured page.
Reload the updated extension to use zoom compensation.

On both `share start` and `share links`, `--resolution` updates only the fixed
tab link by default (`--resolution-target tab`). Choose `active` or `browser`
to update just that link, or `all` to update all three returned links together.
This selector only scopes resolution. Omit `--resolution` to keep each link's
saved mode. Connected viewers switch live without changing URLs. Update and
restart older Bridge servers before changing an individual link.

Status and returned links expose `resolution`. Disconnecting,
switching away from a tab or returning to `server` clears the share's device
metrics override and returns to the source browser's native viewport. Client
mode replaces existing device-metrics emulation on that tab.

Client-mode video follows the viewer's device pixel ratio, capped at 2, 8192 pixels
per encoded edge and 32 megapixels. The logical viewport accepts 1–8192 CSS pixels
per edge. Large panels reduce pixel density to fit these bounds; larger logical
viewports and unsupported encoder dimensions fail explicitly. VP8 targets 2–16
Mbps according to encoded dimensions, at about 15 fps. Capture may supply fewer
native pixels than requested; scaling cannot create missing source detail.

To embed in an app's right-hand panel, allow its exact web origin:

```bash
browser-bridge-cli share links --tab 123 --resolution client \
  --embed-origin https://app.example.com
# Remove the saved iframe allowlist:
browser-bridge-cli share links --tab 123 --clear-embed-origins
```

```html
<div style="height:100%;min-height:0">
  <iframe src="https://bridge.example.com/share/HASH/"
    title="Remote browser" style="width:100%;height:100%;border:0"></iframe>
</div>
```

The parent must provide a definite panel height. A panel that starts at zero
width or height connects automatically once both dimensions are positive. No parent JavaScript or resize
messages are needed: the viewer observes its own content area. Embedding is
blocked by default through CSP `frame-ancestors`; `--embed-origin` accepts one or
more exact HTTP(S) origins, without paths or wildcards. All ancestor frames must
be allowed. CSP changes apply on the next iframe navigation; use share authentication or `share stop` to revoke an active connection. A native app can host its panel under a configured HTTPS/localhost
origin; opaque `file:`/`null` origins are not accepted.

Use localhost or HTTPS for WebCodecs. For a remote app, expose the Bridge through
an authenticated HTTPS backend/reverse proxy; keep Bridge admin tokens on the
backend, outside frontend code and iframe URLs. Configuring an embedding origin
does not replace share authentication. Same-origin integration is simplest when
browsers restrict third-party HTTP Basic prompts. The iframe supports normal
pointer, drag, wheel, text and IME input; native clipboard/OS dialogs remain local.
