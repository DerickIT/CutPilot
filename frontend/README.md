# Svelte 前端：工作台框架切片

本轮按用户授权在 `frontend/` 原地替换 React 入口，采用 Bun 1.4.4、Svelte 5.53.7、Vite 6.4.4、Skeleton 4.15.2、Tailwind 4.3.5。Skeleton FileUpload 实际参与文件选择，不是仅安装依赖或贴主题。

## 已实现范围

- 真实空状态、统一字体/间距 tokens、响应式内容准备页；
- 中文/多行文稿页面草稿、字符统计；
- 本机文件选择 UI、文件名展示、替换与类型拒绝；
- 对齐按钮始终禁用，无网络上传、假进度或假结果。

**尚未接入** Go 项目持久化、文稿文件导入、ffprobe、源视频播放、外部对齐、视觉生成与 MP4 导出。草稿关闭即丢失；文件名显示不代表导入完成。本切片不调用任何旧粗剪 API，Wails bridge 的真实接线另作协议切片。

## 命令（仓库根执行）

```text
bun install --cwd frontend --frozen-lockfile
bun run --cwd frontend lint
bun run --cwd frontend test
bun run --cwd frontend build
bun run --cwd frontend dev --host 127.0.0.1 --port 19245 --strictPort
task build
```

`build` 先运行 svelte-check，再由 Vite 构建 `dist`；Wails 使用 `base: './'` 和现有 runtime 插件。根构建默认使用 Bun。不要在仓库根执行无 `--cwd frontend` 的依赖安装。

旧 React 源码及其未提交改动暂存于 `legacy-react/`，不参与新版构建或测试；它只供逐模块迁移参考，不能作为新版通过的证据。生成 bindings 保留原路径，不手工改写。

浏览器测试与 Windows WebView2 验收必须分开报告。结果见 [`../docs/verification/mvp-2026-12-14/前端框架.md`](../docs/verification/mvp-2026-12-14/前端框架.md)。
