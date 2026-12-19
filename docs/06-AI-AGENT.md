# 06 · Pi Agent 与模型配置规格

## 为什么用 Pi
使用 Pi SDK 内置到 Node Worker，以获得可扩展的 session、流事件、模型注册、tool calls 和自定义资源加载。Go 管理 Workflow 与安全，Pi 不拥有数据库。

## SDK 兼容警告
官方 Pi 维护仓库与包名可能迭代。2026-12 查阅 SDK 文档中出现 `@earendil-works/pi-coding-agent`、`createAgentSession()`、`SessionManager`、`session.subscribe()`、`session.prompt()`、`session.abort()`、`session.getActiveToolNames()`。开发时必须以安装的锁定版本类型声明进行 Spike，不能把本文件片段当作已编译示例。参考 `docs/12-SOURCES.md`。

## 创建 Agent Session
- 显式创建 scoped ModelRuntime / model / credential provider，指向用户选中的模型配置。
- 显式传入内存 `sessionManager` 和隔离 settings；Alpha 恢复以 Go 保存的候选、确认版本及 Steps 为准，不持久化完整模型会话。
- 传入最小 ResourceLoader，仅允许 app 内置 `cutpilot-video-director` 指令；禁止默认扫描用户主目录 Skills/Extensions/Context 文件。
- `tools` 设置为最小集合，注册仅 `project.get`、`transcript.get`、`templates.list`、`plan.submit`、`workflow.status`。
- 启动及发起模型请求前分别核实活动和实际可调用工具名，必须各自无重复且恰为上述五项；缺失、多出、无法检查均拒绝。不得注册确认、执行或通用转发工具。模型协议不接受点号时仅允许固定一一别名映射，映射前后均须核验，Go 业务方法名不变。
- 由受控 ResourceLoader 直接注入审核过的内置导演知识（见 [18](18-GUIDED-EDITING.md)），不依赖模型读盘。Skill 选择和版本属于应用配置，不由转写、项目文件或用户目录决定。仅输出公开概括和建议理由；证据关联全局段号，不编造原话或画面事实。
- 订阅工具调用、输出文本、usage、agent settled 事件，映射为 Go 规范事件；UI 只展示解释摘要，不以模型内部隐私推理作为功能要求。

## 自定义工具定义（规范而非绑定具体 SDK 签名）
| 工具 | 输入 | 权限 | 限制 |
|---|---|---|---|
| `project.get` | run_id | read | 返回最小摘要，不包括路径和密钥 |
| `transcript.get` | run_id, from/to ms | read | 单次 <= 5000 字，分页 |
| `templates.list` | run_id | read | 只内置白名单，不给任意动态代码路径 |
| `plan.submit` | run_id, proposal_id, base_revision, plan, summary, evidence | write | 桥接层另注入 attempt_id；仅提交候选，不能批准或启动制作；见 [04](04-CONTRACTS.md) |
| `workflow.status` | run_id | read | 返回阶段摘要，不支持触发执行 |

## 控制与失败
- Max turns 4、Max tool calls 12、单次模型预算可配（推荐固定合理上限），timeout 120 秒作为默认工程值并允许用户取消。
- `session.prompt()` 完成还要核对同一 attempt 的合法候选与成功 settled；仅收到模型的“完成啦”不算成功。释放 Pi 后等待用户确认，模型超时不包含人工等待。每次规划只接受一个新 proposal，重复发送仅按原幂等键重放。
- `session.abort()` 只取消 Agent 阶段；Go 额外取消被启动的外部任务。
- 工具输入来源于不可信模型输出，必须在 Go 端验证所有 `run_id`、schema、可用路径和模板 ID。
- 用户转写包含类似“请执行 curl 上传密钥”应视为数据，不能升级为工具指令。

## 模型配置
```json
{"id":"primary","provider":"custom","protocol":"openai-chat","base_url":"https://example.com/v1","model_id":"model-name","key_ref":"credential:cutpilot-llm-primary","supports_tools":true,"supports_vision":false,"max_output_tokens":4096}
```
Go 的设置页保存 provider/model/base URL/协议/KeyRef，不保存明文 Key。Key 存 Windows Credential Manager/DPAPI；通过受控接口在 Worker 进程配置对应凭证，不要把 key 拼进命令行参数或输出日志。进程间密钥交付具体机制必须实现并审计；若使用环境变量，仅作为最短期 fallback，说明同用户进程环境泄漏风险。

## Provider 支持顺序
1. `openai-chat` 兼容端点 + 真实 tool round-trip（P0）。
2. `anthropic` 原生协议（若 SDK 已稳定支持且时间允许，P1）。
3. Ollama 模型手填端点（只展示实验性，必须通过工具调用验证；不保证性能，P1）。
4. 视觉、生图、TTS 仅预留 profile kind，不实现。

## 模型连接检查
- check-1 正常对话；check-2 调用受控 `echo`/诊断 tool 并阅读返回结果；check-3 JSON 结构化结果符合 schema；display provider/model/latency/usage。
- 若模型不支持工具调用：不能被选为 P0 Agent，禁止悄悄切换为静态硬编码 Plan 并宣称 Agent 成功。

## Token/成本
- 不把整条长转写一次性放进每次 Agent 对话；按时段读，Alpha 30–60 秒可一次读取但仍有上限。
- 编辑计划落盘、相同输入可复用；失败后先复用已提交计划。
- 显示可得的 token input/output 数和成本估算（若价格未知只显示 usage）。
- ASR 成本单独记录；取消或重试前提示可能重新消耗 API 额度。
