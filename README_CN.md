# Browser Bridge CLI

**用终端或 AI Agent 控制已经打开的 Chrome 或 Edge 标签页。** 扩展配对一次，就能沿用浏览器里的登录状态，在本机或另一台电脑上操作网页。

![Browser Bridge 列出标签页，在标签页 42 点击收藏，再将更新后的页面保存为 screenshot.png](docs/browser-bridge-demo.gif)

[English](README.md) · [快速开始](#快速开始) · [自适应远控](#自适应远控) · [AI Agent 技能](#ai-agent-技能) · [命令参考](docs/commands_CN.md) · [文档导航](docs/README.md) · [版本发布](https://github.com/dreamhunter2333/browser-bridge-cli/releases)

## 快速开始

以下 npm 示例需要 **Node.js 20+** 和 **Chrome 或 Edge**，支持 macOS、Windows 和 Linux。浏览器在另一台电脑上时，请看[远程部署](docs/deployment_CN.md#远程部署)。

### 1. 安装 CLI 和扩展

```bash
npm install -g browser-bridge-cli
```

在已登录目标网站的浏览器窗口里，从 [Chrome 应用商店安装 Browser Bridge](https://chromewebstore.google.com/detail/browser-bridge/cmakbjpcmibhleibmgaiflpoencnelol)。

<details>
<summary>使用 npx 或 Bun，或手动加载扩展</summary>

免全局安装时，将示例中的 `browser-bridge-cli` 换成 `npx browser-bridge-cli` 或 `bunx browser-bridge-cli`。开发推荐使用 [Bun 1.5](docs/development_CN.md#构建与测试)。

扩展与 CLI 独立发版。手动安装时，从 [Releases](https://github.com/dreamhunter2333/browser-bridge-cli/releases) 下载最新的 `browser-bridge-extension-v*.zip` 并解压。打开 `chrome://extensions` 或 `edge://extensions`，启用**开发者模式**，点击**加载已解压的扩展程序**，选择解压目录或本仓库的 `extension/` 目录。更新后记得重新加载扩展。

</details>

### 2. 配对浏览器

```bash
browser-bridge-cli pair
```

使用默认本机配置时，`pair` 会在需要时自动启动 Bridge，并输出 **6 位配对码**。每个码只能用一次，5 分钟内有效。

1. 点击 Browser Bridge 扩展图标，打开连接开关。
2. 确认 **Bridge server** 地址为 `ws://127.0.0.1:52853/ext`。
3. 输入配对码，点击 **Pair browser**，等状态变为 **Connected**。

### 3. 保存第一张截图

在已配对的浏览器中切换到普通网页。Chrome 和 Edge 会限制对浏览器内部页面和扩展商店的操作。

```bash
browser-bridge-cli tabs
browser-bridge-cli eval document.title
browser-bridge-cli screenshot -o page.png
```

`tabs` 用 `*` 标出每个窗口的活跃标签页。核对终端输出的网页标题，看到 `Saved to page.png` 后，就能在当前目录找到截图。

找不到浏览器时，运行 `browser-bridge-cli info`，检查扩展开关和服务器地址。更多情况见[常见问题](docs/deployment_CN.md#常见问题)。

## 指定标签页

用 `-t` 指定 `tabs` 列出的标签页 ID，切换标签页后仍能操作原来的页面。开头的动画里，标签页 ID 是 `42`，收藏按钮的 ID 是 `save`。

```bash
browser-bridge-cli query "button" --in-viewport -t 42
browser-bridge-cli click "#save" -t 42
browser-bridge-cli screenshot -t 42
```

请把 `42` 换成实际标签页 ID，再根据查询结果替换 `#save`，确保只匹配一个可见按钮。点击成功只表示输入已发送。打开 `screenshot.png` 查看页面变化，或在脚本里用 [`wait` 和 `snapshot`](docs/automation_CN.md#页面命令) 验证结果。

## 自适应远控

开启 `--resolution client` 后，源标签页的视口会跟随观看窗口调整。留意这段 GitHub 仓库实录中的 **About** 区域。视口宽度从 **768 缩到 767 个 CSS 像素**时，GitHub 会把它从右侧栏移到文件列表上方。

![共享的 GitHub 页面从 1280 × 720 缩到 390 × 844 再展开，蓝框标出 About 区域在双栏和单栏布局中的位置。](docs/browser-bridge-responsive.webp)

把 `42` 换成实际标签页 ID，运行命令后打开返回的 `links.tab.url`，试着拖动观看窗口的边缘。

```bash
browser-bridge-cli share links --tab 42 --resolution client
```

默认只修改固定标签链接的分辨率模式。其他模式和嵌入方式见[实时远控指南](docs/tab-sharing_CN.md#分辨率模式与-app-嵌入)。

## AI Agent 技能

配对后，可以为 Claude Code 和 Codex 安装[浏览器控制技能](skills/browser-bridge-cli/SKILL.md)。[技能安装工具](https://github.com/vercel-labs/skills#quick-start)需要 Node.js 22.20+。命令中只需保留你使用的 Agent，加 `-g` 可全局安装。

```bash
npx skills add dreamhunter2333/browser-bridge-cli --skill browser-bridge-cli -a claude-code codex
```

可以先让 Agent 试试只读操作。

> 找到标题为「版本说明」的标签页，总结这次更新的内容，把整页截图保存为 notes.png。保持标签页打开。

<details>
<summary>把重复的网页操作做成可复用的技能</summary>

安装[网站工作流技能生成器](skills/browser-bridge-cli-skill-generator/SKILL.md)，把一系列浏览器操作整理成 Agent 可以重复执行的步骤。

```bash
npx skills add dreamhunter2333/browser-bridge-cli --skill browser-bridge-cli-skill-generator -a claude-code codex
```

</details>

## 更多用法

| 任务 | 从这里开始 |
| --- | --- |
| [整理标签页与窗口](docs/commands_CN.md#标签页与分组) | 用 `tabs --group -1` 找出未分组的标签页，把相关页面编组，或将整组移到其他窗口。 |
| [自动操作网页](docs/automation_CN.md) | 查看无障碍树、填写表单、发送按键、等待结果，处理文件和对话框。 |
| [截取长页面](docs/commands_CN.md#截图pdf网络与-cookie) | 用 `screenshot --full` 截取整页，用 `--long` 滚动拼接，也可以截取指定区域或导出 PDF。 |
| [检查浏览器会话](docs/commands_CN.md) | 查询 DOM、执行 JavaScript、查看网络日志和 Cookie，或调用 CDP 并读取事件。 |
| [实时远控](docs/tab-sharing_CN.md) | 用 `share start` 生成固定标签、跟随活跃标签、可切换标签三种链接。观看端支持键鼠输入和[可选音视频](docs/tab-sharing_CN.md#可选音视频)。 |
| [切换浏览器](docs/deployment_CN.md) | 分别配对多个浏览器，用 `clients` 列出客户端，用 `switch` 切换目标。 |

运行 `browser-bridge-cli --help` 查看全部命令。要查看单个命令的参数，可以运行 `browser-bridge-cli screenshot --help`。

## 权限与隐私

配对的客户端可以使用你的登录状态，请只配对可信客户端。扩展的站点白名单限制页面操作和分组修改，但不限制列出标签页和分组、读取网络日志或 Cookie。关闭扩展开关即可断开连接。

[权限说明](docs/deployment_CN.md#权限与能力边界) · [隐私政策](PRIVACY.md) · [开发与发布](docs/development_CN.md) · MIT 许可证
