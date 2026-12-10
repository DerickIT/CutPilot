# CutPilot 项目协作规则

## 项目目标

CutPilot 当前只交付 P0 可用粗剪闭环：在 Windows 桌面应用中导入一条本地中文口播视频和一份严格带时间的转写，修改转写文字，删除源区间并进行 ripple 拼接，预览真实结果，导出本地 H.264 MP4，关闭后重新打开项目继续编辑。

P0 的唯一验收入口是 [`docs/contracts/p0-rough-cut.md`](docs/contracts/p0-rough-cut.md)。产品需求、架构和任务状态分别见：

- [`docs/产品需求-P0.md`](docs/产品需求-P0.md)
- [`docs/架构与详细设计-P0.md`](docs/架构与详细设计-P0.md)
- [`docs/交付状态与验收矩阵.md`](docs/交付状态与验收矩阵.md)
- [`docs/双Agent并行开发规则.md`](docs/双Agent并行开发规则.md)
- [`project-items.json`](project-items.json)

## 当前范围

P0 只支持一个主视频资产、严格 timed JSON 转写、本地处理、基础字幕和粗剪。SRT/VTT、ASR、知识点、引用、AI 场景规划、Remotion、云端 TTS、多机位、多素材自由编辑和完整专业 NLE 都属于后续版本。

## 架构不变量

- Go `domain.State` 是规范项目状态的唯一来源；React 只能保存交互状态和服务端 projection。
- 所有持久化编辑必须经过类型化 `Op`，由一个或多个 `Op` 组成原子 `Turn`。
- `revision` 和时间值在 wire 层使用十进制字符串；代码中的字段名、错误码、Op kind 和协议值保持英文。
- 时间使用有符号微秒，区间使用半开区间 `[start,end)`。
- 源时间和时间线时间必须分离；删除后字幕和媒体都必须使用同一份 source-to-timeline mapping。
- FFmpeg 通过直接参数数组调用，不经过 shell；UI、模型和用户输入不得注入任意 filtergraph 或命令。
- 预览和导出必须共享同一份 render plan。
- 导出失败、取消、进程退出不得修改已提交的规范项目状态。
- 旧 revision 的 artifact 不能被标记为 current。

## 代码修改规则

- 先读 [`docs/交付状态与验收矩阵.md`](docs/交付状态与验收矩阵.md)，确认任务属于 P0、P1 还是未来范围。
- 不把 fixture、mock、timer simulation 或 placeholder 报告为真实能力。
- 修改 Go wire struct 后必须重新生成 Wails bindings：`wails3 generate bindings -ts -i`。
- 不手工长期维护生成的 binding 文件；只有生成器不可用时才可做临时同步，并必须记录原因。
- 新增或改变跨层行为时，至少增加对应的 Go 或前端测试。
- 不在同一工作周期中同时修改协议定义和消费方；先冻结接口，再并行实现。
- 代码注释可以使用英文；面向用户、开发者和 Agent 的文档统一使用简体中文。
- 不提交媒体文件、导出文件、凭据、`.env`、本地数据库或临时构建产物。
- 不提交、推送、合并或发布，除非当前用户明确要求。

## 验证要求

相关 Go 修改至少运行：

```text
gofmt -w <changed-go-files>
go test ./...
go vet ./...
git diff --check
```

前端修改至少运行：

```text
npm --prefix frontend ci
npm --prefix frontend exec tsc -- --noEmit
npm --prefix frontend test
npm --prefix frontend run build
```

真实媒体、真实 FFmpeg、Wails 启动和 Windows clean-install 结果必须单独标注为集成验证，不能用 fake runner 或单元测试替代。

## Agent 协作

Agent 分工、文件边界、交接格式和冲突处理见 [`docs/双Agent并行开发规则.md`](docs/双Agent并行开发规则.md)。主 Agent 负责冻结协议、集成、全量验证和最终提交；实现 Agent 不得擅自扩大 P0 范围。
