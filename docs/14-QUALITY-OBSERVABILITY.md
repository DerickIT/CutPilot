# 14 · 性能预算、日志与质量策略

## 日志格式
统一结构化字段：`timestamp,level,component,run_id,step_key,scene_id,request_id,event,error_code,duration_ms,retryable`。LLM 转写和用户视频内容默认不进入日志；调试时也不记录密钥。

## 指标
- 端到端时长、各阶段耗时、ASR 音频时长与请求数、LLM token usage（可得时）、Render 实际帧速/耗时、Compose 实际编码速度、进程峰值内存。
- 首版导出可用比固定速度数字更重要；测试 30–60 秒真实素材、记录环境参数，避免不可靠承诺。
- UI 进度按任务/帧数/FFmpeg time 统计，未知阶段不要虚构百分比；高频事件限制 UI 推送 <= 4 次/秒。

## 缓存与资源
默认单条渲染任务 + 单条 ffmpeg 编码任务；缓存上限建议 10GB 可调整；中间产物清理必须避开 active run。渲染缓存命中率、失效原因在开发者详情可查看。

## 错误恢复诊断包
`logs/*.jsonl + manifest.json + environment.json + run_events.jsonl + config_redacted.json`，不包含 API Key、原视频、完整转写（除非用户主动选择）。

## 测试策略
- Go Domain 单测：state transition、idempotency、hash、path traversal、replay。
- Node 单测：RPC parser、Pi tool allowlist、EditPlan validator、render arguments。
- 端到端：真实 Groq / LLM 单次调用（配置 Key 的 QA 环境）和本地 FFmpeg 合成。
- 失败注入：kill node、kill app、bad file/credential、cache tampering、non-ASCII Windows file path。
