# 14 · 性能预算、日志与质量策略

## 日志格式
统一结构化字段：`timestamp,level,component,run_id,step_key,scene_id,request_id,event,error_code,duration_ms,retryable`。LLM 转写和用户视频内容默认不进入日志；调试时也不记录密钥。

## 指标
- 端到端时长、各阶段耗时、ASR 音频时长与请求数、LLM token usage（可得时）、Render 实际帧速/耗时、Compose 实际编码速度、进程峰值内存。
- 首版导出可用比固定速度数字更重要；测试 30–60 秒真实素材、记录环境参数，避免不可靠承诺。
- UI 进度按任务/帧数/FFmpeg time 统计，未知阶段不要虚构百分比；高频事件限制 UI 推送 <= 4 次/秒。

### 进度条语义
- P04 按阶段显示进度条和文字。未知分母（ASR、LLM、尚未拿到总帧数）为不确定状态，不填百分比或 `aria-valuenow`；待确认停止动画、显示需要用户操作，人为等待单列。多片段展示已验证片段数和当前片段的实际帧数，不把片段数等权折成总耗时。
- Remotion 成图 `rendered_frames / total_frames`，满帧后若仍编码/封装则明确标注；片段校验并提交后才记完成。FFmpeg 合成以 `out_time_us / (目标时长毫秒 × 1000)` 显示，限于 [0,1]，未知时不确定。计数按 attempt 隔离，迟到进度不得覆盖重试或终态。只有 verify 成功、输出已发布才展示整单完成。
- 在音画正确、源文件安全和可取消的前提下效果优先；内存紧张先限并发，不能静默降低画幅、帧率、字体或透明质量。

## 缓存与资源
默认单条渲染任务 + 单条 ffmpeg 编码任务；缓存上限建议 10GB 可调整；中间产物清理必须避开 active run。渲染缓存命中率、失效原因在开发者详情可查看。

## 错误恢复诊断包
`logs/*.jsonl + manifest.json + environment.json + run_events.jsonl + config_redacted.json`，不包含 API Key、原视频、完整转写（除非用户主动选择）。

## 测试策略
- Go Domain 单测：state transition、idempotency、hash、path traversal、replay。
- Node 单测：RPC parser、Pi tool allowlist、EditPlan validator、render arguments。
- 端到端：真实 Groq / LLM 单次调用（配置 Key 的 QA 环境）和本地 FFmpeg 合成。
- 失败注入：kill node、kill app、bad file/credential、cache tampering、non-ASCII Windows file path。
