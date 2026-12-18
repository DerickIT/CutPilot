# 12 · 官方资料与尚待实测事实（2026-12-18）

以下是选型依据，用于开发 Agent 查阅官方最新文档。具体 SDK 参数以锁定的依赖版本为准。

1. Wails v3 安装与 Go 1.26+：https://wails.io/quick-start/installation/
2. Wails v3 Windows NSIS 打包：https://wails.io/guides/build/windows/
3. Wails v3 release notes：https://github.com/wailsapp/wails/blob/master/v3/release_notes.md
4. Pi SDK：https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md
5. Pi 项目：https://github.com/earendil-works/pi
6. Remotion renderer：https://www.remotion.dev/docs/renderer
7. Remotion 透明视频：https://www.remotion.dev/docs/transparent-videos
8. Remotion 商业许可：https://www.remotion.dev/docs/license/pricing
9. Groq Speech to Text：https://console.groq.com/docs/speech-to-text
10. Wails WebView2：https://wails.io/faq/

## 待验证
- 本机 Go/Node/Bun/Wails/NSIS 实际版本，GPU、RAM、SSD，Windows WebView2：必须本机自动检测。
- Pi SDK 包在目标版本的实际 export、工具禁止/ModelRuntime API、Windows bundle 运行与许可证：TypeScript Spike + lockfile。
- Remotion ProRes 4444 Alpha / FFmpeg filtergraph 在 Windows 11 的编码器组合：真实视频验证。
- Remotion、FFmpeg、字体、Node 商业分发授权：发行清单和许可证核查。
- Groq 中文时间戳真实准确率：真实素材人工听看检验。
- WebView2 播放 H.264 与最终输出的一致性：实机验证。
