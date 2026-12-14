# Svelte 前端：工作台框架切片

本轮按用户授权在 `frontend/` 原地替换 React 入口，采用 Bun 1.4.4、Svelte 5.53.7、Vite 6.4.4、Skeleton 4.15.2、Tailwind 4.3.5。Skeleton FileUpload 实际参与文件选择，不是仅安装依赖或贴主题。

## 已实现范围

- 真实空状态、统一字体/间距 tokens、响应式内容准备页；
- 中文/多行文稿页面草稿、字符统计；
- 本机 UTF-8 `.txt` / `.md` 文件读入页面草稿（上限 1 MiB、BOM/换行规范化、拒绝非法编码、覆盖前确认、错误保留旧稿）；
- 本机视频文件选择 UI、文件名展示、替换与类型拒绝；
- 五步创作流程导航：当前仅准备素材可用，其余步骤明确标注待接入；
- 下一步按钮始终禁用，项目保存、视频检查与口播对齐尚未接通；无网络上传、假进度或假结果；
- 工作台顶栏、流程导航和准备区独立组件，复用 Skeleton FileUpload/Dialog 与日夜主题。

**尚未接入** Go 项目持久化、ffprobe、源视频播放、外部对齐、视觉生成与 MP4 导出。文稿与文件名均只保存在页面状态，关闭即丢失；视频文件名显示不代表导入完成。本切片不调用任何旧粗剪 API，Wails bridge 的真实接线另作协议切片。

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

浏览器测试与 Windows WebView2 验收必须分开报告。准备页与文稿导入结果见 [`../docs/verification/mvp-2026-12-14/前端框架.md`](../docs/verification/mvp-2026-12-14/前端框架.md)；本轮工作台骨架检查见 [`../docs/verification/mvp-2026-12-14/工作台骨架.md`](../docs/verification/mvp-2026-12-14/工作台骨架.md)。
