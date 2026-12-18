# 02 · 页面结构与交互规格

## 导航信息架构
一级页面：`/` 项目首页、`/project/:id` 项目工作台、`/project/:id/run/:runId` 执行与结果、`/settings/ai` AI 配置、`/settings/runtime` 运行环境。另含首次启动引导和若干模态窗口。无 Timeline 页面。

## P01 首次启动 / Runtime Check
**入口**：首次启动或关键运行时丢失时。**组件**：Logo、运行时检查表、存储目录、开始按钮。
- `loading`：检测 node.exe、ffmpeg.exe、ffprobe.exe、Chromium headless shell、WebView2、可写目录；不要只检测 PATH，要优先使用安装包内的资源。
- `ready`：进入 AI 设置或首页。
- `blocked`：显示具体缺失依赖、版本和修复步骤；禁止显示虚假“全部就绪”。
- `degraded`：无云网络不阻止查看本地工程，但禁止开始需云 ASR/LLM 的步骤。
- 检查可点击重试；WebView2 缺失时按 Wails 官方发行方案处理。

## P02 项目首页 `/`
**区域**：顶部新建项目、最近工程卡片、最近失败任务、设置入口。
- `empty`：明确入口“导入你的第一个口播视频”，展示支持格式（Alpha 重点 mp4）。
- `loaded`：项目名称、时长、上次运行状态、输出状态及继续按钮。
- `missing_source`：源文件丢失时显示“重新定位”，禁止悄悄删除缓存。
- `new`：系统选择文件后先 ffprobe 校验，成功才创建 Project。
- `open`：加载 ProjectSnapshot，从事件 seq 补齐；不自动重复调用付费 API。

## P03 导入与项目工作台 `/project/:id`
**左右结构**：左侧视频静态缩略图/播放器与源信息，右侧 Agent 需求输入和方案摘要；底部可折叠操作日志。
- 文件选择：MP4 可直接进入；格式错误/无音轨/超范围/损坏提示明确原因；源路径不可写时仍可导入只读文件。
- 顶部显示：视频分辨率、时长、码率、工程路径；支持“在资源管理器显示”。
- 输入：多行提示词，示例“突出三个关键观点，使用简洁知识讲解风格”，按 Ctrl+Enter 发送。
- 引导：首次启用云服务时展示“音频发送给 ASR、转写发送给 LLM”说明和确认。
- 启动按钮：`idle→validating→starting→running`，重复点击不得生成重复 Run；保存 run_id 后跳转执行页。
- Agent 规划未完成不显示“已生成计划”；计划不合法则显示失败并建议更改模型或重试。
- 模板浏览：首版只列内置模板名称、封面、用途和参数示例，不能导入未经验证的 JS 包。

## P04 执行页 `/project/:id/run/:runId`
**布局**：左侧视频预览与最终产物，右侧 AI 导演过程；底部 Stage 卡片与活动日志。
- Stage 卡片：probe/asr/plan/render/compose/verify，各有状态、重试次数、耗时、输入/输出引用。Render 展开显示每个 Overlay。
- 事件流：区分“Agent 说明”“工具调用”“系统日志”，默认仅显示用户可理解的理由和结果；开发者可展开 JSON 摘要，Key 脱敏。
- 计划卡：列出每个场景 title、template、start、duration、对应原文依据；模型提交前可显示预览建议，提交成功再标示已采用。
- Progress：Remotion 帧数/总帧数；FFmpeg 时间戳/总时长；未知进度使用不确定状态，禁止伪造百分比。
- Action：运行中 `取消`、失败 `从失败步骤继续`、完成 `播放输出` / `打开输出目录` / `再修改`（Alpha 可将后者标为后续支持）。
- `failed`：错误码、用户提示、可恢复性、可展开技术日志；纯网络失败和本地运行时缺失分开提示。
- `interrupted`：重启后显示“发现中断任务”，一键恢复；无需用户逐条恢复已成功步骤。
- `completed`：播放器加载 exports 的视频；如 WebView2 不支持编码则允许调用系统播放器且说明原因。
- `cancelled`：关闭进行中的子进程，清理未完成临时资源，保留成功缓存。
- UI 订阅事件：先 `GetRunSnapshot` → `ListEvents(after_seq)` → subscribe → 再次补齐 gap，保证重连不丢事件。

## P05 AI 设置 `/settings/ai`
**Sections**：LLM Provider、API Key、模型与协议、ASR、隐私、模型测试结果。
- LLM profile：显示名称、协议、Base URL、model ID、最大预算；OpenAI-compatible 默认，自定义 Anthropic 可在有能力时开启；不允许未验证的“万能兼容”。
- Key：输入后调用 Go 安全存储；保存后只展示掩码（末尾可选 4 位），不提供原值读取 API；删除需确认。
- Test：先 text，然后 Tool Calling roundtrip；展示用量/延迟/失败细节；未通过不得启用 Agent 正常运行。
- ASR：Groq、`whisper-large-v3-turbo` 默认；支持设置模型、语言和时间戳要求；连接测试可用小样本。
- Privacy：首次启用云 ASR/LLM 才需要明确同意；设置页可复查传输字段。
- No key：允许在离线模式查看已完成的工程/缓存结果，发起新分析时指出缺 Key。

## P06 Runtime & Storage 设置 `/settings/runtime`
- 展示 Go/Wails/Node/FFmpeg/Chromium 实测版本与路径；区分 bundled 与 external。
- 显示工程默认目录、缓存大小、空闲空间、运行日志导出（脱敏）。
- 清除缓存需要确认，只删除可重建产物，绝不清理用户源视频或 exports。
- 有进行中任务时禁止删除被引用的缓存，提示先取消任务。

## 通用窗口与组件
- AppShell：顶部项目标题/返回/设置，左侧侧栏（可隐藏），全局通知。
- Dialog：选择源素材、重新定位素材、云数据传输确认、错误详情、清空缓存确认。
- Toast：成功、可恢复失败、不可恢复错误；Toast 不是唯一反馈，关键错误须保留在页面。
- Accessibility：Tab 顺序、可见焦点、按钮 loading、进度 aria 信息、文本对比度；不应仅靠颜色表示状态。
- 快捷键：Ctrl+Enter 提交，Esc 关闭模态框（不直接取消后台任务）。

## 页面状态与路由不变量
- 后端为状态真源；禁止前端直接改 Run/Step 成功状态。
- 页面刷新/关闭重开：只根据项目/Run ID 恢复，不要求保留页面内存状态。
- 相同 Run 的连续启动按钮点击应产生同一个运行结果或冲突错误，不可重复计费。
- 页面的预计费用与预计完成时间暂不展示；只显示实际 API 用量和各阶段耗时。
