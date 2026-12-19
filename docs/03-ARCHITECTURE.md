# 03 · 进程与系统架构

## 简图
```mermaid
flowchart TD
  UI[Svelte 5] <--> W[Wails 3 Go]
  W <--> D[(SQLite)]
  W <-->|双向 JSONL RPC| N[Node Worker]
  N --> P[Pi SDK]
  N --> R[Remotion]
  W --> A[Groq ASR]
  P --> L[用户配置的 LLM]
  W --> F[FFmpeg / ffprobe]
  R --> C[Overlay Cache]
  C --> F
  F --> E[exports/*.mp4]
```

## 进程与依赖
| 进程 | 存活范围 | 唯一职责 |
|---|---|---|
| CutPilot.exe | app lifetime | Wails UI、项目、SQLite、任务编排、Key、媒体 IO、故障恢复 |
| node.exe worker | 应用触发按需启动 | Pi Session、工具桥接、Remotion 动画渲染；不碰 project.db |
| ffmpeg.exe / ffprobe.exe | 任务级 | 探测、音频抽取、转码、合成和检验 |
| Chromium/Headless Shell | Worker 启动渲染任务时 | Remotion JS/Canvas 渲染，资源由打包管理 |

## 边界与设计
- Go：`projectStore`、`runService`、`workflow`、`media`、`asr`、`secrets`、`workerSupervisor`。
- Node：`rpc`、`agentHost`、`tools`、`templateRegistry`、`renderHost`。
- UI：`routes`、`components`、`stores`、`wailsBridge`，只有状态缓存和交互，无核心业务副作用。
- SQLite 写入由 Go 一个写者负责；成功事件持久化后通知前端。
- Alpha 使用内存 Pi Session；Go 保存可公开的建议、转写引用、选择和批准版本。禁止把私有推理或完整会话写入项目、事件、诊断包；恢复不依赖 Pi 会话。
- 模板 Bundle 按应用版本缓存一次；Node Worker 可以崩溃重启，Go 负责检测；按 05 复核检查点、审批和计费风险，不自动重发可能付费的任务。

## Go 服务接口（逻辑签名）
```go
type ProjectService interface {
    PickVideo(ctx context.Context) (*VideoSelection, error)
    CreateFromVideo(ctx context.Context, token, name string) (ProjectSummary, error)
    List(ctx context.Context) ([]ProjectSummary, error)
    Get(ctx context.Context, projectID string) (ProjectSummary, error)
    Relink(ctx context.Context, projectID, sourcePath string) error
}
type PreviewService interface {
    Open(ctx context.Context, projectID string) (string, error)
    Close(url string)
}
type RunService interface {
    Start(ctx context.Context, projectID, instruction, requestID string) (Run, error)
    ReviewPlan(ctx context.Context, command ReviewCommand) (ReviewReceipt, error)
    GetSnapshot(ctx context.Context, runID string) (RunSnapshot, error)
    ListEvents(ctx context.Context, runID string, afterSeq int64) ([]RunEvent, error)
    Cancel(ctx context.Context, runID string) error
    Resume(ctx context.Context, runID string) error
}
```

D01 本机导入绑定（不属于 Node RPC）：原生窗口选择后由 Go 只读探测，取消返回 `null`。例如 `PickVideo()` → `{token:"<opaque>",filename:"示例.mp4",duration_ms:30000,width:1920,height:1080,warnings:[]}`，随后 `CreateFromVideo("<opaque>","示例")`。每个窗口实例使用独立服务，仅保留最近选中的一个随机 token，有效期 10 分钟；创建时独占消费并重验源 SHA256。显示名去前后空白后 1–120 个字符，不参与路径拼接。项目目录由 Go 生成；只返回本机 UI 需要的 Project 字段及 `missing_source`。`SettingsService.RuntimeStatus()` 返回组件 `{name,available,detail}` 数组。重定位为待接入逻辑签名，不能暴露任意路径访问。

## 关键跨进程逻辑
- UI 请求分析 → Go 核对授权并 `RunService.Start` → probe/transcribe → Node `agent.start` → Pi 读工程、转写及模板并 `plan.submit` → Go 校验、持久化候选并核对 settled → 释放执行资源，等待用户选择。只有 `ReviewPlan(confirm)` 批准当前版本后才进入 render（无场景则零任务）→ Go 合成 → 校验发布。确认只在 UI→Go 边界，Worker 无此方法。
- Node RPC 调用 Go 工具时，Go 必须按 `run_id` + Project ACL / ID 绑定验证，不允许 Node 自行指定任意文件路径读取。
- JSONL 双向请求时必有 request ID、错误响应、超时；stdout 单用途，stderr 日志。关键错误事件在 Go 落库。

## 环境与路径
- `UserConfigDir/CutPilot`：配置（无 Key 明文），日志。
- `UserDataDir/CutPilot/projects/<id>`：工程 DB、`transcript.json`、`edit-plan.json`、缓存引用、exports。
- `UserCacheDir/CutPilot`：抽音频、渲染缓存、代理和临时输出。
- 打包运行时路径从可执行文件附近解析，不能通过工作目录假定。

## 技术选择
- 使用官方 Wails v3 Svelte 模板为起点，避免手造不匹配的 Wails 壳。
- 开发期 Bun 负责安装构建；运行期不需要 Bun。
- Node Worker 一个进程（可分模块），内部渲染队列串行；不使用 microservice、HTTP 端口或分布式 MQ。
- 默认云 ASR；视频全部本机处理；LLM 收到转写文字等非视频数据。

## 扩展边界（不实现）
参考视频分析、MotionGit、AI 代码生成、额外 Provider、第三方 Skill 执行各自通过 Adapter 增加，不改变 Project/Run/Step/Artifact 契约。
