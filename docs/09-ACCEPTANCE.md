# 09 · 独立 QA 验收矩阵

## 状态与门禁
`PASS` 实际完成且有证据；`FAIL` 实际失败；`BLOCKED` 环境不足；`NOT RUN` 尚未执行。P0 任一 FAIL/BLOCKED/NOT RUN → **不得报告“全部交付完成”**。可报告局部 Alpha/部分完成。

## UI 设计与行为验收（随 P0 页面验收）

UI 实施必须对照 `ui-design/DESIGN-SYSTEM.md`、`PAGE-INTERACTIONS.md`、`AGENT-IMPLEMENTATION.md` 与 `screens/01…11`。概念参考图只供氛围参考；`prototype.html` 仅为交互示意，其示例值/示例数据不作为真实状态或验收证据。若视觉稿与 PRD、契约或安全要求冲突，以项目规范与后端契约为准。

- 六个一级页面及五个对话框覆盖真实路由、成功/空/加载/失败/中断/禁用状态；屏幕尺寸 1512×982 和 Windows 125% 缩放下检查，内容宽度低于约 1120px 时双列布局有可读的堆叠降级。
- 核对 AppShell 的 232px 侧栏、66px 顶栏、浅色 token、字体层级、卡片/控件圆角与间距；页面截图差异记录可复现偏差，不以概念图代替正式 screens。
- UI 的环境、项目、Run、模板、媒体元信息、缓存与任务进度以 Go/Wails 为真源（播放器当前时间等局部交互除外）；抽查不得出现写死的 5/5 就绪、项目卡、百分比、模板结果、API 测试通过、路径、缓存容量或虚假人物/视频画面。
- 逐个验证 P01–P06 的关键动作确实调用既有后端 binding；导入、隐私同意、开始/取消/恢复、模型/ASR 测试、目录浏览、缓存清理和诊断导出均不得以纯前端假状态冒充成功。
- D01–D05 验证确认/取消和数据边界；D02 未主动同意不得发云请求；D04 只在输出验证成功后出现；D05 不删除源视频、项目数据库、exports 或活动任务引用的缓存。
- 键盘 Tab/Shift+Tab、≥2px 焦点环、可见 Label、WCAG AA 文本对比度、`prefers-reduced-motion`、Esc 仅关闭对话框且不取消任务；状态须有文字语义，不只靠颜色。
- 执行页验证 Snapshot → 事件补齐 → subscribe → gap 补齐，按 seq 更新且只展示公开决策摘要/工具记录，不含模型私有推理或密钥。

- 对照 `docs/17-UI-DESIGN-ALIGNMENT.md` 验证原型差异处理和接口缺口；未定义/未实现项保留 NOT RUN/BLOCKED，不把假按钮或禁用 P0 当作完成。前端 lint、TypeScript/Svelte check、build 和 E2E 页面跳转/关键交互测试保留实际日志。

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
