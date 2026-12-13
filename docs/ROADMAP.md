# CutPilot 交付路线图

- 当前产品：P0 可用粗剪原型
- 当前平台：Windows 桌面
- P0 唯一验收入口：[`contracts/p0-rough-cut.md`](contracts/p0-rough-cut.md)
- 当前实现状态：基础层和部分编辑能力已完成，真实桌面闭环及前端收口未完成
- 当前产品策略：先收缩为一条可完成的本地口播粗剪路径，再扩展场景化适配
- P1 场景化设计：[`场景化适配设计-P1.md`](场景化适配设计-P1.md)

## M0：已验证基础

目标是建立可测试的桌面壳、Go 编辑域、Wails transport、媒体边界和渲染基础。

当前结果：

- Go 编辑域、revision、Turn、snapshot、ripple mapping 已有实现；
- SQLite 项目持久化基础已实现；
- 本地媒体摘要、ffprobe 边界和严格 timed JSON 已实现；
- 本地 faster-whisper ASR 路径已接入代码，运行时模型依赖和 Windows 桌面流程仍需验证；
- Wails 生成 binding 和 TypeScript transport 已对齐；
- render plan 和固定 FFmpeg argv 已实现；
- 真实 Windows 媒体导入、预览、导出和 clean-install 证据仍待完成。

## M1：P0 可用粗剪原型

用户导入一条本地中文口播视频和一份严格 timed JSON，修改转写文字，选择源区间删除，得到连续拼接的时间线和同步字幕，预览当前修订，导出本地 1080p H.264 MP4，关闭后重新打开项目继续编辑。

P0 必须满足：

1. 创建或打开一个干净的单视频项目；
2. 使用 Unicode Windows 路径导入真实视频；
3. 严格拒绝非法转写并且不产生半个项目；
4. 修改文字不改变媒体时长；
5. 删除中间 8 秒后媒体、字幕和时间线共同缩短 8 秒；
6. 预览和导出共享同一份 render plan；
7. 取消、失败和旧 revision 产物不污染规范项目状态；
8. 关闭并重新打开后保留 revision、词、片段和 Turn 历史。

### M1 当前剩余工作

- 收缩正式 UI，只保留欢迎页、导入、编辑工作区和导出任务状态；
- 拆分前端容器和状态边界，移除未闭环能力的正式入口；
- 完成前端视频和 timed transcript 输入及导入后的干净项目生命周期；
- 完成前端文字编辑和 ripple 删除的真实 transport 闭环；
- 验证 FFmpeg 对 retained segments 的真实 trim/concat；
- 完成 preview/export executor、job 进度、取消、失败、重试和 artifact current；
- 完成 Wails 退出/重开和中断任务的可理解状态；
- 完成 Windows clean-install 黄金路径验收。

## M1 后续：教育编辑能力

只有 P0 在 Windows 上通过后，才开始：

- SRT/VTT 和本地 ASR；
- 确定性章节卡片；
- cleanup proposals；
- 知识点和引用审核；
- transcript-anchored scene plan；
- 离线 fallback。

这一阶段的场景化方向由 [`场景化适配设计-P1.md`](场景化适配设计-P1.md) 约束：skill 和模板先生成带来源的 ScenePlan，用户审核后才写入 overlay。

## M2：可审核的自动剪辑助手（P1）

自动化能力建立在 P0 的规范状态、源时间映射、可撤销 Turn 和共享 render plan 上，不改变 P0 验收契约。

### M2.1：确定性剪辑建议

- 使用词级时间戳检测长停顿，默认阈值可配置，初始阈值为 1.2 秒；
- 每条建议包含稳定 ID、源区间、起止词锚点、原因和置信度；
- 建议只读生成，不直接修改规范项目状态；
- 用户可定位/试听、逐条接受或拒绝；
- 接受一条或多条建议时，以单个原子 Turn 提交 ripple 删除；
- 拒绝建议不增加项目 revision；接受后的编辑通过现有 undo/redo 恢复；
- 所有判定基于源时间，不能对已删除区间重复建议。

### M2.2：本地语音处理

- 验证本地 ASR 模型打包、首次启动和无模型时的引导；
- ASR 任务提供可取消进度和可重试错误；
- 保留手动 timed JSON 导入作为稳定 fallback；
- 视频和转写始终仅在本机处理，除非未来另行设计并明确授权云端能力。

### M2.3：语义剪辑建议

- 在确定性建议稳定后，再加入本地或可选模型的重复表达、口头语和段落建议；
- 模型只能输出受 schema 校验的建议，不得输出 FFmpeg 参数、脚本或任意 Op；
- 建议必须附带证据锚点、原因和置信度，并经过领域层范围校验；
- 默认审核模式；批量规则自动剪需用户明确开启，并始终保留预览与整体撤销。

## M3：AI 教学动效

在 P0 和教育编辑契约稳定后，再实现公式、图示、重点卡片、章节和可审核的 AI scene plan。每个场景必须保留转写锚点、模板版本、输入概念和审核状态。

## M4：Agent 导演

实现预算受控的 typed tool loop、规划/校验/提交流程、增量规划和离线 fallback。该阶段不改变 P0 的规范状态原则。

## M5：批量和兼容性

在经过验证的前提下增加 `.motion` 兼容、模板批量和导出队列。未经验证的第三方格式不得被默认为兼容。

## 明确排除

当前不做复杂多机位 NLE、任意模板 JavaScript、插件市场、未经授权的素材抓取、生成式视频、无限素材来源、云端渲染和账号系统。

## 工作原则

- 一次只推进一条可验收的垂直链路；
- P0 contract 优先于旧版产品设想；
- fixture、mock 和 placeholder 不算真实完成；
- 每个需求必须能关联到代码、测试和验收证据；
- 两个 Agent 的文件边界和交接规则见 [`双Agent并行开发规则.md`](双Agent并行开发规则.md)。
