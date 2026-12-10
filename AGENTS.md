# CutPilot Agent 工作说明

## 先读什么

开始任何实现前，按以下顺序阅读：

1. `CLAUDE.md`
2. `docs/产品需求-P0.md`
3. `docs/架构与详细设计-P0.md`
4. `docs/交付状态与验收矩阵.md`
5. `docs/双Agent并行开发规则.md`
6. 与任务对应的代码和测试

## 任务判断

每个任务必须先标注：

- `P0-blocker`：阻塞真实粗剪闭环；
- `P0-hardening`：不改变主流程，但影响可靠性、恢复或验收；
- `P1`：P0 通过后再做；
- `future`：当前不实现。

没有明确标签的任务不得开始实现。

## 两个实现 Agent 的边界

### 后端 Agent

只负责：

- `internal/app`
- `internal/domain`
- `internal/jobs`
- `internal/media`
- `internal/render`
- `internal/store`
- `internal/transcript`
- `main.go`
- Go 测试和必要的 P0 详细设计

重点是项目生命周期、真实导入、ripple 媒体渲染、preview/export executor、job cancel/retry 和恢复。

### 前端 Agent

只负责：

- `frontend/src`
- 前端测试
- 前端用户流程和 P0 相关中文说明

重点是真实导入输入、转写编辑、源区间选择、Turn 提交、projection 刷新、预览、导出任务状态和错误恢复。

### 主 Agent

负责：

- 冻结 Go/TypeScript wire contract；
- 重新生成 Wails bindings；
- 处理跨边界集成；
- 维护根文档和验收矩阵；
- 运行全量验证；
- 进行 Windows 真实验收；
- 做最终提交。

## 不可并行的内容

以下事项必须先由主 Agent 决定：

- `ImportProject` 是创建新项目还是向已有项目追加资产；P0 必须保证单视频状态可渲染。
- render plan 的字段和 FFmpeg trim/concat 语义。
- job 状态、错误码、重试和 artifact current 规则。
- undo/redo 的 inverse Turn 语义。
- Wails 方法签名和生成 binding。

## 交接格式

每个 Agent 完成一项任务后必须报告：

```text
任务标签：P0-blocker / P0-hardening / P1 / future
修改文件：...
行为变化：...
测试命令：...
测试结果：...
已知限制：...
下一步依赖：...
```

## 禁止事项

- 不把 fixture、mock、timer、fake runner、placeholder 或未接线的接口称为真实完成。
- 不擅自加入知识库、引用、ASR、Remotion、TTS 或其他后续能力来扩大 P0。
- 不修改生成 binding 文件后跳过生成器验证。
- 不让 UI 直接修改 Go 规范状态。
- 不将源媒体上传到外部服务。
- 不执行 shell 拼接的 FFmpeg 或任意模型生成命令。
- 不提交密钥、媒体、导出文件、数据库和本地配置。
