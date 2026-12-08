# CutPilot 项目管理与 Agent 协作

CutPilot 使用 GitHub Project `CutPilotPM` 管理用户可见的功能、Bug、Spike 和技术债，使用仓库文档管理架构、接口、验收证据和 Agent 交接。看板回答“现在做什么、谁在做、卡在哪里”，仓库回答“应该怎样做、凭什么算完成、怎样回滚”。

## 为什么 AI 项目仍需要看板

AI 可以快速编写代码，但不会自动解决任务边界、基线漂移、重复实现、脏 worktree、接口冲突和完成证据缺失。看板把这些状态公开出来，减少多个 Agent 同时做同一件事，也让下一次会话能从 Issue、PR 和 commit 继续，而不是依赖聊天记录。

看板不替代工程判断。Issue 的状态不能证明实现完成，设计稿不能替代测试，Agent 的自报结果也不能替代集成审查。只有代码、测试或 Spike 证据、项目清单和交接文档都进入 `main`，项目条目才能标记为 `Done`。

## CutPilotPM 的使用规则

项目状态使用：

```text
Todo → In progress → Done
                  ↘（保留 In progress，并记录阻塞原因）
```

`Priority` 使用 `P0`、`P1`、`P2`：P0 阻塞主流程、发布或安全；P1 是当前里程碑必须完成的工作；P2 可以排在当前垂直切片之后。

每个 Issue 必须包含用户场景或复现步骤、Checklist ID、负责人、允许和排除路径、基线 commit、依赖、风险、回滚方式、验收条件、测试/fixture/Spike 证据要求，以及关联分支、PR 和最终 commit。

## Agent 生命周期

1. 集成负责人先创建或确认 Issue，并把它加入 `CutPilotPM`。
2. Issue 具备用户场景、基线、路径、验收和回滚信息后，才从 `Todo` 改为 `In progress`。
3. Agent 建立一个独立 worktree 和分支，在 `TASK-REGISTER.md` 预留路径；一个任务只能有一个 worktree 和一个 PR。
4. Agent 在开始编码前回报假设、影响路径、Checklist ID、测试计划和风险。发现路径冲突、过期基线、契约不清或安全问题时，暂停并记录阻塞，不自行扩大范围。
5. Agent 提交 conventional commit，运行任务要求的测试，更新 `PROJECT-CHECKLIST.md` 和 `CURRENT-HANDOFF.md`，并在 PR/Issue 中粘贴精确输出。脏 worktree、未测代码和设计稿不能标记完成。
6. 集成负责人检查 diff、路径所有权、测试、fixture、文档、依赖和回滚；通过后合并到 `main`，更新 Issue 的 PR/commit 链接，最后才把项目条目标记为 `Done`。

## Issue、任务登记和文档的分工

| 位置 | 记录内容 | 是否能单独证明完成 |
| --- | --- | --- |
| `CutPilotPM` / GitHub Issue | 用户目标、优先级、负责人、状态、阻塞、PR 链接 | 不能 |
| `TASK-REGISTER.md` | worktree、分支、基线、路径预留和任务状态 | 不能 |
| `PROJECT-CHECKLIST.md` | checklist 的证据状态和合并 checkpoint | 只有与 commit/证据一起才可以 |
| `CURRENT-HANDOFF.md` | 当前集成点、测试输出、未决风险和下一任务 | 只有与 commit/证据一起才可以 |
| ADR、RFC、contracts | 产品决定、架构边界和跨层接口 | 设计证据，不等同于实现完成 |
| PR 和 commit | 可审查的实现、测试和变更历史 | 由集成负责人审核后才可以 |

## Bug、Spike 与阻塞

- Bug 使用 `bug` 标签，必须写清复现条件、期望行为、实际行为和影响范围。
- Spike 必须只有一个问题、一个负责人、一个时间盒和一个结果文件；结果只能是 `PASS`、`FAIL` 或 `UNKNOWN`。
- `UNKNOWN` 不是生产实现许可。外部依赖、平台能力、许可证或性能尚未验证时，相关 Issue 保持未完成。
- 阻塞 Issue 不要伪造进度。保留 `In progress`，写明阻塞原因、需要谁决策以及恢复条件。

## 自动化边界

Agent 可以根据 Issue 创建分支、运行测试、提交 PR 草稿和回报证据。Agent 不得自动合并 `main`、关闭仍有未解决风险的 Issue、把设计状态改成 `Done`、跳过 RFC/契约审查或把未验证的性能/许可证声明写成事实。任何自动化都必须留下 Issue、PR、commit 和测试输出的可追踪链接。

## 当前默认顺序

优先完成阻塞桌面运行环境的 Wails spike，再完成前端组件和 fixture 流程；Remotion、SQLite、canonical schema、knowledge/citation 和 scene plan 按依赖关系分批推进。新 Agent 从最新 `origin/main` 和下一个未阻塞 Issue 开始，不从旧 dirty worktree 或聊天记录开始。
