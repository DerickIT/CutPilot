# 04 · API / RPC / Schema 合同

此文以 `docs/contracts/*.schema.json` 为字段真源；示例与代码必须保持同步。正式实现对所有外来数据采用 JSON Schema 校验，附带领域不变量校验。

## Go ↔ Node：JSONL v1
Envelope：
```json
{"v":1,"kind":"request","id":"go-0001","method":"agent.start","params":{"run_id":"run_01","project_id":"prj_01","instruction":"增加章节标题","model_profile_id":"primary"}}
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
| Go→Node | `agent.start` | run_id, project_id, instruction, model_profile_id → accepted |
| Go→Node | `agent.abort` | run_id → acknowledged |
| Go→Node | `render.segment` | scene id、template、props、帧数、输出路径（仅 Go 分配）→ artifact |
| Go→Node | `worker.shutdown` | grace_ms → accepted |
| Node→Go | `project.get` | run_id → ProjectContext（绝无 secret） |
| Node→Go | `transcript.get` | run_id, from_ms?, to_ms? → chunks（限制体积） |
| Node→Go | `templates.list` | run_id → 模板 Catalog |
| Node→Go | `plan.submit` | run_id, proposal_id, base_revision, plan → accepted/rejected |
| Node→Go | `workflow.status` | run_id → stage、状态摘要 |

`agent.start` 的 request ack 只是接收成功；Agent 最终完成以 `agent.settled` 和已提交合法 Plan 为准。Pi 事件映射到 Go 持久化事件时不得把原始内部推理文本当契约。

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
{"seq":42,"run_id":"run_01","at":"2026-12-18T15:00:00Z","type":"render.progress","stage":"render","payload":{"scene_id":"scene_01","rendered_frames":34,"total_frames":66}}
```
Go 写完关键事件的 SQLite 事务后再向 Wails 广播；UI `ListEvents(after_seq)` 可补齐丢失事件。`render.progress` 为可节流日志，`stage.completed` 为不可丢事务事件。

## Wails 绑定约定
`ProjectService`: `CreateFromVideo`, `List`, `Get`, `Relink`；`RunService`: `Start`, `GetSnapshot`, `ListEvents`, `Cancel`, `Resume`；`SettingsService`: `GetPublicConfig`, `SaveLLMProfile`, `SaveASRProfile`, `TestLLM`, `TestASR`, `SetSecret`, `DeleteSecret`, `RuntimeStatus`。
- `SetSecret` 写入 Key 安全存储，不允许 `GetSecret` 直接回明文。
- 所有长操作立刻返回 run_id/job_id；`Wails Events` 发增量；禁止 UI 阻塞同步等待整个视频编码。

## 文件协议
`transcript.json`：`schema_version, source_hash, provider, model, segments:[{start_ms,end_ms,text}], words?`；若逐字不可靠可使用 segment 字幕。
`edit-plan.json`：采用 `edit-plan.schema.json`。
`artifact.json`：记录 SHA256、size、duration_ms、codec、has_alpha、template_version、input_hash；真实文件与元数据一致才认为成功。

## 必测
错协议版本、超大消息、非法 JSON、重入 Run、plan 重复提交、相同 ID 内容冲突、路径穿越、跨 project_id 访问、Worker 重启后 pending 请求超时释放。
