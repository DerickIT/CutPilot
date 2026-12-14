# 前端迁移状态

当前 `frontend/` 仍是旧 React 粗剪器，保留用于已有数据/功能迁移评估和当前用户未提交工作的保护。它不是新版产品的界面规范。

新版技术 spike 暂定 Bun + Svelte 5 + Vite + Skeleton UI，详见 [`../docs/开发计划.md`](../docs/开发计划.md)。完成 standalone Vite、Wails 和 WebView2 真实验证前，不得覆盖此目录、删除 npm lockfile 或声称迁移完成。

迁移过程中的约束：

- 新版生产入口禁止 fixture fallback、假预览及模拟导入/导出；
- Wails bindings 必须从 Go 生成；
- UI 状态不是规范项目状态；
- 具体 Bun 命令以 spike 验证后的 lockfile 和计划文档为准；
- 真实 Windows/WebView2 验收不能由浏览器单测替代。
