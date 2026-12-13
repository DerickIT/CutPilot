# CutPilot

CutPilot 是面向中文口播、课程和教程创作者的 Windows 本地视频粗剪工具。

它的核心工作方式是：用户先看到视频的文字转写，再通过修改文字和选择源时间区间来清理口播内容。系统使用同一份源时间映射同步处理视频、字幕和时间线，最后生成可以预览和导出的本地 MP4。

## 交付定位

当前版本的正式产品是 **P0 中文口播本地粗剪版**。P0 只承诺一条可以完整走通的路径：

```text
欢迎页
  -> 导入视频和严格 timed JSON
  -> 转写校对
  -> 删除停顿或废话
  -> ripple 拼接
  -> 预览当前结果
  -> 导出 H.264/AAC MP4
  -> 关闭并重新打开继续编辑
```

P0 的目标不是做完整专业 NLE，也不是展示尽可能多的 AI 面板。知识点、引用、场景规划、模板适配和 AI 助手必须在真实 transport、持久化、预览和导出闭环完成后，才可以进入正式产品界面。

## P0 交付后的产品应该是什么样

### 1. 启动和项目恢复

应用启动后打开一个固定的本地单视频项目：

- 没有项目媒体时显示清晰的欢迎页；
- 已有项目时加载项目 projection、revision、转写、片段和编辑历史；
- 项目只包含一个主视频资产；
- 当前 P0 不提供项目列表、多个项目、新建/另存为或云端项目管理；
- 源媒体丢失时显示可操作的错误状态，不偷偷修改 canonical project state；
- 应用关闭时不会把未完成导出当成已完成，也不会恢复虚假的进度。

### 2. 导入视频和 timed JSON

用户通过 Windows 系统文件选择器选择：

- 一条本地视频；
- 一份严格的 timed JSON 转写。

导入过程依次完成：

```text
选择文件
  -> 校验路径
  -> ffprobe 检查媒体
  -> 计算媒体摘要
  -> 严格解析 timed JSON
  -> 创建干净的单视频项目
  -> 保存 asset、clip、words 和初始 revision
  -> 刷新编辑器 projection
```

输入失败时：

- 显示稳定错误码和用户可理解的原因；
- 不写入半个 asset、clip 或 transcript；
- 不覆盖原有可用项目；
- 支持重新选择或重试。

Timed JSON 至少需要包含 `words`，每个词需要有效的 `text`、`start_us` 和 `end_us`。系统拒绝未知字段、空内容、尾随 JSON、负数、越界时间和重叠词。

P0 的稳定输入是手动 timed JSON。自动 ASR 或本地 AI gateway 属于后续可选入口，不能成为手动导入流程的隐式依赖。

### 3. 编辑工作区

导入完成后进入一个编辑工作区，而不是五个互相割裂的页面。工作区包含：

- 左侧转写列表；
- 中间真实预览区域；
- 下方时间线；
- 右侧当前操作和状态提示；
- 顶部当前工作阶段指示；
- 底部撤销、重做和导出操作。

顶部的“导入、转写、场景、预览、导出”只用于表示工作阶段和定位。P0 不要求把它们实现成五个独立页面。预览属于编辑工作区，导出属于任务面板。

### 4. 转写校对

用户可以：

- 点击转写词定位播放头；
- 查看词的源时间范围；
- 修改词文字；
- 提交修改并看到保存状态；
- 关闭重开后继续看到修改后的文字。

修改文字只改变字幕文本，不改变媒体时间。每次持久化编辑都通过类型化 `Op` 和原子 `Turn` 提交，并产生新的 revision。

前端不能直接写入项目快照。React 只保存交互状态和 Go 返回的 projection。

### 5. 源区间 ripple 删除

用户可以选择转写词或填写源时间范围，删除口播中的：

- 长停顿；
- 重复表达；
- 口误片段；
- 不需要保留的中间内容。

例如删除源区间 `[25s,33s)` 后：

```text
保留源区间：[0s,25s)、[33s,60s)
新时间线：  [0s,25s)、[25s,52s)
```

删除必须同时影响：

- 主视频保留片段；
- 字幕时间；
- 时间线总时长；
- 叠加内容的锚点位置；
- 预览和导出结果。

源词的稳定 ID 和 source range 不被偷偷改写。删除通过可逆的 typed Turn 保存，后续可以使用 undo 恢复。

### 6. 自动清理建议

自动清理建议属于 P1 增强能力，不是 P0 交付门槛。启用后，它只能先生成建议：

```text
检测长停顿
  -> 给出 source range、起止词、原因和置信度
  -> 用户预览并接受或拒绝
  -> 接受后提交 ripple delete Turn
```

要求：

- 建议不会静默修改项目；
- 拒绝建议不增加 revision；
- 批量接受使用一个原子 Turn；
- 接受后可以通过 undo/redo 恢复；
- 建议必须基于当前 source revision；
- 已删除区间不能重复生成建议。

### 7. 撤销和重做

撤销和重做是持久化编辑行为，不是简单恢复 React 本地快照。

```text
Turn A
  -> 生成 inverse Turn A'
撤销
  -> 提交 A'
重做
  -> 再提交 Turn A
```

每次提交都会产生新的 revision。SQLite 保存项目 snapshot、Turn 历史、undo 和 redo 信息。关闭后重新打开时，项目内容和历史应保持一致。

### 8. 真实预览

预览必须来自当前 project revision，而不是 fixture 图片。

P0 包含两种预览能力：

- 当前时间点的真实 PNG 预览帧；
- 基于当前 revision 导出产物的真实音视频播放。

预览和导出必须共享同一份 render plan，包括：

- 源视频路径；
- 保留片段；
- source-to-timeline mapping；
- 字幕 cues；
- 输出尺寸和帧率；
- 固定编码参数。

预览时用户应该能够：

- 播放和暂停；
- 拖动或定位播放头；
- 与时间线同步；
- 与转写选择同步；
- 使用全屏预览；
- 看到真实媒体错误。

### 9. 本地导出

导出面板显示：

- 当前项目 revision；
- 当前时间线时长；
- 输出状态；
- 任务进度；
- 取消按钮；
- 失败原因和重试入口；
- 成功后的输出路径。

导出目标是本地 H.264/AAC MP4。导出任务：

- 绑定 `project_id`、`source_revision`、`job_id` 和逻辑 identity；
- 通过 Go 以直接参数数组启动 FFmpeg；
- 不允许 UI、模型或用户输入注入命令和 filtergraph；
- 失败、取消和退出不能修改 canonical project state；
- 只有 source revision 精确匹配的 artifact 才能标记为 current；
- 项目 revision 改变后，旧导出不能继续冒充当前结果。

### 10. 关闭和重新打开

关闭重开是 P0 的一部分，而不是附加功能。

重开后必须保持：

- 项目 ID；
- revision；
- 主视频资产摘要；
- 当前保留片段；
- 转写文字和 source range；
- 时间线时长；
- undo/redo 历史。

运行中的导出任务不恢复原进度。关闭时必须取消并等待任务退出；重开后应让用户知道任务需要重新发起，不能把中断任务显示成已完成。

## P0 功能状态和验收定义

| 功能 | 用户得到什么 | 当前状态 | 完成条件 |
| --- | --- | --- | --- |
| 单视频项目 | 打开并继续编辑一个本地项目 | 自动化和 Service 已覆盖 | Windows 关闭重开后项目内容一致 |
| 视频导入 | 选择 Unicode 路径视频并创建干净项目 | 自动化已接通 | Windows 系统选择器真实导入成功 |
| timed JSON | 导入严格带时间的词级转写 | 校验和 transport 已实现 | 非法输入不产生半个项目 |
| 转写修改 | 修改字幕文字并保存 | Go/前端路径已实现 | WebView2 操作和重启恢复通过 |
| ripple 删除 | 删除源区间并同步移动媒体与字幕 | 真实 Service/FFmpeg 已验证基础场景 | Windows 完成中间 8 秒真实验收 |
| 撤销/重做 | 恢复或重做持久化编辑 | SQLite 和 inverse Turn 已实现 | 桌面操作和重开历史通过 |
| PNG 预览 | 查看当前 revision 的真实帧 | 自动化已验证 | 桌面错误和定位体验通过 |
| 音视频预览 | 播放当前 revision 的真实成片 | HTTP/FFmpeg 路径已实现 | WebView2 解码、音频、seek 和同步通过 |
| 导出任务 | 得到本地 H.264/AAC MP4 | Go/前端任务路径已实现 | 桌面导出、ffprobe、取消和重试通过 |
| 保存恢复 | 重开后继续编辑 | SQLite/Service 已验证 | Windows 真实关闭重开通过 |
| 源媒体恢复状态 | 知道媒体是否仍可用 | recovery status 已接入 | 缺失媒体显示可操作提示且不改状态 |
| 任务关闭语义 | 知道导出是否因关闭中断 | 部分完成 | 重开后状态可理解且可重新发起 |
| Windows P0 闭环 | 普通用户完成整条主流程 | 尚未完成 | clean-install 黄金路径有真实证据 |

状态说明：

- **自动化已验证**：代码、测试或 Service 已覆盖，不等于 Windows 桌面已交付；
- **部分完成**：存在代码路径，但用户流程或边界仍缺少闭环；
- **待桌面验收**：需要真实 Windows WebView2、系统选择器或真实媒体；
- **后续版本**：不阻塞 P0，不得通过 fixture 宣称完成。

## P1：skill/template 驱动的场景化适配

P0 完成后，CutPilot 可以根据用户提供的 skill 和模板，把同一份口播内容适配成可审核的场景方案。适配的对象包括：

- 讲解的概念和重点；
- 场景使用的背景、色彩和层次；
- 字幕、标题卡和重点卡的版式；
- 字体、字号、强调色和视觉密度；
- 节奏、动效强度和模板槽位。

流程是：

```text
选择 SkillProfile
  -> 读取 TemplateManifest 和模板 schema
  -> 根据 transcript anchor 生成 ScenePlan
  -> 计算背景、概念、样式和槽位
  -> 用户预览、修改、接受或拒绝
  -> 接受后通过 typed Turn 写入 overlay
  -> 使用同一 render plan 预览和导出
```

### SkillProfile

skill 是声明式规则，不是可执行脚本。它可以描述：

- 目标受众；
- 讲解目标；
- 概念识别和组织方式；
- 场景节奏；
- 背景策略；
- 字体、色板和样式 token；
- 字幕行数、位置和强调规则；
- 允许使用的模板和审核规则。

skill 不能执行任意代码、写文件、调用任意网络服务或直接修改项目。

### TemplateManifest

模板通过版本化 manifest 描述：

- 模板 ID 和版本；
- provider 和 runtime；
- text、image、video、audio、number、color 槽位；
- alpha、seekable 和 offline 能力；
- 许可证和上游来源。

模板不能让模型或用户直接注入 JavaScript、Remotion、HTML、FFmpeg 参数或任意路径。

### ScenePlan

场景草案必须记录：

- `project_id`；
- `source_revision`；
- skill 和模板版本；
- transcript word IDs 和 source ranges；
- 场景用途，例如标题、概念、例子或过渡；
- 讲解概念和原文证据；
- 背景来源；
- 样式 token；
- 模板槽位值；
- 时间范围；
- reason、confidence 和审核状态。

没有原文锚点的概念只能标记为待补充，不能作为确认事实写入成片。

### P1 首个可验收切片

P1 不直接实现完整自动导演，第一条闭环是：

```text
选择一个内置 skill
  -> 选择一个离线模板
  -> 从 transcript 选择概念锚点
  -> 生成标题卡或重点卡草案
  -> 预览
  -> 接受或拒绝
  -> 写入一个 overlay
  -> 撤销和重做
  -> 重开恢复
```

详细设计见 [`docs/场景化适配设计-P1.md`](docs/场景化适配设计-P1.md)。

## 明确不包含的内容

当前版本不包含：

- 多视频轨和多机位编辑；
- 完整专业 NLE；
- 项目列表、多个项目、新建/另存为；
- 源媒体 relink 管理；
- SRT/VTT 导入；
- 自动说话人识别；
- 云端模型、云端 TTS、云端渲染和账号系统；
- 自动下载网络媒体、字体、音乐或图片；
- 任意 JavaScript、Remotion、HTML 或第三方插件运行时；
- 生成式视频；
- 未经审核自动修改项目状态。

## 架构原则

- Go `domain.State` 是规范项目状态的唯一来源；
- React 只保存交互状态和服务端 projection；
- 持久化编辑必须通过类型化 `Op` 和原子 `Turn`；
- revision 和时间值在 wire 层使用十进制字符串；
- 时间使用有符号微秒，区间使用半开区间 `[start,end)`；
- source time 和 timeline time 必须分离；
- 删除后的媒体和字幕必须共用同一份 source-to-timeline mapping；
- 预览和导出必须共享同一份 render plan；
- FFmpeg 通过直接参数数组调用，不经过 shell；
- 导出失败、取消和进程退出不能修改 canonical project state；
- 旧 revision 的 artifact 不能标记为 current；
- 本地媒体默认不上传；
- fixture、mock 和 placeholder 不能作为真实交付证据。

## 目录

```text
docs/                         中文产品、架构、契约、路线图和验收文档
docs/场景化适配设计-P1.md      skill/template 场景化适配设计
internal/domain/              规范编辑状态、Op、Turn 和时间映射
internal/store/               SQLite 项目持久化、snapshot 和 history
internal/media/               本地媒体校验和 ffprobe
internal/transcript/          严格 timed JSON 校验
internal/render/              render plan 和 FFmpeg 参数边界
internal/app/                 Wails facade、transport、导入、预览和导出
frontend/src/                 React UI、projection 和 transport
frontend/bindings/            Wails 生成 bindings
```

## 验证命令

在仓库根目录执行：

```text
go test ./...
go vet ./...
git diff --check
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend run test
```

真实 FFmpeg、真实视频、Wails 启动、WebView2 播放、Windows 系统文件选择器和 clean-install 需要单独记录验收证据，不能由单元测试替代。

## 主要文档

- [产品需求与分阶段交付计划](docs/产品需求-P0.md)
- [P0 行为验收契约](docs/contracts/p0-rough-cut.md)
- [架构与详细设计](docs/架构与详细设计-P0.md)
- [当前交付状态与验收矩阵](docs/交付状态与验收矩阵.md)
- [交付路线图](docs/ROADMAP.md)
- [P1 场景化适配设计](docs/场景化适配设计-P1.md)
- [双 Agent 并行开发规则](docs/双Agent并行开发规则.md)

## Agent 入口

所有 Agent 必须先阅读：

- [`CLAUDE.md`](CLAUDE.md)
- [`AGENTS.md`](AGENTS.md)
- [`docs/双Agent并行开发规则.md`](docs/双Agent并行开发规则.md)
- [`docs/交付状态与验收矩阵.md`](docs/交付状态与验收矩阵.md)
