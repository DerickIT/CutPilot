# Kanvis Studio 3.0

> Local-first, browser-based AI video editing workbench with auto-editing skills, a CapCut-aligned timeline, built-in SVG motion catalog, AI-assisted caption editing, and pluggable render engines.

<p align="center">
  <a href="https://kanvis-chen.github.io/kanvis-site/"><strong>🌐 官方网站 (Kanvis Site)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Kanvis-chen/kanvis-studio-3.0/releases/tag/demo-videos-v3"><strong>📦 3.0 高清演示合集</strong></a>
  &nbsp;·&nbsp;
  <a href="https://x.com/kanvis_chen"><strong>𝕏 @kanvis_chen</strong></a>
</p>

Kanvis Studio is the standalone editing workbench that powers [Kanvis Video](https://github.com/Kanvis-chen/kanvis-video). It can also be embedded into other applications (Codex plugin, Obsidian plugin coming soon, or any web app via the MCP/HTTP API).

<p align="center">
  <a href="https://github.com/Kanvis-chen/kanvis-studio-3.0/releases/download/demo-videos-v3/01_ai-auto-edit-workbuddy.mp4">
    <img src="assets/demos/01_ai-auto-edit-preview.gif" alt="Kanvis Studio 3.0 AI 自动剪辑过程动态演示" width="760" />
  </a>
  <br />
  <em>Kanvis Studio 3.0 AI 自动剪辑实录预览（点击观看 1080p 高清原片）· Clone 后运行 <code>pnpm start</code> 即可体验内置演示与全屏导出。</em>
</p>

## 🎬 Kanvis Studio 3.0 演示视频合集（支持页面原地在线播放）

> 以下均为 **Kanvis Studio 3.0（含 AI 自动剪辑 / 内置 SVG 动效组件 / 全智能体 Skill）** 演示视频，**可直接在当前页面点击播放（带声音、无需下载）**；如需下载 1080p 无损原片，请前往 [demo-videos-v3 Release](https://github.com/Kanvis-chen/kanvis-studio-3.0/releases/tag/demo-videos-v3)。

### 1. AI 自动剪辑实录（WorkBuddy 横屏 · 00:20）

https://github.com/user-attachments/assets/4c16c88b-ea4b-4eb7-a468-8c5e322b85a1

### 2. AI 自动剪辑实录（Codex 5 Skill · 00:19）

https://github.com/user-attachments/assets/11bf77cd-0008-4ae2-afe1-c60c0450d37c

### 更多 3.0 演示视频（点击展开即可在线播放）

<details>
<summary><strong>3. 全智能体剪辑 Skill 实战演示（Agent 端到端自动成片 · 00:45）</strong></summary>

https://github.com/user-attachments/assets/52db338a-737f-4fc9-a1f2-e0b5394434cc

</details>

<details>
<summary><strong>4. Kanvis 动效工作台 V3：50 特效全览宣传片（00:41）</strong></summary>

https://github.com/user-attachments/assets/113de4a0-c61e-4de2-9561-9430bf00f272

</details>

<details>
<summary><strong>5. Kanvis Studio V3：数字人动态编排演示（00:40）</strong></summary>

https://github.com/user-attachments/assets/7060c854-2c4e-4805-8e04-73d1014e975d

</details>

<details>
<summary><strong>6. 开放式 AI 剪辑底层协议大公开（架构设计与协议拆解 · 03:49）</strong></summary>

https://github.com/user-attachments/assets/fc58feb6-cc1f-4834-9bf9-e970153883c2

</details>

<details>
<summary><strong>7. AI 代码可视化剪辑工作台演示（代码直出时间线预览 · 01:56）</strong></summary>

https://github.com/user-attachments/assets/63d31b92-d37c-44f8-af6a-bc21eff7885e

</details>

> 更多最新 3.0 实操片段与日常更新，可在 X（Twitter）查看：[@kanvis_chen](https://x.com/kanvis_chen)

## What it does

- **CapCut-aligned timeline** — always-visible multi-track timeline with drag, trim, ripple delete, magnetic snapping, and J/K/L playback shortcuts
- **Visual canvas** — selectable, draggable, resizable layers with live preview
- **Caption editor** — AI-assisted subtitle timing, style presets, and per-word styling
- **Multi-layer editing** — text, images, video, picture-in-picture, auto-subtitles, zoom effects, transitions
- **Three creation modes** — faceless animation, avatar presenter, real-footage enhancement
- **Local-first** — projects stay on your filesystem; no cloud required
- **Pluggable engines** — HyperFrames adapter built-in; FFmpeg and other renderers can be added
- **MCP server included** — expose editing operations to any MCP-compatible AI agent

## Quick start

Requirements: Node.js 22+, pnpm 9.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

`pnpm start` opens the browser workbench and **automatically loads** the bundled AI auto-edit demo at `demo/workbuddy-wechat-autoedit`:

- Timeline already contains the 1080p WorkBuddy WeChat walkthrough underlay, **99 synced zero-typo captions**, and **10 Kanvis original SVG motion-component cards**
- Press play / Space to watch the full cut directly without creating anything
- The monitor button **全屏演示导出** opens the fullscreen code-to-timeline AI auto-edit demo (`WorkBuddy 1080p`)
- Template center lists the official motion templates; each can be previewed and applied onto the timeline
- `pnpm start:50fx` opens the 50-shot showcase project at `demo/50fx-showcase`

The terminal prints the local URL (typically `http://127.0.0.1:19450/`).

### Open another project

`pnpm start` already passes `--project` to the CLI. To open a different folder, call the binary directly:

```bash
node ./bin/visualhyper.mjs start --project /path/to/your/project
# sample fixture
pnpm start:sample
```

## Architecture

```
packages/
├── core/                  # Project & artifact data contracts, operations
├── ui/                    # React editing interface (timeline, canvas, inspectors)
├── server/                # HTTP + MCP server, project store, preview manager
├── hyperframes-adapter/   # HyperFrames render engine integration
├── mcp-server/            # MCP protocol tools for AI agents
├── digital-human-provider # Avatar/digital-human provider boundary
└── codex-client/          # Codex embedded-app client
```

## Use as a library / embed

### Embed in a web app

The `packages/ui` React components and `packages/server` HTTP API can be composed into larger applications. See `bin/start-panel.mjs` for the standalone entry point.

### MCP integration

The built-in MCP server exposes operations like opening projects, moving clips, trimming, adding layers, and triggering renders. Configure your MCP client to point to:

```json
{
  "mcpServers": {
    "kanvis-studio": {
      "command": "node",
      "args": ["./dist/mcp-server.mjs"],
      "cwd": "/path/to/kanvis-studio"
    }
  }
}
```

### Obsidian plugin (coming soon)

We are building an Obsidian plugin that embeds Kanvis Studio directly in your vault, so you can create and edit video projects alongside your notes. Star/watch this repo for updates.

## Related projects

- [**Kanvis Video**](https://github.com/Kanvis-chen/kanvis-video) — The end-to-end AI video production Skill (includes Kanvis Studio as its built-in workbench). This is the main project if you want the full AI-powered video workflow.

## What Kanvis Studio does NOT include

This workbench focuses on editing. It intentionally does not include:

- Customer/project management, batch queues, billing, or publishing
- Commercial CapCut/JianYing draft-package importers
- Private template packs or client assets
- Hosted infrastructure or managed production service

Those capabilities live in Kanvis Video or separate commercial offerings.

## Development

```bash
pnpm install
pnpm build
pnpm test        # run unit tests
pnpm dev         # start dev server with HMR
```


## 支持作者与答疑

若本开源工作台对你有帮助，可一次性买断加入永久答疑群（399 元，不是年费），并附赠知识库。

- 说明与购买：[**介绍一下我的商业社群圈子（附开源商业方法论+实战经验）**](https://mp.weixin.qq.com/s/4dPWx-6p5-vXBbEScx5U3w)
- 付款后加微信 `CXYX011`（备注「社群」）

<p>
  <a href="https://mp.weixin.qq.com/s/4dPWx-6p5-vXBbEScx5U3w">
    <img src="assets/wechat-article-qr.png" alt="微信扫码阅读《介绍一下我的商业社群圈子（附开源商业方法论+实战经验）》" width="180" />
  </a>
  <br />
  <sub>微信扫码阅读全文：《介绍一下我的商业社群圈子（附开源商业方法论+实战经验）》</sub>
</p>

详情以文章为准，请勿仅凭此处摘要下单。

## License

MIT. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for dependency and reference notices.
