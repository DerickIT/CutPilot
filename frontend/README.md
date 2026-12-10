# CutPilot 前端

这是 CutPilot 的 React + TypeScript 桌面界面。当前前端同时支持两种模式：

- **fixture 模式**：用于独立浏览器开发和单元测试，所有模拟结果必须明确显示为 fixture/mock；
- **真实 transport 模式**：通过 Wails 官方生成 bindings 调用 Go facade，projection 只能来自 Go 返回的数据。

## 当前状态

已完成：

- typed transport seam；
- generated Wails invoker；
- response envelope 校验；
- int64/uint64 十进制字符串和 BigInt 转换；
- project summary、transcript、timeline、template、cleanup、preview、DispatchTurn、ImportProject 的基础路由；
- fixture editor、projection mapping 和前端测试。

尚未完成：

- 前端调用 Windows 文件选择器并提交 transcript 输入；
- 导入后刷新真实项目；
- 词编辑和 ripple delete 的正式 Turn 操作；
- 真实 preview frame；
- job-based export、cancel、retry；
- 关闭/重开后的 UI 恢复。

不要把 fixture timer、CSS 预览、模拟导出或 `preview_unavailable` 当作 P0 完成。产品和实现边界见仓库根目录 `CLAUDE.md`、`AGENTS.md` 和 `docs/交付状态与验收矩阵.md`。

## 开发和验证

```text
npm ci
npm exec tsc -- --noEmit
npm test
npm run build
```

Wails 绑定由 Go 导出方法生成：

```text
wails3 generate bindings -ts -i
```

不要手工长期修改 `frontend/bindings`。Go wire struct 或服务方法改变后，由主 Agent 重新生成并审核差异。
