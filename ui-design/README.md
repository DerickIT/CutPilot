# CutPilot Alpha v0.5 UI 设计交付包

这是针对 CutPilot Alpha v0.4 规格 `docs/02-UX-PAGES.md` 制作的视觉与交互设计，不是完成的产品前端。

## 交付内容

- `screens/01...06`：六个一级页面，1512×982 桌面参考图。
- `screens/07...11`：导入、云服务隐私授权、失败恢复、导出完成、清理缓存五种弹窗状态。
- `prototype.html`：可离线打开的单文件交互式视觉原型；左侧导航、部分按钮可切换页面或弹窗。示例数据不代表后端实际运行。
- `DESIGN-SYSTEM.md`：颜色、字体、间距、组件、动效及可访问性规则。
- `PAGE-INTERACTIONS.md`：逐页交互、状态切换和后端调用映射。
- `AGENT-IMPLEMENTATION.md`：开发 Agent 执行指令和验收清单。
- `reference/`：AI 生成的艺术概念板，用来参考品牌气质；**精确实施以 screens + 规格文档为准**。

## 开发 Agent 使用顺序

1. 阅读项目原有 `docs/01-PRD.md`、`docs/02-UX-PAGES.md`、`docs/04-CONTRACTS.md`。
2. 阅读本包 `DESIGN-SYSTEM.md` 和 `PAGE-INTERACTIONS.md`。
3. 打开 `prototype.html` 并按 `screens/` 对照实现 Svelte 5 页面。
4. 使用真实后端服务取代示例数据；不可复制原型里的假状态与运行版本到真实产品。
5. 由独立 QA Agent 检查全状态、键盘操作、错误恢复和截图差异。

## 约束

- 平台 Windows 11；视觉借鉴 Apple 的克制、留白、层次与微交互，但保留 Windows 自然窗口行为。
- 不包含 Timeline 页面，也不要创建隐藏的可见轨道编辑器。
- 用户可以看到 Agent **行动计划、决策摘要、工具执行记录和进度**；不要声称展示模型的私有内部思维。
- 所有本地依赖的“已就绪”、模型测试“通过”、视频进度等均必须由 Go 提供真实状态。
- 设计稿中的封面、人物图、路径、版本号和项目名称均是视觉示意。
