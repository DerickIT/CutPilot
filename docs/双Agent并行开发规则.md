# CutPilot 双 Agent 并行开发规则

- 目标：在不破坏 canonical state 和 wire contract 的前提下并行完成 P0。
- 角色：后端 Agent、前端 Agent、主 Agent。
- 当前工作目录规则：所有 Agent 使用仓库根工作区；不要创建临时 worktree、临时分支或 PR。

## 1. 主 Agent 先冻结的接口

以下决定必须先由主 Agent 写入设计并通知两个实现 Agent：

1. `ImportProject` 是创建/替换干净单视频项目，不能把用户媒体追加到 fixture。
2. `Plan.Segments` 同时驱动媒体 trim/concat 和字幕映射。
3. job 请求必须绑定 `project_id`、`source_revision` 和逻辑 identity。
4. 取消、失败和应用退出不能修改 canonical state。
5. undo/redo 通过 inverse Turn 产生新 revision。
6. Wails Go 方法签名稳定后统一运行 generated bindings。

接口冻结前，两个 Agent 只能做只读分析、测试准备和不改变跨层协议的局部实现。

## 2. 后端 Agent

### 文件边界

主要修改：

- `internal/app`
- `internal/domain`
- `internal/jobs`
- `internal/media`
- `internal/render`
- `internal/store`
- `internal/transcript`
- `main.go`
- Go 测试

### 交付顺序

1. 项目创建、打开、关闭和导入后的干净状态；
2. render plan 消费 retained segments；
3. preview executor；
4. export executor；
5. job progress/cancel/retry/artifact current；
6. Wails 生命周期和重开测试；
7. 真实媒体集成测试和错误注入测试。

### 禁止事项

- 不改前端 fixture UI；
- 不将 render plan 只用于字幕而忽略媒体剪辑；
- 不添加未冻结的 wire 字段；
- 不把 fake runner 测试报告为真实 FFmpeg 通过。

## 3. 前端 Agent

### 文件边界

主要修改：

- `frontend/src`
- 前端测试
- 与 P0 用户流程直接相关的中文文档

### 交付顺序

1. 视频和 transcript JSON 的真实输入；
2. 调用 `importProject` 并刷新 projection；
3. transcript 文字编辑并提交 `transcript.edit_word`；
4. source range 选择并提交 `clip.ripple_delete_range`；
5. revision-aware inverse Turn undo/redo；
6. preview frame 加载；
7. export job、进度、取消、失败和重试；
8. 真实 transport 模式下清除 fixture-only 结果。

### 禁止事项

- 不修改 generated bindings；
- 不把 React 本地 history 当成持久化 undo；
- 不在真实 transport 模式继续展示 fixture preview/export 成功；
- 不增加知识、引用、ASR、skill/template 场景适配或 AI 场景作为 P0 阻塞项。

## 4. 主 Agent 集成流程

每个 Agent 完成一个可合并单元后，必须交接：

```text
任务标签：P0-blocker / P0-hardening
修改文件：...
协议变化：无 / 列出字段和错误码
行为变化：...
测试命令及结果：...
真实环境限制：...
下一步依赖：...
```

主 Agent 负责：

1. 审查文件边界和协议变化；
2. 解决冲突；
3. 重新生成 Wails bindings；
4. 运行 Go 与前端全量验证；
5. 更新 `交付状态与验收矩阵.md`；
6. 运行真实 Windows 验收；
7. 最后提交。

## 5. 并行和串行矩阵

| 工作 | 是否可并行 | 原因 |
| --- | --- | --- |
| 后端媒体执行器与前端 UI 样式 | 可以 | 文件边界独立，但 UI 只能使用已冻结接口 |
| Go render plan 与前端 export 页面 | 可以 | 先冻结 job contract |
| Go wire struct 与前端 transport decoder | 不可 | 必须先确定 schema |
| Wails 方法签名与 generated binding | 不可 | 先改 Go，再统一生成 |
| 项目初始化语义与导入 UI | 不可 | UI 行为依赖项目生命周期 |
| FFmpeg 参数设计与真实媒体验收 | 串行 | 先实现固定 argv，再在真实环境验证 |
| P0 文档与未来 AI 功能 | 不应并行 | 避免重新扩大 P0 范围 |

## 6. 完成判定

任何 Agent 的“完成”只表示其边界内的代码和测试完成。P0 只有在以下全部成立时完成：

- 真实 Windows 文件选择和导入；
- 真实 transcript 修订；
- 真实 ripple 媒体剪辑；
- 真实 PNG 预览；
- 真实 H.264 MP4 导出；
- 取消/失败/重试；
- 关闭/重开；
- `go test ./...`、前端类型检查、前端测试和构建；
- clean-install 验收证据已保存。
