# 后续渲染 Worker 设计

当前目录只保留后续渲染 Worker 的占位说明，不属于 P0 交付范围。

P0 使用 Go 直接构建参数化 FFmpeg 调用，先完成单视频粗剪、字幕、预览和 H.264 导出。Node/Remotion Worker、批量分段渲染和模板运行时必须等 P0 通过 Windows 验收后再单独建立中文契约。

未来 Worker 必须遵守：

- 请求和响应使用显式版本化 JSONL；
- 输出路径由 Go 分配；
- 不执行用户或模型传入的任意脚本、命令或网络请求；
- 每个任务绑定 source revision；
- 支持取消、超时、资源上限和日志脱敏；
- 真实运行时、模板和字体版本参与 artifact digest。
