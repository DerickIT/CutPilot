# CutPilot Alpha · 两天交付规格包

**版本**：v0.4-implementation-spec · 2026-12-18 · Windows 11 x64 · 文档/契约包（非成品应用）

## 定义
Go + Wails 3 + Svelte 5 客户端，内置 Pi SDK Agent（Node Worker），通过 ASR 获取用户口播内容，由 Agent 规划少量 Remotion 动效，FFmpeg 本机合成视频。无时间线编辑器。用户可查看可公开的决策摘要、工具事件和合成进度，失败后按阶段恢复。交付可安装的 Windows NSIS 安装程序。

## 三个已确定决策
- [ADR-011](docs/adr/011-guided-editing.md)：自动分析并提出建议，由用户选择、补充并确认当前版本后自动执行。云数据授权与制作确认互不替代；Alpha 不支持破坏性剪切、覆盖或删除原素材。
- Remotion 仅负责动效短片；Go 管理 FFmpeg 最终合成。
- 两天内以离线运行依赖完备的 Windows 独立安装包为目标；云端 AI 请求仍需网络及用户 Key。

## 先读顺序
1. `docs/01-PRD.md`：产品范围和优先级
2. `docs/02-UX-PAGES.md`：页面交互与状态
3. `docs/03-ARCHITECTURE.md`：进程、权责、调用链
4. `docs/04-CONTRACTS.md`：接口、事件和模型
5. `docs/05-WORKFLOW-RECOVERY.md`：阶段恢复、幂等
6. `docs/06-AI-AGENT.md`：Pi 配置、工具与权限
7. `docs/07-MEDIA-PIPELINE.md`：ASR、Remotion、FFmpeg
8. `docs/08-WINDOWS-PACKAGING.md`：环境与发行
9. `docs/09-ACCEPTANCE.md`：验收标准、缺陷等级
10. `docs/10-TWO-DAY-PLAN.md`：实施顺序和降级
11. `docs/16-REPO-STRUCTURE.md`：推荐完整目录层级
12. `AGENTS.md`、`CLAUDE.md`、`docs/11-DEV-REVIEW-PROTOCOL.md`
13. [协作剪辑设计与六项调研](docs/18-GUIDED-EDITING.md)：剪辑知识、模板准入、用户审阅和质量策略；接口以 04、恢复以 05、验收以 09 为准。均为实现目标，不表示已完成业务开发。

## UI 设计依据

设计与现有规格的差异、P01–P06 / D01–D05 的状态与绑定映射、实现前缺口见 [UI 设计对齐](docs/17-UI-DESIGN-ALIGNMENT.md)。UI 版本为 v0.5，不代表将产品冻结范围从 v0.4 扩大。

`ui-design/` 是 UI v0.5 设计交付包，正式屏幕、设计系统和逐页交互已纳入 `docs/02-UX-PAGES.md`，验收要求见 `docs/09-ACCEPTANCE.md`。开始 UI 工作前，开发者必须阅读 `ui-design/README.md`、`DESIGN-SYSTEM.md`、`PAGE-INTERACTIONS.md` 和 `AGENT-IMPLEMENTATION.md`，逐一对照 `screens/01…11`。`reference/` 只作氛围参考，`prototype.html` 只作视觉/交互演示，任何示例状态、路径、模板、项目或数据都不可当成产品事实。页面行为最终服从 PRD、技术协议、安全边界及真实 Go 后端状态；实现开始前先列出页面组件、状态分支和绑定映射，不以静态 UI 代替真实功能。

## 使用方式
- 开发 Agent：严格遵守 `AGENTS.md`、任务卡和契约，先开发一个真实端到端闭环。
- 验收 Agent：独立阅读 `QA_AGENTS.md` 和验收规格，以实际运行和证据进行验收，不以开发报告替代测试。
- **当前 ZIP 是全套规划、示例 Schema、Windows 检查脚本与提示词，不声称已实现 Wails 程序。**

## 最小闭环
导入 30–60 秒中文 MP4 → ffprobe → 主动授权 → ASR → Pi 提交有依据的候选方案 → 用户选择并确认 → Remotion 生成 1 个 Alpha Overlay → FFmpeg 保留原音叠加 Overlay/基础字幕 → ffprobe 验证 → 保存 Run/Step/Artifact → 关闭重开可恢复。

## 不做
完整视频参考风格复刻、MotionGit 模板安装、任意模型生成执行 JS、TTS、生图、复杂口误剪辑、多轨时间线、云端渲染、用户账户、自动更新、跨平台正式发行。

## Windows 本机依赖
参见 `scripts/inspect-windows.ps1`：仅靠历史对话不能确认当前真实的 `go version`、Node、Bun、GPU、磁盘或 NSIS 状态，**必须先运行检查并让两名 Agent 读取输出**。Wails v3 官方页面当前要求 Go 1.26+，参见 `docs/12-SOURCES.md`。

## 必须产物
`bin/CutPilot-<arch>-installer.exe`（名称以官方任务实际输出为准）、安装清单、哈希、环境快照、`QA-REPORT.md`、`evidence/` 目录（本规范包仅提供其模板）。
