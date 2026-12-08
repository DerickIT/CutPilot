# CutPilot

CutPilot 是面向中文教育内容创作者的 Windows 桌面视频编辑项目。老师提供一条口播视频，应用逐步帮助完成转写校对、课程结构整理、知识点与引用审核、教学动效编排和本地导出。AI 提供可检查的建议，老师保留最终决定权。

```text
一条老师口播视频
        ↓
转写与词级时间
        ↓
课程结构、知识点和引用建议
        ↓
老师审核剪辑与场景计划
        ↓
字幕、公式、图示和重点动效
        ↓
预览与本地导出
```

## 当前进展

仓库目前是 v0.2 开发基线，重点是先建立可靠的桌面壳、Go 编辑域和 React 交互边界。当前成果包括：

- Wails 3 Windows 桌面壳已经合入，使用官方生成流程和 TypeScript bindings；当前发行目标是 Windows，其他平台的生成目录已移除。
- 已完成 Windows/WebView2 官方 spike：`wails3 doctor`、官方模板 build 和有界 dev 启动均有记录，详见 [`docs/verification/results/S0-01.md`](docs/verification/results/S0-01.md)。
- Go domain 已包含项目状态、时间范围校验、原子 Turn/revision、撤销基础、source-to-timeline 映射和锚点模型。
- 严格 snapshot parser 和 revision-bound jobs registry 已合入，支持拒绝未知字段、尾随 JSON、无效范围和过期 worker 结果。
- ffprobe 进程边界及部分参数和错误处理已实现；真实 VFR、HDR、旋转、断续 PTS、重连和多素材 fixture 仍在补充。
- React/TypeScript fixture 工作区已覆盖 Import → Transcript → Scene → Preview → Export 的主要交互，并通过 typed transport seam 与 fixture-backed Go facade 通信。
- UI 明确显示 `FIXTURE / MOCK` 或 `TRANSPORT / PROJECTION` 状态；当前 facade 仍是内存 fixture，不代表项目已经持久化。

功能完成状态以 [`docs/PROJECT-CHECKLIST.md`](docs/PROJECT-CHECKLIST.md) 中的证据为准。设计文档、未合并分支和 dirty worktree 都不能单独证明功能完成。

## 目标产品形态

CutPilot 面向“一条老师口播视频驱动教育编辑”的工作流：

1. 导入视频，保留本地媒体和来源信息。
2. 生成带词级时间的中文转写，支持从文字跳转到视频。
3. 提示停顿、口误和可压缩片段，由老师逐项接受、拒绝或修改。
4. 将概念、定义、公式、例题和结论绑定到原始口播片段。
5. 为章节卡片、公式、重点词、步骤卡片、图示和总结提出教学场景建议。
6. 在简化时间轴中检查主视频、动效、字幕、音效和背景音乐。
7. 预览并导出本地视频，失败时保留可恢复的编辑状态。

第一版不会直接呈现复杂的专业非线性编辑器。用户看到的是转写、场景、预览和五组简化轨道，内部则保留更丰富的时间关系、来源和修订信息。

## 已确定的技术边界

```text
React / TypeScript UI
        ↓ typed transport + generated Wails bindings
Wails 3 Windows desktop shell
        ↓
Go application / jobs / media
        ↓
Go domain：canonical project state、typed Ops、atomic Turns
        ↓
未来的本地 store 与 renderer worker
```

- Go 是项目规范状态的唯一来源；React 是投影和交互界面。
- 所有编辑通过校验后的类型化操作和原子 Turn 提交，UI 不直接修改规范项目状态。
- 时间使用有符号整数微秒，区间采用 `[start,end)`；帧率使用有理数。
- Wails shell 和 bindings 使用官方生成流程，不手写伪造 bindings。
- 默认本地处理媒体。网络能力必须明确授权、限制数据范围、支持超时和取消。
- 模板和渲染输入按不可信内容处理；不执行任意模板脚本或模型生成的 shell/FFmpeg 命令。

## 当前未完成的能力

| 能力 | 当前状态 |
| --- | --- |
| 前端测试基线 | Issue [#36](https://github.com/DerickIT/CutPilot/issues/36) 正在修复现有 fixture 测试失败；在基线稳定前不合并大版本依赖升级 |
| 正式 project projection transport | Issue [#32](https://github.com/DerickIT/CutPilot/issues/32)，等待正式 facade、wire format 和 generated binding 集成审查 |
| revision-bound jobs 与 preview controller | Issue [#29](https://github.com/DerickIT/CutPilot/issues/29)，依赖正式 transport 和 job/preview contract |
| canonical project schema v1 | Issue [#19](https://github.com/DerickIT/CutPilot/issues/19)，需要 RFC、fixture 和兼容性测试 |
| SQLite 持久化 | Issue [#20](https://github.com/DerickIT/CutPilot/issues/20)，当前只有设计 RFC，没有 SQLite driver 或 store 实现 |
| 知识与引用审核 | Issue [#21](https://github.com/DerickIT/CutPilot/issues/21)，需要 transcript anchor、source 状态和共享契约 |
| 教学 scene plan | Issue [#22](https://github.com/DerickIT/CutPilot/issues/22)，需要 typed contract、reanchor 规则和 deterministic fallback |
| Remotion runtime | Issue [#18](https://github.com/DerickIT/CutPilot/issues/18)，需要完成渲染、预览一致性和商业许可验证后才能引入 |
| 云端 TTS | Issue [#23](https://github.com/DerickIT/CutPilot/issues/23)，必须 opt-in；provider allowlist、取消、日志脱敏和音频资产流程尚未实现 |
| 媒体 fixture | Issue [#24](https://github.com/DerickIT/CutPilot/issues/24)，补充 VFR、HDR、旋转、Unicode、重连和多资产证据 |
| 安全限制 | Issue [#25](https://github.com/DerickIT/CutPilot/issues/25)，补充模板、worker、路径、网络和资源限制测试 |
| 依赖漏洞 | Issue [#26](https://github.com/DerickIT/CutPilot/issues/26)，当前 Dependabot PR 仍需在测试基线稳定后单独审查 |

Remotion 是规划中的固定版本本地渲染运行时，目前不是已安装或已发布的能力。SQLite、知识引用、scene plan 和云端 TTS 也不会因为 ADR 或 README 描述而被视为已实现。

## Windows 开发与验证

需要 Go、Node.js、npm、Wails 3 CLI 和 Windows WebView2。前端依赖使用 `frontend/package-lock.json`：

```powershell
npm ci --prefix frontend
npm --prefix frontend run lint
npm --prefix frontend test -- --run
npm --prefix frontend run build
go test ./...
go test -race ./...
go vet ./...
```

Wails 的 Windows 任务和打包配置位于 [`Taskfile.yml`](Taskfile.yml)、[`build/Taskfile.yml`](build/Taskfile.yml) 和 [`build/windows/Taskfile.yml`](build/windows/Taskfile.yml)。正式发布前仍需完成 Windows 安装包、签名、WebView2 分发和许可证审查。

当前前端测试基线有已知失败，修复跟踪于 [Issue #36](https://github.com/DerickIT/CutPilot/issues/36)。在该问题关闭前，不要把新的依赖升级测试结果与旧失败混为一谈。Remotion 运行时只有在对应 spike 和许可证审查完成后才会引入。

## 项目管理与 Agent 协作

功能、Bug、Spike 和技术债统一放在私有 GitHub Project：[CutPilotPM](https://github.com/users/DerickIT/projects/2)。每个任务从 Issue 开始，记录用户场景或复现步骤、Checklist ID、负责人、基线 commit、路径范围、验收条件、风险和回滚方式。

Agent 必须使用独立 worktree、分支和 PR，并在 [`docs/coordination/TASK-REGISTER.md`](docs/coordination/TASK-REGISTER.md) 预留路径。开始任务时把 Issue 标为 `In progress`；只有实现、测试或 Spike 证据进入 `main`，并同步更新 checklist 和 handoff 后，集成负责人才能把 Issue 标为 `Done`。

开始任务前请阅读：

1. [`AGENTS.md`](AGENTS.md)
2. [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)
3. [`docs/coordination/PROJECT-MANAGEMENT.md`](docs/coordination/PROJECT-MANAGEMENT.md)
4. [`docs/coordination/AGENT-OPERATING-PROTOCOL.md`](docs/coordination/AGENT-OPERATING-PROTOCOL.md)
5. [`docs/PROJECT-CHECKLIST.md`](docs/PROJECT-CHECKLIST.md)
6. [`docs/coordination/CURRENT-HANDOFF.md`](docs/coordination/CURRENT-HANDOFF.md)

## 范围与许可边界

第一阶段聚焦单条教师口播视频和可审核的教育编辑流程，不包含完整多机位 NLE、任意 JavaScript 模板执行、未经授权的素材抓取、云端渲染或由生成式视频取代老师讲解。基础编辑和本地导出应在离线状态下可用；云端 TTS 是可选能力，不是基础剪辑的前提。

FFmpeg、Wails、Remotion、字体、模板和外部素材的许可证及分发条件需要单独验证。Spike 的 `UNKNOWN` 结果不是生产实现许可。

## 版本

当前产品版本为 `0.2.0` 开发基线。产品版本、project schema、协议、模板和 renderer runtime 分别管理。发布前需要完成迁移、测试、许可证、Windows 打包和验收门槛。
