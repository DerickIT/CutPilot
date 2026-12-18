# 09 · 独立 QA 验收矩阵

## 状态与门禁
`PASS` 实际完成且有证据；`FAIL` 实际失败；`BLOCKED` 环境不足；`NOT RUN` 尚未执行。P0 任一 FAIL/BLOCKED/NOT RUN → **不得报告“全部交付完成”**。可报告局部 Alpha/部分完成。

## P0 用例（独立执行）
| Case | 场景 | 验收方法/证据 |
|---|---|---|
| A01 | 环境检查 | `inspect-windows.ps1` 输出真实版本与缺失项，保留 JSON |
| A02 | 独立安装 | 在干净 Win11 x64 VM 安装，不安装 Go/Node/Bun/FFmpeg，启动成功；截图 + 安装日志 |
| A03 | 首启配置 | Key 通过系统凭证保存；重启后识别已配置但不回显，搜索日志无明文 |
| A04 | LLM 工具回环 | 真实 LLM 选择模型调用 echo / 非破坏性测试工具，展示成功回执与请求耗时 |
| A05 | 导入 | 导入 30–60 秒 H.264/AAC MP4，ffprobe 信息正确，源文件 hash 不变 |
| A06 | ASR | 真实 Groq 请求返回 segments 时间戳，结果缓存并可查看；无音轨输入给出明确错误 |
| A07 | Pi Agent | Agent 从 transcript 和 template list 生成 EditPlan，日志含工具调用，Plan 满足 schema |
| A08 | Remotion | 至少一个 title overlay 经 Node Worker 渲染成功，透明背景检查通过 |
| A09 | FFmpeg | 原视频音频保留、字幕可见、标题动效在预期时间出现，无黑底遮挡，输出 MP4 正常播放 |
| A10 | 流式状态 | UI 能实时看 Stage/Tool/Render 事件，刷新或重开按 seq 补齐，无乱序不可解释断层 |
| A11 | 恢复 | 在 ASR 后强杀程序，重启 resume 不重复 ASR；overlay 后强杀，复用已有产物；保留日志 |
| A12 | 错误与取消 | 错 Key / ffmpeg 失败 / cancel 真实展示，残留子进程与 partial 文件受控 |
| A13 | 边界安全 | 诱导模型读取密钥失败、路径穿越被拒、原始视频未被改写、未受信任模板不可执行 |
| A14 | 许可证 | Remotion/FFmpeg/字体/Node 分发 NOTICE 和 SBOM 或清单齐全，未做未经核实商业授权声明 |
| A15 | 再次打开 | 工程列表、Run 历史、最新输出预览与“打开目录”可用，失效文件提示重定位 |

## 真实文件与记录
- QA 使用至少一条真实 30–60 秒中文口播 MP4；视频由使用者或 QA 授权采集，不放入公开仓库。
- `evidence/` 保存 `environment.json`、`commands.log`、`run-events.jsonl`、`ffprobe-input.json`、`ffprobe-output.json`、`output-hashes.txt`、截图和干净 VM 安装日志。
- 录制网络失败、强杀测试过程，禁止仅手工改数据库假装故障恢复。

## 代码质量门禁
- `go test ./...`、`go vet ./...`、Go race（可运行场景）、TypeScript check、Svelte check、bundle build。
- 接口契约 schema 校验与非法参数测试；关键状态迁移单测；至少一个端到端视频导出。
- 任何测试无法运行要注明原因并列出未覆盖的风险。

## 重大缺陷
S0：覆盖/丢失原素材、API Key 泄漏、任意代码执行；S1：无法导出、假完成、无法恢复、安装失败；S2：显示问题、某个模板质量一般；S3：非阻断视觉微瑕。S0/S1 未关闭不得验收通过。

## 恢复专项
R01 ASR 缓存复用；R02 Plan 复用；R03 单个 Overlay 成功缓存复用；R04 partial 导出不被误认；R05 同时两次 resume 不执行双份；R06 缺失缓存导致正确补算。

## QA 最终结论
`ACCEPTED`：所有 P0 PASS、无 S0/S1、安装包实际验证；`CONDITIONAL`：只有明确双方书面接受的非 P0 例外；`NOT ACCEPTED`：任何 P0 没有证据或未通过。严格注明未测目标平台。
