# 浏览器自动化与 EGO Lite 能力对照

[文档导航](README.md) · [English](automation.md) · [命令参考](commands_CN.md)

Browser Bridge 通过扩展控制已有 Chrome／Edge。以下对照 EGO Lite 的公开浏览器控制接口，明确直接命令、底层接口和限制，不表示复刻 EGO Lite 应用或浏览器内核。

| EGO Lite 操作 | Browser Bridge 接口 | 支持范围／限制 |
| --- | --- | --- |
| 页面 URL、标题、状态 | `tab`、`eval`、`snapshot` | 原生标签信息、页面 JS 和无障碍树。 |
| 页面列表、打开、关闭、激活 | `tabs`、`new-tab`、`close-tab`、`activate` | 原生浏览器标签页。 |
| 分组和窗口 | `groups`、`windows list/get/create/update/close` | 原生组织能力，不隔离 Cookie 或用户配置。 |
| TaskSpace 所有权、交接、独立浏览上下文 | 无对应能力 | 需要宿主应用协调；分组／窗口不具有 EGO 的所有权和隐私模型。 |
| 快照与元素定位 | `snapshot`、`query`、CSS、`role=`、`text=`、`xpath=`、`@backendNodeId` | 主文档与开放 Shadow DOM；导航／替换 DOM 后刷新引用。XPath 只查主文档。 |
| 导航、重载、历史 | `navigate`、`reload`、`back`、`forward` | 用等待命令确认最终状态。 |
| 点击、双击、悬停 | `click`、`click --count 2`、`hover` | 原生可信输入，检查可见性和遮挡。 |
| 拖动、鼠标按下／松开／移动／滚轮 | `drag`、`mouse`、`move`、`scroll` | 原生鼠标事件；拖动双方需在视口内可见。HTML5 拖放数据／文件拖放走原生 CDP。 |
| 聚焦、填写、选择选项 | `focus`、`fill`、`select` | 原生文本输入替换内容；选择触发 input/change。不支持的控件明确失败。 |
| 文本、键盘按下／松开、组合键 | `type`、`press --phase down/up`、修饰键参数 | 调用方提供键码与组合；不提供 OS 剪贴板同步或富 HTML 剪贴板 API。 |
| 等待元素、表达式、URL、文档加载 | `wait`、`wait-for`、`wait-url`、`wait-load` | 有上限的轮询，超时明确失败。 |
| 等待弹出标签、文件选择、协议事件 | `wait-event`、`cdp-events` | 操作前开始捕获，使用 CDP 事件名称／游标，不生成 EGO action receipt。 |
| JS alert/confirm/prompt | `dialog accept/dismiss --text` | 不处理浏览器权限提示、OS 弹窗或设备选择器。 |
| 文件输入／文件选择 | `set-files`、`wait-event Page.fileChooserOpened`、原生 `DOM.setFileInputFiles` | 文件路径属于浏览器机器，支持隐藏文件输入；跨源子会话用 `cdp --session`。 |
| 下载 | `downloads start/list/wait/pause/resume/cancel` | 需要扩展 `downloads` 权限；文件保存在浏览器下载目录。 |
| 页面 fetch、二进制保存 | `fetch --method --headers --body -o` | 遵循页面 Cookie／CORS，输出保存在 CLI 机器，响应上限 16 MiB。 |
| 截图、PDF | `screenshot`、`pdf` | 视口、裁剪、整页及拼接长截图。 |
| 底层 CDP | `cdp`、`cdp-events` | 受 `chrome.debugger` 可用域限制，不提供 Browser／配置文件级操作。 |
| 实时远控面板 | `share ... --resolution server/client --embed-origin` | [嵌入、缩放、认证与上限](tab-sharing_CN.md#分辨率模式与-app-嵌入)。 |

## 页面命令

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

`123`、`@42` 使用当前标签／节点 ID。快照引用为浏览器 backend DOM node ID，不是 EGO 的快照 ref，仅对同一标签／文档有效。支持 CSS、精确 role/name、文本匹配、`loc=css:`、`loc=role:`、`loc=href:`、`xpath=` 和末尾的 `>> nth=N`，属于明确的 EGO 定位器子集；iframe 使用明确的执行上下文或子 CDP 会话。不提供完整 Playwright 定位器语言或 JS TaskSpace API。

`fill` 支持 text/search/url/tel/email/password 输入框、textarea 和 contenteditable，其他控件使用原生 CDP 或站点专用 JS。`select` 接受 value 或准确选项标签，多选框可传多个值。等待状态为 `visible`、`hidden`、`attached`、`detached`，存在符合条件的元素即满足。隐藏文件输入无需先打开。

页面命令在完整操作期间固定浏览器和标签，`-k` 保留连接，否则完成后分离（分享期间延迟分离）。手动键鼠序列中间步骤保留连接，最后发送对应松开操作，始终使用同一浏览器／标签。派发成功不表示站点一定接受，应检查／等待实际结果。

## 事件、窗口与下载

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

先开始事件捕获，再从另一个 CLI 调用触发动作，保留 stream ID 和游标。等待本身不触发动作；缓冲溢出或调试器断开时失败。新标签事件可通过原生 Target／Page 事件读取，但不会创建 EGO 的托管 Page 标签。

原生下载支持 HTTP(S)，遵循 Chrome 文件名规则和正常下载保护。`--filename` 相对**浏览器**下载目录，不能指定 CLI 主机上的任意路径；取消／中断后 `downloads wait` 会失败。需保存到 CLI 机器时，使用 CORS 允许的页面 `fetch -o`。扩展不会从浏览器文件系统的任意位置读回已下载文件。

更新／关闭窗口会对其中每个标签执行白名单检查，开始下载会检查 URL。元数据列表不能绕过浏览器／配置文件隔离。
