# Browser Bridge CLI

**让 AI Agent 和终端直接操作你已登录的 Chrome 或 Edge。** 浏览器留在你的电脑上，Agent 可以跑在远程服务器。你能看着它操作，随时接手同一个标签页。

[English](README.md) · [快速开始](#快速开始) · [实时远控](#自适应远控) · [命令参考](docs/commands_CN.md)

![从已打开的标签页中找到 42 号页面，点击「保存」，再截图确认结果](docs/browser-bridge-demo.gif)

- **[自动处理网页任务](docs/automation_CN.md)**　按文字或角色找到控件，填表、上传文件，等到结果出现再下载报表。
- **[排查页面问题](docs/commands_CN.md)**　查看 DOM 和网络请求，执行 JavaScript 或 CDP 命令，用长截图或 PDF 记录现场。
- **[跨设备操作](docs/deployment_CN.md#远程部署)**　在终端切换已配对的浏览器，指定标签页 ID 后，切到别的页面也不会改变操作目标。

## 快速开始

在 Chrome 或 Edge 安装 [Browser Bridge 扩展](https://chromewebstore.google.com/detail/browser-bridge/cmakbjpcmibhleibmgaiflpoencnelol)，在同一台电脑上用 Node.js 20+ 生成配对码。

```bash
npx browser-bridge-cli pair
```

启用扩展，输入终端显示的 6 位配对码，点击 **Pair browser**。看到 **Connected** 后，切到普通网页，读取页面结构并保存整页截图。

```bash
npx browser-bridge-cli snapshot
npx browser-bridge-cli screenshot --full -o page.png
```

## 让 Agent 操作浏览器

支持 MCP 的客户端可[通过 HTTP 或 SSE 连接现有 Bridge](docs/deployment_CN.md#mcp)。能运行命令的 Agent 也可以安装[浏览器控制技能](skills/browser-bridge-cli/SKILL.md)（安装器需要 Node.js 22.20+），然后试试这个任务。

```bash
npx skills add dreamhunter2333/browser-bridge-cli --skill browser-bridge-cli
```

> 在我打开的 GitHub 仓库里，找到最近一次失败的 CI 任务。展开失败的步骤，截下报错，解释原因。把页面留在出错的位置，我来接手。

## 自适应远控

```bash
npx browser-bridge-cli share links --resolution client
```

打开输出中的 `links.tab.url`，就能在[实时画面](docs/tab-sharing_CN.md)里点击、滚动和输入中文。调整窗口大小，源标签页会跟着重新排版。下图中，GitHub 的 **About** 从右侧栏移到了文件列表上方。

![真实 GitHub 页面从 1280 × 720 缩到 390 × 844 再恢复，蓝框标出 About 的位置变化](docs/browser-bridge-responsive.webp)

只配对可信客户端，分享链接也能操作已登录的页面。[查看权限边界](docs/deployment_CN.md#权限与能力边界)

[全部文档](docs/README.md) · [部署与排错](docs/deployment_CN.md) · [隐私政策](docs/PRIVACY.md) · MIT
