# Browser automation and EGO Lite capability mapping

[Documentation](README.md) · [中文](automation_CN.md) · [Command reference](commands.md)

Browser Bridge operates an existing Chrome/Edge through its extension. These
commands provide the page operations exposed by EGO Lite's public browser-control
interface, with the following explicit boundaries. This is an API capability
mapping, not a claim to reproduce the EGO Lite application or its browser kernel.

| EGO Lite operation | Browser Bridge interface | Coverage / boundary |
| --- | --- | --- |
| Page URL, title, state | `tab`, `eval`, `snapshot` | Native tab metadata, page JavaScript and accessibility tree. |
| Pages, open, close, activate | `tabs`, `new-tab`, `close-tab`, `activate` | Native browser tabs. |
| Tab groups and windows | `groups`, `windows list/get/create/update/close` | Native Chrome/Edge organization, without cookie/profile isolation. |
| TaskSpace ownership, handoff, isolated browser context | No equivalent | Requires host application coordination; groups/windows do not provide EGO's ownership or privacy model. |
| Snapshot and element targeting | `snapshot`, `query`, CSS, `role=`, `text=`, `xpath=`, `@backendNodeId` | Main document and open shadow roots. References must be refreshed after navigation/DOM replacement. XPath is main-document only. |
| Navigation, reload, history | `navigate`, `reload`, `back`, `forward` | Use waits to confirm the resulting page state. |
| Click, double click, hover | `click`, `click --count 2`, `hover` | Trusted native input, visibility/occlusion checks. |
| Drag, pointer down/up/move/wheel | `drag`, `mouse`, `move`, `scroll` | Native mouse events; drag requires both targets visible in the viewport. HTML5 drag data/file drops use raw CDP. |
| Focus, fill, select options | `focus`, `fill`, `select` | Fill replaces text with native text input; select dispatches input/change events. Unsupported input types fail explicitly. |
| Text, key down/up, chords | `type`, `press --phase down/up`, native modifier flags | Caller supplies key codes/combinations. No OS clipboard synchronization or rich-HTML clipboard API. |
| Wait for selector, function, URL, document load | `wait`, `wait-for`, `wait-url`, `wait-load` | Bounded polling, with errors on timeout. |
| Wait for popup, file chooser, protocol events | `wait-event`, `cdp-events` | Start capture before acting. CDP event names/cursors, not EGO action receipts. |
| JavaScript alert/confirm/prompt | `dialog accept/dismiss --text` | Does not accept browser permission prompts, OS dialogs or device choosers. |
| File input / chooser | `set-files`, `wait-event Page.fileChooserOpened`, raw `DOM.setFileInputFiles` | Paths are on the browser machine. Hidden native file inputs are supported. Cross-origin child sessions use `cdp --session`. |
| Downloads | `downloads start/list/wait/pause/resume/cancel` | Requires extension `downloads` permission. Files stay in the browser's downloads directory. |
| Page fetch and binary save | `fetch --method --headers --body -o` | Page cookies/CORS apply; output is saved on the CLI machine. Response limit 16 MiB. |
| Screenshot, PDF | `screenshot`, `pdf` | Viewport, clipped, full and stitched long screenshots. |
| Low-level CDP | `cdp`, `cdp-events` | Limited to domains exposed by `chrome.debugger`; Browser/profile-level operations are not available. |
| Live remote panel | `share ... --resolution server/client --embed-origin` | [Embedding, resize, authentication and limits](tab-sharing.md#resolution-authority-and-embedded-apps). |

## Page commands

```bash
browser-bridge-cli snapshot -t 123
browser-bridge-cli click '@42' -t 123
browser-bridge-cli click 'role=button[name="Submit"]' -t 123
browser-bridge-cli click 'text="Continue"' -t 123
browser-bridge-cli focus '#search' -t 123
browser-bridge-cli fill '#search' 'hello 世界' -t 123
browser-bridge-cli select 'select[name=country]' 'Japan' -t 123
browser-bridge-cli wait '#results' --state visible --timeout 10000 -t 123
browser-bridge-cli wait-for 'document.querySelectorAll(".result").length > 0' -t 123
browser-bridge-cli wait-url 'https://example.com/done' -t 123
browser-bridge-cli wait-load --state complete -t 123
browser-bridge-cli drag '#item' '#destination' -t 123
browser-bridge-cli mouse down 100 200 -k -t 123
browser-bridge-cli mouse move 300 200 --buttons 1 -k -t 123
browser-bridge-cli mouse up 300 200 -t 123
browser-bridge-cli set-files 'input[type=file]' /path/on/browser/report.pdf -t 123
browser-bridge-cli dialog accept --text 'Prompt answer' -t 123
browser-bridge-cli fetch '/api/report' -o report.bin -t 123
browser-bridge-cli back -t 123
```

Replace `123` and `@42` with current IDs. Snapshot references are backend DOM node
IDs, not EGO snapshot refs. Resolve them only against the same tab/document. CSS,
exact role/name selectors, text matching, `loc=css:`, `loc=role:`, `loc=href:`,
`xpath=` and terminal `>> nth=N` are supported; this is a documented subset of
EGO selectors. Iframes require explicit execution contexts or child CDP sessions.
No full Playwright selector language or JavaScript TaskSpace API is provided.

`fill` supports text/search/url/tel/email/password inputs, textareas and
contenteditable. Use native CDP or page-specific JS for other controls. `select`
accepts values or exact option labels, including multiple values for a multiple
select. Wait states are `visible`, `hidden`, `attached`, `detached` and match any
qualifying element. A hidden file input does not need to be opened first.

Page commands pin the selected browser and target tab for their full operation.
`-k` retains attachment; otherwise they detach when done (deferred during sharing).
For a manual mouse/key sequence retain attachment until its matching release and
use the same browser/tab. A successful dispatch does not prove the site accepted
an action; inspect or wait for the outcome.

## Events, windows and downloads

```bash
browser-bridge-cli cdp-events -t 123
browser-bridge-cli cdp Page.enable '{}' -k -t 123
browser-bridge-cli wait-event Page.frameNavigated --stream STREAM --since 0 -k -t 123
browser-bridge-cli windows list
browser-bridge-cli windows create https://example.com --width 1000 --height 800
browser-bridge-cli windows update 2 --width 1200 --height 900
browser-bridge-cli windows close 2
browser-bridge-cli downloads start https://example.com/report.pdf --filename report.pdf
browser-bridge-cli downloads list
browser-bridge-cli downloads wait 7 --timeout 30000
browser-bridge-cli downloads pause 7
browser-bridge-cli downloads resume 7
browser-bridge-cli downloads cancel 7
```

Start event recording before the action in another CLI invocation; preserve its
stream ID and cursor. The wait does not trigger the action. It fails if its event
buffer overflows or the debugger detaches. Browser popup events are available
through native Target/Page events; they do not create managed EGO Page labels.

Native downloads support HTTP(S), Chrome's filename rules and the browser's
normal download protections. `--filename` is relative to the **browser's** download
directory, and cannot choose arbitrary paths on the CLI host. `downloads wait`
fails for interrupted/cancelled downloads. Use page `fetch -o` for a CORS-permitted
response that must be saved on the CLI machine. The paired extension does not
read downloaded files back from arbitrary browser filesystem locations.

Window updates/removals check every tab against the whitelist. Download starts
check their URL. Listing metadata does not bypass browser/profile isolation.
