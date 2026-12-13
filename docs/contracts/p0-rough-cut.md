# CutPilot P0 可用粗剪契约

- 状态：已采纳，2026-12-10
- 规范级别：当前 P0 唯一行为验收入口
- 产品解释：[`../产品需求-P0.md`](../产品需求-P0.md)
- 实施设计：[`../架构与详细设计-P0.md`](../架构与详细设计-P0.md)
- 机器字段、错误码和 Op kind 保持英文，不翻译运行时值

## 1. 目标

交付一条真实可用的单视频粗剪链路：导入本地视频和严格 timed JSON，校对文字，删除重复讲解，预览并导出带字幕的 MP4，关闭后重新打开项目继续编辑。

P0 的完成标准是 Windows clean install 上的真实链路通过，而不是 UI 面板数量、fixture 操作或 AI 功能数量。

## 2. 用户范围

- 一条本地主视频；
- 本地媒体默认不上传；
- 首版输入为严格 timed JSON；
- P0 正式路径只有欢迎页、导入、编辑工作区、预览/导出和关闭重开；
- 顶部步骤用于表达工作阶段，不要求实现五个独立页面；预览属于编辑工作区，导出属于任务面板；
- 暂不要求本地 ASR、SRT/VTT、多机位、多素材、云 TTS、知识/引用台账、skill/template 场景适配、Remotion、第三方模板或对话式导演。

P0 不得把未闭环的 AI 助手、知识点、引用、场景规划、模板库或视觉提案作为正式完成能力展示。P1 的 skill/template 场景化适配必须另行验收，设计见 [`../场景化适配设计-P1.md`](../场景化适配设计-P1.md)。

## 3. 核心流程

```text
选择本地视频和 timed JSON
  -> 校验文件、ffprobe、摘要
  -> 创建干净的单视频项目
  -> 保存主资产、初始片段和转写
  -> 修改文字或选择源区间
  -> 提交 revision-bound Turn
  -> 删除范围后保留片段连续拼接
  -> 用同一 render plan 预览和导出
  -> 保存修订，关闭后重新打开
```

## 4. 规范状态

Go `domain.State` 是唯一可编辑真相。React 只能消费 projection 并发送类型化 Turn。所有时间使用有符号整数微秒，范围使用 `[start,end)`。

单视频 P0 保留原始媒体和词的 source range；编辑不会改写源文件。删除一个 source range 会生成保留片段的连续 timeline mapping，使删除点之后的内容向前移动。词的 source range 和稳定 ID 保持不变，字幕通过 mapping 得到新的 timeline 时间。

项目持久化在项目目录的 SQLite 数据库中。源媒体默认保留在项目目录外，canonical state 记录路径、摘要、可用性和探测摘要。Turn、revision、snapshot 和项目指针必须原子提交；失败不得留下半个编辑。

## 5. 编辑语义

- 修改词文字：只改变字幕文字，不改变音视频时间；
- 删除 source range：删除对应成片区间并连续拼接后续内容；
- 撤销/重做：通过新的 inverse Turn 完成，不能直接修改历史或回退全局 revision；
- 重复 Turn：相同 ID 和相同 payload 幂等；相同 ID 的不同 payload 返回冲突；过期 base revision 拒绝；
- 原始内容不得被静默覆盖；任何建议必须可接受、拒绝或撤销。

## 6. 渲染语义

预览和导出必须共享同一份经过校验的 render plan：源文件、保留片段、source-to-timeline mapping、字幕 cue、输出尺寸、帧率和固定 FFmpeg 参数一致。预览只改变输出模式或帧选择，不能使用另一套时间计算。

FFmpeg 由 Go 直接以参数数组启动，不经过 shell。UI 或模型不得传入命令、filtergraph、可执行路径或任意输出路径。输出路径由 Go 分配，诊断信息必须限长并脱敏。

P0 导出任务可以使用内存 job registry；应用关闭会使未完成任务变为需要重试或丢弃的操作，但不能影响已提交的 canonical state。只有精确匹配请求 revision 的 artifact 才能标记为 current。

## 7. 验收

1. 在包含 Unicode 路径的 Windows 环境导入本地视频，创建干净项目并保存资产摘要、时长和主片段。
2. 导入严格 timed JSON；未知字段、尾随 JSON、负数、越界、空内容和重叠范围均被拒绝且不写入项目。
3. 修改一个词后 revision 增加一次，关闭重开后文字仍然存在；旧 revision 的修改返回 `stale_revision`。
4. 删除中间 8 秒 source range 后，输出 timeline 总时长减少 8 秒，后续字幕和媒体片段向前移动，源词 ID/range 不变。
5. 同一 revision 的预览和导出使用相同 mapping/cue/segments 输入；预览返回有界 PNG，导出返回可播放的本地 H.264 MP4。
6. 取消或失败导出不会改变项目状态；重试可重新创建任务；旧 revision artifact 不得被报告为 current。
7. 关闭并重新打开项目后，revision、词、片段、mapping 和 Turn 历史保持一致。
8. `go test ./...`、前端类型检查、前端测试和前端构建通过；Windows clean-install smoke test 记录 Go、Node、Wails、WebView2、FFmpeg 和 ffprobe 版本及结果。

## 8. 证据要求

每次真实验收必须记录：

```text
证据目录：docs/verification/p0-<date>/
环境版本：Windows、Go、Node、Wails、WebView2、FFmpeg、ffprobe
输入摘要：视频 digest、transcript digest
过程结果：revision、timeline duration、mapping、preview PNG、export MP4
任务结果：cancel/fail/retry、artifact source_revision/current
```
