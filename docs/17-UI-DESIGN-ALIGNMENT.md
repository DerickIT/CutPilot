# 17 · UI v0.5 设计对齐与实现前检查

## 状态与依据

2026-12-19：初次纳入 `ui-design/` 仅同步设计基线。后续 ADR-011 单独调整 P03/P04 的建议与确认行为，补充 04 的候选与审阅契约，不修改 ADR-001–010。下方初次检查记录为历史记录，不代表应用已实现或验收。

必读来源：
- `ui-design/README.md`：设计交付包边界与阅读顺序。
- `ui-design/DESIGN-SYSTEM.md`：token、排版、布局、状态、动效、可访问性和真实素材要求。
- `ui-design/PAGE-INTERACTIONS.md`：P01–P06、D01–D05 的行为及状态。
- `ui-design/AGENT-IMPLEMENTATION.md`：前端实施、自检与独立 QA 要求。
- `ui-design/screens/01-onboarding.png` 至 `11-clear-cache-dialog.png`：逐页正式视觉目标；`CONTACT-SHEET.png` 仅作全局索引。
- `ui-design/prototype.html`：已阅读 HTML/CSS/JS 源码；仅作离线演示参考，本轮未运行浏览器点击验证。导航使用演示查询参数，按钮不等同真实后端调用。
- `ui-design/reference/` 三张概念图：仅供品牌气质参考，不采用其中额外页面、功能、人物或 macOS 窗口控件。

规范入口为 `docs/02-UX-PAGES.md`；质量门禁为 `docs/09-ACCEPTANCE.md`。视觉以正式 screens 和设计系统为准，行为以 PRD、接口、安全、恢复规范为准；不能为了像截图而伪造数据。下列差异用于解释现有约束，不代表批准扩展 P0。

## 原型与现有规格的差异处理

| 设计包中的示意/缺项 | 实施要求与依据 |
|---|---|
| 03 图“默认自动执行”、04 图提交后直接渲染 | 后续 [ADR-011](adr/011-guided-editing.md) 覆盖该行为。P03 获取建议，P04 在 plan 卡选择、补充和独立确认。03/04 仍是布局基准，新增待确认态须提供单独截图。D02 不批准制作。 |
| `MP4 / MOV`、2–4 分钟示例项目 | Alpha 正式验收仍为 30–60 秒 H.264/AAC MP4（PRD、媒体规格）；UI 不将 MOV 或更长素材显示为已承诺支持。非验收范围输入须明确提示限制，不悄悄扩大兼容声明。 |
| 章节、关键词、研究卡片三个模板 | P0 至少 `chapter-title@1`；关键词为 P1，研究卡片不是已定义能力。不在真实模板列表冒充已安装。必须由真实模板 Catalog 决定展示；用户要求不支持效果时给出限制说明。 |
| 日志中的 `editplan.submit` | 实际受控工具为 `plan.submit`；示例文案不能引入第二个方法名。 |
| `RENDER_WORKER_EXITED` | 使用实际契约错误码 `E_WORKER_EXITED`，并保留 render 阶段/scene 上下文；不能仅为匹配截图引入未定义错误码。 |
| UI 阶段名 `asr`，持久化流程为 `transcribe` | `asr` 是语音转写阶段的页面称呼；固定领域阶段以 `probe → transcribe → plan → render → compose → verify` 为准。实现前在 binding/事件适配层明确映射与测试，不能产生第七阶段或自行修改协议。 |
| “自动恢复未完成任务”开启 | 启动自动发现并标记 interrupted、校验成功缓存；由用户点击 Resume 后继续。不得因打开页面/重启而自动触发新的付费 ASR/LLM 调用。若要让开关改变执行语义，需要先提出决策并获用户批准。 |
| 云隐私勾选框默认已勾选、设置中云上传开关已开启 | 原型演示状态不是授权。首次同意框默认未勾选，用户主动确认后才允许外发；“返回设置”进入配置而非开始任务，关闭/取消不发送。设置中只显示真实授权状态。 |
| 缓存卡把“转写”与临时文件并列 | 工程内权威 transcript/EditPlan/SQLite 及 exports 不属于普通缓存清理目标。不得把可能需要重复付费才能恢复的唯一转写当成无损可重建缓存。临时副本是否可删由 Go 引用/恢复校验决定。 |
| 浅色 11px 说明文字、部分窄按钮竖排、路径转义丢失 | 保留视觉层次，但应修正对比度、换行和路径显示。WCAG AA、125% 缩放可读性优先，不复制原型缺陷；对照记录必要偏差。 |
| 假人物、渐变项目缩略图、5/5、67%、3/6、版本、路径、用量 | 全部替换为真实媒体/后端状态。未获得数据时显示加载、空状态或未知，不用设计示例补齐；模板预览必须来自真实内置模板渲染。 |
| 运行时 Go Core / Wails 行 | 表示内置应用及构建版本，不要求用户机器安装 Go 编译器或 Wails CLI。Node/FFmpeg/ffprobe/Chromium 优先检查随包运行时；WebView2 为系统运行时。 |
| 无选中项目/Run 时侧栏仍能直跳工作台、执行页 | 必须先建立真实 project_id/run_id 上下文；无上下文时给出选择/创建项目提示，不生成假 ID，不隐式启动新任务。 |
| “更换素材”与“重新定位” | 既有 Relink 用于丢失源素材的重定位，不等同替换成另一段内容。任意更换素材及缓存失效规则尚未定义；在定义/批准前不伪装成 Relink，可明确标注暂不支持并提供新建项目入口。 |
| “再次制作/再修改”、隐私与费用、外部模板入口 | 按 PRD 的已实现范围呈现；再修改允许明确标为后续支持，不增加代码编辑器、时间线、素材市场、预计费用/预计完成时间。用量只显示实际可得数据。 |

## 页面、状态和绑定责任

下表中的方法来自 `docs/04-CONTRACTS.md`，仅代表逻辑契约，不表示当前仓库已有实现。UI 只通过 Wails bindings/events 访问 Go；不直连 Node、数据库、LLM 或 ASR。选项卡、输入草稿、焦点、播放器当前时间等局部交互可以由前端维护，不要求每次点击都 RPC；业务状态与权限判断必须由 Go 掌握。

| 页面/弹窗 | 必须覆盖的行为与分支 | 已有逻辑契约 / 实现前缺口 |
|---|---|---|
| P01 首次启动 | checking/loading、ready、degraded、blocked；重新检测、选择存储位置、按真实条件继续配置；离线可查看已有项目 | RuntimeStatus；目录选择/验证/保存契约待补全 |
| P02 首页 | empty、loaded、missing_source；真实项目卡、创建、打开/继续、重定位 | ProjectService.List/Get/Relink；文件选择经 Go/Wails 原生对话框接入 |
| P03 工作台 | idle、validating、starting、error；源视频播放、提示词、内置模板、启动校验、D02；顶部和卡片启动按钮共用防重复入口 | ProjectService.Get、PreviewService.Open/Close、RunService.Start；面向 UI 的模板 Catalog 绑定待补全，Node→Go templates.list 不能直接给前端调用 |
| P04 执行/结果 | running、awaiting_confirmation、failed、interrupted、completed、cancelled；六阶段、建议取舍、确认、真实进度、公开摘要/工具/日志、取消/继续、刷新重连 | RunService.GetSnapshot/ListEvents/ReviewPlan/Cancel/Resume + Wails events；ReviewPlan 为 ADR-011 新增设计，尚未实现；产物/统计和错误摘要字段仍需细化 |
| P05 AI 设置 | key_missing、testing、pass、failed；LLM 与 ASR 独立配置/测试、真实保存反馈与授权状态 | GetPublicConfig、SaveLLMProfile、SaveASRProfile、TestLLM、TestASR、SetSecret、DeleteSecret；隐私/预算设置的持久化字段待明确 |
| P06 环境与存储 | ready、degraded、insufficient_space、busy；真实组件、目录、用量、D05、脱敏诊断 | RuntimeStatus；存储/缓存统计、安全清理、诊断导出逻辑绑定待补全 |
| D01 导入 | 选择/拖放本地视频、取消、校验/探测、失败反馈、成功后取得真实 project_id；进行中防重复 | PickVideo → 展示 Go 探测结果及 warnings → CreateFromVideo(token,name)；拖放待接入，不凭前端扩展名认定媒体有效 |
| D02 云隐私授权 | 分 ASR 音频、LLM 转写/最小上下文说明，未勾选禁用开始；同意/拒绝/返回设置；模型/ASR 测试外发也遵循隐私规则 | 授权必须在 Go 校验并持久化，变更接收方/端点/模型/数据范围按 15 重获授权；不得只用前端 boolean 放行 |
| D03 失败恢复 | 真实错误码、原因、可复用与待重试产物、技术日志、继续；关闭弹窗仍可在页面看到错误/继续入口 | GetSnapshot、Resume；继续前重新校验缓存，不能仅按文件存在标可复用；无法恢复时解释原因而非无条件重试 |
| D04 导出完成 | verify 成功后的真实成片、时长/画幅/编码、返回项目、打开输出目录；缺失/不可播给出提示/回退 | 产物引用经 Go 校验；受限目录打开/系统播放接口待补全，不把任意路径或 shell 暴露给 UI |
| D05 清理缓存 | 真实候选大小、取消/确认、busy、实际清理结果；排除源素材/权威工程数据/exports/活动引用 | 安全清理 binding 尚未定义；需要 Go 校验允许目录和活动引用，不能由 UI 发任意待删除路径 |

缺口解决顺序：先补充并验证 bindings/快照字段、样例、测试与 QA 用例；如涉及协议/Schema 变更同步 ADR，涉及冻结范围或付费/隐私语义变化先请用户决定。未完成的动作应明确禁用并解释，且不能据此声称对应 P0 已交付。

## 实现与验收约束

- 后续 UI 入口先统一 tokens/AppShell/导航/基础控件，再按 P01–P06 实现状态分支与 D01–D05；不改变项目高风险媒体 Spike 优先的开发顺序。
- 每个页面开始前列出组件、行为、状态、现有方法和缺口；先完成真实后端状态驱动，再提交页面交接，不交付永久 mock。
- 截图基准 1512×982，同时记录 Windows 缩放、实际内容尺寸；125% 缩放、小宽度双列堆叠、长中文、长路径、错误状态单独检查。
- 单元/组件/E2E 分别覆盖防重复提交、键盘与焦点、路由 ID 恢复、事件 gap、隐私拒绝、错误/取消/恢复和受限清理。前端 lint/typecheck/Svelte check/build 与页面跳转测试保留真实命令和日志。
- 开发者自检不代替独立 QA。QA 逐页/逐弹窗对照 screens，记录视觉偏差、行为结果、截图和未通过项；本轮文档阅读不代表运行原型或通过 UI 验收。

## 本轮实际检查记录（2026-12-19）

- `python -I scripts/validate-spec.py`：退出码 0，输出 `Validated 6 JSON documents (syntax + sample sanity)`；只检查 JSON 语法和部分样例基本条件，不等于完整 JSON Schema/领域校验，也不检查 UI。
- `git diff --check`：退出码 0，无补丁格式错误；不代表产品功能或视觉一致性通过。
- 未运行浏览器原型、Go/TypeScript/Svelte 测试、应用构建、页面 E2E 或独立 QA。本轮仅更新文档，未安装依赖、未修改生产代码、未提交 Git。
