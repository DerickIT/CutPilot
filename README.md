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

P0 支持一个固定本地主视频项目、严格 timed JSON、文字修订、ripple 删除、SQLite 持久化、撤销/重做、真实 PNG 单帧预览、基于当前 revision 导出产物的音视频播放和本地导出。

首个可交付版本不含自动 ASR、SRT/VTT、知识点/引用审核、AI 章节规划、Remotion、云端 TTS、多素材和专业 NLE。项目列表/新建项目、另存为、源媒体 relink 和运行任务重启恢复也不在当前范围内。

产品需求见 [`docs/产品需求-P0.md`](docs/产品需求-P0.md)，架构和详细设计见 [`docs/架构与详细设计-P0.md`](docs/架构与详细设计-P0.md)，当前状态见 [`docs/交付状态与验收矩阵.md`](docs/交付状态与验收矩阵.md)。

## 当前实现与交付状态

项目已实现单视频导入、严格 timed JSON、转写修改、源区间 ripple 删除、SQLite 持久化撤销/重做、PNG 单帧预览、基于当前 revision 导出 MP4 的播放接口，以及本地 FFmpeg 导出。完整 MP4 预览需等待当前 revision 导出完成；Windows WebView2 媒体解码与完整桌面流程仍待验收。未接入的知识点、引用和 AI 建议属于后续需求。

真实媒体 Service 验收记录见 [`docs/verification/p0-2026-12-11/real-flow.md`](docs/verification/p0-2026-12-11/real-flow.md)，覆盖 Unicode 路径导入、1 秒 ripple、PNG、MP4 和 Service 关闭重开，不覆盖 Windows GUI 操作。

当前交付阻塞是 Windows 桌面端完整用户流程：系统选择器导入 Unicode 视频和 timed JSON、编辑与 8 秒 ripple、播放同步、导出取消/失败/重试、桌面关闭重开和 clean-user-config 验收。逐项状态和验收步骤见 [`docs/交付状态与验收矩阵.md`](docs/交付状态与验收矩阵.md)。这些桌面步骤通过前，产品保持未完成状态。

## 架构原则

Go `domain.State` 是规范项目状态的唯一来源。React 维护交互状态和服务端 projection；所有持久化编辑经过类型化 `Op` 和原子 `Turn`。时间使用有符号微秒，范围使用 `[start,end)`。媒体和字幕共享 source-to-timeline mapping；FFmpeg 通过参数数组启动，不经过 shell。本地媒体默认不上传。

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
