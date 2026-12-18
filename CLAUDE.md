# CutPilot 项目执行规则

## 当前产品目标

CutPilot 正重构为本地优先的中文视频创作与编辑 Windows 客户端，迁移目标和执行顺序以 [`docs/产品定义.md`](docs/产品定义.md) 与 [`docs/开发计划.md`](docs/开发计划.md) 为准。KanvisStudio 的目标能力不代表已移植完成。

- 复用现有 React 工作台作为 Wails WebView UI；Go/Wails 提供权威项目、媒体、编辑、任务和渲染能力。
- 产品界面和用户文档使用简体中文；保留 MIT/第三方版权和许可证、兼容文件字段及外部 API 标识。
- 不以 TypeScript server 作为最终生产后端；逐模块迁移功能，未实现 API fail closed，不伪造空项目、渲染或成功状态。
- 不自动删除用户数据，不执行未经授权的外部上传/计费；FFmpeg 使用固定 argv，不经过 shell。

## 架构与安全不变量

- Go 持有规范持久化状态；UI 只发类型化命令并展示服务端 projection。
- 外部 AI 使用 provider-neutral 接口；密钥不得进入前端、项目数据库、日志或提交。
- 音频/文稿上传需显式授权；默认不得上传原视频。取消、超时、服务不可用时不得伪造结果或破坏已保存项目。
- FFmpeg 使用固定参数数组启动，不经过 shell；模型输出不是命令、filtergraph、路径或模板代码。
- 预览与导出共享实际可执行的 render plan。
- 失败或取消的任务不改变已提交项目状态；artifact 必须绑定输入版本并校验 current。
- fixture/mock 只用于测试，不得进入真实启动路径或冒充真实导入、对齐、预览、视觉生成和导出。
- 任何外部发布、commit、push、合并、删除用户数据或覆盖不可逆资产，必须有当前用户明确授权；提交规则还见 `AGENTS.md`。

## 开发前和验证

- 先读 `AGENTS.md` 和对应模块文档，按 `docs/开发计划.md` 的单模块边界工作。
- 每轮只冻结/实现一个跨层协议切片；协议冻结后再分配生产者和消费者，不能在同一未协调批次内同时改变二者。
- 新增跨层行为须有对应测试；自动化测试不得表述为 Windows/WebView2 集成验收。
- Go 修改运行 `gofmt`、`go test ./...`、`go vet ./...` 和 `git diff --check`。
- 当前 React 工作台通过根 `pnpm` workspace 构建；Go 代码生成的 bindings 只在接口变更时重生成。更换 UI 工具链须单独记录已验证的命令和锁文件。删除旧实现前先审查，保护 Go、用户数据及范围外改动；不得把旧 fixture 路径迁入新生产入口。
- Windows WebView2、真实服务、真实媒体、真实 FFmpeg 与 clean-install 必须由真实桌面验收并留存证据。
