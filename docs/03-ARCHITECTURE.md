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
- Pi Session 的持久化可使用受限用户数据目录下的 JSONL，但永远不能代替工程 EditPlan/Step 持久化；Alpha 甚至允许只保存 session snapshot 而非完全恢复内部推理。
- 模板 Bundle 按应用版本缓存一次；Node Worker 可以崩溃重启，Go 负责检测并重新请求丢失任务。

## Go 服务接口（逻辑签名）
```go
type ProjectService interface {
    CreateFromVideo(ctx context.Context, path string) (Project, error)
    List(ctx context.Context) ([]ProjectSummary, error)
    Get(ctx context.Context, projectID string) (Project, error)
    Relink(ctx context.Context, projectID, sourcePath string) error
}
type RunService interface {
    Start(ctx context.Context, projectID, instruction string) (Run, error)
    GetSnapshot(ctx context.Context, runID string) (RunSnapshot, error)
    ListEvents(ctx context.Context, runID string, afterSeq int64) ([]RunEvent, error)
    Cancel(ctx context.Context, runID string) error
    Resume(ctx context.Context, runID string) error
}
```

## 关键跨进程逻辑
- UI 点击制作 → Wails Go `RunService.Start` → 写入 Run/Step → Node `agent.start` → Pi 调用 `project.get/transcript.get/templates.list/plan.submit` → Go 校验/提交 EditPlan → Go 启动 Render Step → Node `render.segment` → Go 合成 → 认证输出。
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
