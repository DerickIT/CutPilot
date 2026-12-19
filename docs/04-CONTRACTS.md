# 04 · API / RPC / Schema 合同

此文以 `docs/contracts/*.schema.json` 为字段真源；示例与代码必须保持同步。正式实现对所有外来数据采用 JSON Schema 校验，附带领域不变量校验。

## Go ↔ Node：JSONL v1
Envelope：
```json
{"v":1,"kind":"request","id":"go-0001","method":"agent.start","params":{"run_id":"run_01","project_id":"prj_01","instruction":"增加章节标题","model_profile_id":"primary","profile":{"model_id":"offline-model","base_url":"https://offline.invalid/v1","apiKey":"synthetic-only","max_output_tokens":4096}}}
```
Response：
```json
{"v":1,"kind":"response","id":"go-0001","ok":true,"result":{"accepted":true}}
```
Event：
```json
{"v":1,"kind":"event","event":"agent.tool.started","run_id":"run_01","payload":{"tool":"templates.list","call_id":"call_1"}}
```
**约束**：一行一个 UTF-8 JSON，<=1 MiB；`id` 唯一，连接重置后不复用相同 pending 请求；所有请求都在协商版本下解析。输出顺序≠业务事件顺序，Go 持久化产生 seq；Worker stdout 不写普通日志。

## RPC 方法及方向
| 方向 | 方法 | 参数/结果 |
|---|---|---|
| Go→Node | `worker.hello` | version、capabilities、runtime paths |
| Go→Node | `agent.start` | run_id, project_id, instruction, model_profile_id, profile → accepted；profile 仅可由宿主装配，不得记入日志或事件 |
| Go→Node | `agent.abort` | run_id → acknowledged |
| Go→Node | `render.segment` | scene id、template、props、帧数、输出路径（仅 Go 分配）→ artifact |
| Go→Node | `worker.shutdown` | grace_ms → accepted |
| Node→Go | `project.get` | run_id → ProjectContext（绝无 secret） |
| Node→Go | `transcript.get` | run_id, from_ms?, to_ms? → chunks（限制体积） |
| Node→Go | `templates.list` | run_id → 模板 Catalog |
| Node→Go | `plan.submit` | run_id, attempt_id, proposal_id, base_revision, plan, summary, evidence → 持久化候选回执，绝非执行许可 |
| Node→Go | `workflow.status` | run_id → stage、status、cloud_authorized（仅桥接层使用，模型只读前两项） |

I3：`transcript.get` 可传全局零基 `cursor`，返回 `segments[{index,start_ms,end_ms,text}]` 和可空 `next_cursor`，每页不超过 5000 字。`render.segment` 需 `remotion_chapter_v1`，传 `run_id,scene_id,template_id,props,width,height,fps,duration_frames,output_path,runtime`，runtime 含宿主固定的 `browserExecutable,fontPath,outputRoot`。`render.progress` 仅表示成图/编码进度；只有终态响应、Go 验证和完成事务才可显示成片。见 [合成示例](contracts/examples/rpc-samples.jsonl)。

`agent.start` 的 request ack 只是接收成功；Agent 最终完成以 `agent.settled` 和已提交合法 Plan 为准。Pi 事件映射到 Go 持久化事件时不得把原始内部推理文本当契约。

模型设置可填 HTTPS 基地址或完整的 `/chat/completions` 地址。Go 将两种输入统一为实际 POST 端点，分别用于诊断和工程分析的 D02 授权（两种用途不得互用）；传给 Pi 的 `profile.base_url` 去掉该路由，由 SDK 追加一次。只绑定过基地址的旧授权须重新确认。

## 提议与确认（ADR-011，设计契约）

JSONL 信封仍为 v1，`worker.hello` 双方须协商 `guided_review_v1` 能力；缺失则禁止启动该规划流程，不回退为自动渲染。五个工具不增加确认权限。Go 以 `agent.start` 的请求 ID 标识规划 attempt；由 Worker 桥接层（非模型）将其作为 `attempt_id` 注入本次 `plan.submit` 参数和 `agent.settled` 的 payload，成功结束需 `ok:true`。Go 核对当前连接、Run、attempt，拒绝过期提交与事件。`project.get` 只读返回当前 Run 的 `base_revision`、画幅、时长等最小上下文；`transcript.get` 分页保留全局零基段号。

- [plan.submit 参数](contracts/plan-submit.schema.json) 引用原 EditPlan v1（`$id` 映射本地文件，不联网）。外层版本、plan.base_revision 和 Go 当前 Run 版本须一致；校验项目与当前调用归属。每个唯一 scene 恰有一条 evidence，段号须存在且原文时段与场景有交集；空场景对应空数组。原句及起止时间从绑定的 transcript 取，不信任模型复述。`summary` 和 `reason` 仅限公开、非空、纯文本的内容概括和采用理由，不接收私有推理。字幕开关为全片建议，不伪造局部引文。
- `plan.submit` 回执 `{accepted:true,proposal_id,revision}`。同 `(run_id,proposal_id)` 同内容先重放原回执，不重新加版本；异内容 `E_CONFLICT`。提交后等待该 attempt 成功 `agent.settled`，再发布待确认快照。模型不能提交 `approved` 或自行确认。
- `RunService.Start(projectID,instruction,requestID)`：可空需求，显式点击获取建议；按项目和请求 ID 幂等。`RunService.ReviewPlan(command)` 只在 Wails→Go 暴露，[输入 Schema](contracts/review-command.schema.json)。所有命令先校验当前工程/Run、再按 `(run_id,request_id)` 检查幂等，同载荷返回原回执，异载荷或非当前版本/状态返回 `E_CONFLICT`。前端在响应丢失时复用同一 ID，收到回执后以最新快照为准。
- `select` 只传当前候选 scene ID 子集与字幕开关，Go 保持候选顺序、原音和其它字段，重验后生成新 revision；空集合仅在保留字幕时合法。`regenerate` 提交新的非空完整需求，明确可能重新计费；开始时递增版本并使旧候选不可批准，随后新提交以递增后的版本为基准。`confirm` 只传引用，不夹带计划、选择或需求；Go 复核已展示版本、输入及可用能力，固化最终 EditPlan。三个动作只接受 `awaiting_confirmation` 的当前版本（已处理的同 ID 重放除外）。返回 `{run_id,revision,status}`，不阻塞等待模型或渲染；确认不增版本。首次展示默认包含候选全部场景和原字幕开关，不表示批准。若用户撤销全部内容，空选择只在前端草稿中存在，禁止确认旧版本。取消用 `Cancel`，不增加模型方法。
- `GetSnapshot` 至少返回 `project_id,run_id,status,stage,last_seq,review`。`review` 无候选时为 null，否则含 `revision,proposal_id,summary,evidence,scene_ids,captions_enabled,effective_plan,approved_revision`；含所有可选场景的候选及回查后的段号/原句/时间，另给当前选择派生的 `effective_plan`。批准前 `approved_revision=null`。关键事件 `plan.proposed / plan.review_ready / plan.selection_changed / plan.regeneration_requested / plan.confirmed` 只带必要 ID、版本和状态，正文留工程快照，不进日志。重放只刷新视图，不能触发命令。
- [合成样例](contracts/examples/plan-review.json)：`submit` → 成功 settled → `review`（快照片段）→ `select` → `after_select` → `confirm`；`alternative_regenerate` 与确认二选一。此例撤选标题保留字幕，最终 `scenes=[]`，不得调 `render.segment`。示例不是实际模型输出。

## 错误信封
```json
{"v":1,"kind":"response","id":"go-0001","ok":false,"error":{"code":"E_SCHEMA_INVALID","message":"scene start_ms outside duration","retryable":false}}
```
错误类型：`E_SCHEMA_INVALID`、`E_MODEL_CONFIG`、`E_AUTH`、`E_MODEL_TOOLS`、`E_ASR_UNAVAILABLE`、`E_PATH_FORBIDDEN`、`E_RENDER_FAILED`、`E_FFMPEG_FAILED`、`E_ARTIFACT_INVALID`、`E_WORKER_EXITED`、`E_CANCELLED`、`E_CONFLICT`、`E_INTERNAL`。

## EditPlan 合同
```json
{
  "schema_version":1,"project_id":"prj_01","base_revision":0,
  "output":{"width":1080,"height":1920,"fps":30},
  "scenes":[{"id":"scene_01","template_id":"chapter-title@1","start_ms":2000,"duration_ms":2200,"props":{"title":"为什么运气可以训练"}}],
  "captions":{"enabled":true,"style_id":"basic-ass"},
  "audio":{"preserve_original":true,"bgm_asset_id":null}
}
```
约束：`scenes <= 8`（Alpha）、`duration_ms >= 300`、`start_ms >= 0`、`start_ms+duration_ms <= duration`、只允许内置模板 ID、`fps=30`、总分辨率只能用验收预设；禁止 props 中脚本、路径或 URL 诱导 Worker 下载。

## RunEvent 合同
```json
{"seq":42,"run_id":"run_0123456789abcdef0123456789abcdef_fedcba9876543210fedcba9876543210","at":"2026-12-18T15:00:00Z","type":"agent.tool.finished","stage":"plan","payload":{"tool":"transcript.get","ok":true}}
```
Go 提交 SQLite 事务后才发送 Wails `cutpilot:run-changed`，仅携带 `{run_id}`。广播是刷新提示，可以重复或丢失。UI 先取快照，再从 0 或已读游标补齐，订阅后再查一次；事件超过快照 `last_seq` 时重读快照。`RunService.ListEvents(runID, afterSeq)` 返回 `seq > afterSeq` 的升序数组，每页最多 256 条，取本页末序号继续；同一工程的不同 Run 可造成序号间隙。切换任务不沿用游标。`render.progress` 为内存进度，不写可靠事件；`stage.completed` 与阶段状态同事务。

`plan` 阶段公开投影：`agent.tool.started {tool}`、`agent.tool.finished {tool,ok}`、`agent.usage {input_tokens,output_tokens,total_tokens,cost?}`。只接受当前租约、连接及规划尝试；仅保留五个工具名和提供的用量，不保留调用 ID、入参、模型文本或凭据。无用量不推算。示例见 `contracts/examples/run-events.json`；`request` 和 `response` 仅用于对照，绑定实参为两个位置参数，返回值直接是 `response` 内的数组。

## Wails 绑定约定
`ProjectService`: `PickVideo`, `CreateFromVideo`, `List`, `Get`, `Relink`；`PreviewService`: `Open`, `OpenOutput`, `Close`；`RunService`: `Start`, `Latest`, `Readiness`, `ReviewPlan`, `GetSnapshot`, `ListEvents`, `Cancel`, `Resume`；`SettingsService`: `RuntimeStatus`；`AIService`: `GetPublicConfig`, `SaveLLMProfile`, `SaveASRProfile`, `TestLLM`, `TestASR`, `SetSecret`, `DeleteSecret`, `PresentConsent`, `AcceptConsent`, `DismissConsent`, `RevokeConsent`。I4 未接入 `Relink/TestASR`，不是已交付能力。`Latest(projectID)` 返回最近任务 ID 或空串；`Readiness(projectID)` 仅返回 `ready,reason,chapter_title,asr_consent,llm_consent`，ready 不代替同意。`Start` 成功返回 run ID。`TestLLM` 使用独立的一次合成测试授权，最多四次请求，结果仅在本进程且配置/密钥未变时有效。
- 例如 `PreviewService.Open("prj_0123456789abcdef0123456789abcdef")` → `/media/<opaque>.mp4`。原片只在本机同源资产服务读取，支持 GET/HEAD 和 Range；切换时先撤销旧地址，失败不回退。离开时 `PreviewService.Close("/media/<opaque>.mp4")` 仅撤销匹配地址。不得将地址写入日志或传给 Worker。
- `PreviewService.OpenOutput(projectID, runID)` 只接受 ID。Go 从同一工程 SQLite 读取对应批准、已完成的 verify 检查点和登记的 MP4，复核 exports 路径、大小、SHA256 后返回独立可撤销的同源 Range 地址。原片、成片各一个槽位；跨工程失效，不接受 UI 文件路径。
- `RunService.Cancel(runID)` 取消本机或无占用的可取消任务；重复取消不重派发。已发出的云请求可能计费。`RunService.Resume(runID)` 只允许已批准、已中断、无执行者且输入复核通过的本地制作，提交租约后才派发；两个方法均无成功返回体。不在重开或补齐事件时重发云请求。
- `SetSecret` 写入 Key 安全存储，不允许 `GetSecret` 直接回明文。
- 所有长操作立刻返回 run_id/job_id；`Wails Events` 发增量；禁止 UI 阻塞同步等待整个视频编码。

## 文件协议
`transcript.json`：`schema_version, source_hash, provider, model, segments:[{start_ms,end_ms,text}], words?`；若逐字不可靠可使用 segment 字幕。
`edit-plan.json`：采用 `edit-plan.schema.json`。
`artifact.json`：记录 SHA256、size、duration_ms、codec、has_alpha、template_version、input_hash；真实文件与元数据一致才认为成功。

## 必测
错协议版本、超大消息、非法 JSON、重入 Run、plan 重复提交、相同 ID 内容冲突、路径穿越、跨 project_id 访问、Worker 重启后 pending 请求超时释放。
