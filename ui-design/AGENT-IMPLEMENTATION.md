# 给 Claude Code / Codex 的实现与验收协议

## 开发 Agent 指令

你正在实现 CutPilot Alpha 的 Svelte 5 前端。以项目既有 PRD、技术协议、AGENTS.md/CLAUDE.md 为最高约束，结合本包进行视觉实现。

1. 先实现单一 `AppShell` 和设计 tokens，禁止在各页面重复写 Sidebar 和按钮样式。
2. 按 P01→P06 顺序搭建路由；每页从加载中、空状态、成功、失败等状态完成真实分支。
3. 截图是布局与视觉目标，不是后端数据真源。
4. 仅使用 Wails Bindings/Events 获取后端状态；网络 Key 通过 Go 写入系统安全存储。
5. 所有视频预览加载真实项目素材，不允许 mock 的人像永久进入生产代码。
6. 禁止添加可见 Timeline。Agent 思考区显示合法的**公开执行说明**与工具调用，不展示或存储私有 Chain of Thought。
7. 关键按钮必须能执行真实行为，未实现则清晰禁用/标记暂不支持，不要做虚假操作。
8. 实现 Window 125% 系统缩放、至少 1120px 内容宽度下的两列布局降级、空状态与关键弹窗。
9. 运行 lint / typecheck / build 和 E2E 页面跳转测试，并输出测试日志。

## QA Agent 独立验收

- 检查页面布局与相应 `screens/*.png` 的视觉一致性：导航宽度、色彩、字体、卡片密度、交互可见性。
- 验证 P01~P06 页面每个动作所调用的后端方法是否存在；严禁虚构 API。
- 验证 Project ID/Run ID 路由恢复和事件序号补齐。
- 测试异常输入：无视频流、损坏 MP4、无 Key、ASR 失败、Worker 退出、FFmpeg 失败、关闭重启继续。
- 检查是否把视觉示例状态写死，尤其「模型测试通过」「环境已就绪」「视频进度」。
- 检查键盘、焦点、错误可读文本、Esc 行为。
- 截图复核 1512×982 与 125% 缩放，记录可重复复现的偏差。
- 只在独立 QA 报告中标记 Pass/Fail，开发 Agent 不得自行宣布已经通过独立验收。

## 开发自检条件

- [ ] 六页均有可用路由和顶部/侧栏共同导航。
- [ ] 五个弹窗已实现。
- [ ] 模型配置安全且可验证 Tool Calling。
- [ ] 工作台使用真实项目元数据。
- [ ] 任务页面加载 SQLite Snapshot + 事件续传。
- [ ] 错误和中断状态能复用已成功产物继续。
- [ ] 不含可见 Timeline。
- [ ] 没有伪造 AI 私有推理过程。
- [ ] 颜色与交互符合设计 tokens。

## 直接交给开发 Agent 的提示词

“请先阅读项目的 PRD、页面规格、API 契约，以及 CutPilot-UI-Design-v0.5 的 README、DESIGN-SYSTEM、PAGE-INTERACTIONS 和 AGENT-IMPLEMENTATION。以 screens 中的 11 张大屏 PNG 为视觉目标，使用 Svelte 5 + TypeScript 实现六个一级页面与五个弹窗；以项目后端契约为唯一数据真源。先列出与旧 UI 的差异、设计系统组件清单和任务拆分，再实施。不得增加 Timeline，不得伪造 Agent 推理内容，不得将样例状态写死。每个页面完成后由独立验收 Agent 进行截图和交互验证。”
