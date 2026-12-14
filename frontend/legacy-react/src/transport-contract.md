# 旧 React transport 契约说明

- 本文件只记录旧粗剪前端 transport，不是新版协议。
- 新版目标与协议见 `docs/数据模型与协议.md`；该文档未标记冻结前禁止新版跨层实现。
- 当前 P0 旧协议仅用于迁移评估；fixture 只允许测试，不可作为新产品运行状态。

## Wire 约定

所有 response 使用：

```ts
interface TransportResponse<T> {
  ok: boolean
  data?: T
  warnings?: string[]
  error?: { code: string; path?: string; message: string; hint?: string }
}
```

成功响应不能包含 error，失败响应不能包含 data。`revision` 和微秒时间在 wire 层使用十进制字符串，进入 TypeScript 后转换为 `bigint`。

## P0 能力

当前能力标识保持英文，以匹配 Go 和 generated bindings。系统文件选择器已由 Go facade 提供，但前端尚未接入完整导入向导：

```text
project_summary
get_transcript_range
find_words
get_scene_plan
get_timeline
search_templates
get_template_schema
get_cleanup_proposals
inspect_preview_frame
dispatch_turn
import_project
```

P0 后续需要补齐 job 能力：`CreateJob`、`GetJob`、`ListJobs`、`CancelJob`、`RetryJob` 和 `ArtifactCurrent`。方法签名冻结后只能从 Go 生成 binding，不能由前端猜测。

## 状态原则

真实 transport 模式中，成功 mutation 后必须重新读取 Go projection。前端 reducer 只能保存交互态、选择态和 fixture fallback，不能成为规范项目状态。

fixture transport 必须明确返回 `fixture_only`、`preview_unavailable` 等状态，不得伪装为真实媒体导入、预览或导出成功。
