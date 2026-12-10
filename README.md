# CutPilot

CutPilot 是面向中文教育内容创作者的 Windows 桌面视频粗剪工具。

当前版本只交付一条可靠的本地粗剪闭环：

```text
本地视频 + 严格 timed JSON 转写
        ↓
规范项目状态
        ↓
转写校对
        ↓
删除源区间并 ripple 拼接
        ↓
统一时间线映射
        ↓
真实预览和 H.264 MP4 导出
        ↓
关闭后重新打开继续编辑
```

## 当前版本边界

P0 支持一个主视频资产、本地处理、严格 timed JSON、转写文字修改、源区间 ripple 删除、SQLite 项目持久化、revision/Turn、预览和本地导出。

P0 不包含自动 ASR、SRT/VTT、知识点、引用台账、AI 场景规划、Remotion、云端 TTS、多机位、多素材自由编辑、完整专业 NLE 和云端渲染。

产品需求见 [`docs/产品需求-P0.md`](docs/产品需求-P0.md)，架构和详细设计见 [`docs/架构与详细设计-P0.md`](docs/架构与详细设计-P0.md)，当前状态见 [`docs/交付状态与验收矩阵.md`](docs/交付状态与验收矩阵.md)。

## 当前实现状态

已经具备真实代码基础的部分：

- Go 规范编辑域、Op/Turn、revision、inverse、ripple mapping；
- SQLite 项目、snapshot、Turn 和 digest 校验；
- 本地文件校验、SHA-256、ffprobe 边界和严格 timed JSON；
- Wails facade、生成的 TypeScript bindings 和 wire validation；
- render plan、SRT 生成和固定 FFmpeg argv。

仍然阻塞 P0 用户闭环的部分：

- 前端真实文件和 transcript 输入；
- 干净的单视频项目创建/导入生命周期；
- 前端转写编辑和 ripple 删除 Turn；
- FFmpeg 对 retained segments 的真实 trim/concat；
- preview/export executor、job cancel/retry；
- Wails 关闭/重开和 Windows clean-install 验收。

fixture、fake runner、timer simulation 和 `preview_unavailable` 都不算真实 P0 能力。

## 架构原则

- Go `domain.State` 是规范项目状态的唯一来源。
- React 只维护交互状态和服务端 projection。
- 所有编辑经过类型化 `Op` 和原子 `Turn`。
- 时间使用有符号微秒，范围使用 `[start,end)`。
- 源时间和时间线时间分离；媒体和字幕共享同一份 mapping。
- FFmpeg 由 Go 直接以参数数组启动，不经过 shell。
- 本地媒体默认不上传。

## 目录

```text
docs/                         中文产品、架构、契约和验收文档
internal/domain/              规范编辑状态和时间映射
internal/store/               SQLite 项目持久化
internal/media/               本地媒体校验和 ffprobe
internal/transcript/          严格 timed JSON 导入
internal/render/              render plan 和 FFmpeg 边界
internal/app/                 Wails facade 和 transport
frontend/src/                 React UI、projection 和 transport
frontend/bindings/            Wails 官方生成 bindings
```

## 验证命令

在仓库根目录执行：

```text
go test ./...
go vet ./...
npm --prefix frontend ci
npm --prefix frontend exec tsc -- --noEmit
npm --prefix frontend test
npm --prefix frontend run build
```

真实 FFmpeg、真实视频、Wails 启动和 Windows clean-install 需要单独记录证据，不能由单元测试替代。

## Agent 入口

所有 Agent 必须先阅读：

- [`CLAUDE.md`](CLAUDE.md)
- [`AGENTS.md`](AGENTS.md)
- [`docs/双Agent并行开发规则.md`](docs/双Agent并行开发规则.md)
- [`docs/交付状态与验收矩阵.md`](docs/交付状态与验收矩阵.md)
