# 10 · 16 小时目标开发节奏与优先级

实际开发需按门禁推进，时间是预算不是质量承诺。开发者与 QA 可异步交接小批次成果，但不得声称自动后台交付。

## 2026-12-19 实施顺序（ADR-011）

不为每个成熟库单独搭样例。按以下可独立复验的增量提交，下面的两天表是原始预算，不含用户等待、外部审批和独立 QA 等待时间。

1. 真标题：5 秒 150 帧透明中文场景，深浅底叠加和原音校验；片段进度与编码状态分开。可用测试计划，不算 Pi 验收。
2. 候选：Go 工程/转写、内置知识和模板目录 → 真实 Pi 单次规划，验证仅五工具、引文回查、幂等与失败边界；授权前不得使用真实云服务。持久化时即补审阅版本及租约测试。
3. 交互：P03 请求建议、P04 选择和确认、D02 授权。验证重开、双击、旧版本、纯字幕和确认前零渲染，再串接 30–60 秒真实视频。
4. 质量与交付：恢复、取消、缓存、六页五弹窗、跨机部署目录与许可清单。NSIS 在发行阶段封装，干净机 A02 仍是最终门禁，不阻塞前面的业务增量。

## Day 1（约 8 小时）
| 时间预算 | 交付 | 门禁 |
|---|---|---|
| 0–1h | 环境审计、版本锁、官方 Wails Svelte Shell | `wails3 doctor` / UI 能启动 |
| 1–3h | Node Worker + Remotion 透明单标题渲染 Spike | 5 秒 Overlay + FFmpeg 真合成 |
| 3–4.5h | Go JSONL Worker Supervisor、双向工具请求 | 请求/响应/超时/崩溃测试 |
| 4.5–6h | Pi Session、受控工具、模型真实工具 roundtrip | Active tools 白名单 + 真实 Plan |
| 6–8h | Groq ASR、Project / Run SQLite、工作台 UI | 真实音频转写并保存 |

## Day 2（约 8 小时）
| 时间预算 | 交付 | 门禁 |
|---|---|---|
| 0–2h | 完整 `probe→transcribe→plan` 串接 | schema + 失败状态可见 |
| 2–4h | Remotion/FFmpeg Compose、ASS 字幕、Verify | 30–60 秒有声真实视频 |
| 4–5.5h | SQLite Checkpoint、恢复、取消、事件重放 | 强杀后续跑用例 |
| 5.5–6.5h | 运行时依赖收集、NSIS package | installer 能正常安装 |
| 6.5–8h | 干净 Win11 VM 端到端回归、修复、QA 报告 | A01–A15 判定 |

## 必须先证明的高风险 Spike
- S0-1：Remotion 5 秒 Alpha Overlay 与 FFmpeg 合成，不出现黑底。
- S0-2：Pi SDK 自定义 Tool Roundtrip（不启用 bash/read/write/edit）。
- S0-3：Wails NSIS 安装包内置 Node、FFmpeg、Chromium，空机器可运行。
- 任一 Spike 两小时仍未解决，记录技术阻塞和可用 fallback，停止无限扩范围。

## Scope Cut 梯度
1. 模板由 2 个减为 1 个（可裁）。
2. BGM 后置（P1，不影响验收）。
3. UI 美化、快捷键减少（保留关键交互）。
4. 自动 Vision / 参考视频、TTS、生图、MotionGit 均后置。
5. P0 Pi/ASR/Remotion/FFmpeg/恢复/安装任一缺失，必须写“部分完成”，不能宣传完整两天交付。

## 双 Agent 交接节奏
开发 Agent 每完成一个 Spike 发 HandOff（Commit、功能点、测试命令、日志路径）；QA Agent 立刻按照验收矩阵抽验，不等两天结束才开始。QA 只发可复现 Issue；开发 Agent 修复并请求复验。

## 不得以伪代码覆盖实际构建
- 不能以 Node 脚本直接输出单色 MP4 冒充 Remotion。
- 不能以人工 JSON plan 冒充 Pi 真实工具调用（人工 Plan 可仅用于媒体 Spike）。
- 不能以环境已安装 FFmpeg 的运行结果冒充“安装包自带”。
