# CutPilot Alpha 页面交互规格 / 设计映射

本文件补充 v0.4 `docs/02-UX-PAGES.md`，冲突时以技术协议和后端契约为准。页面 route 与真实项目 ID 绑定。

| 编号 | 截图 | Route / 展示 | 关键操作 | 关键状态 |
| --- | --- | --- | --- | --- |
| P01 | `01-onboarding.png` | 首次启动 / 环境检测 | 重新检测、选目录、继续 AI 配置 | checking, ready, degraded, blocked |
| P02 | `02-project-home.png` | `/` 最近工程 | 新建、打开、继续失败任务、重定位素材 | empty, loaded, missing_source |
| P03 | `03-project-workbench.png` | `/project/:id` 工作台 | 播放原视频、填写任务、启动 Run、浏览内置动效 | idle, validating, starting, error |
| P04 | `04-agent-execution.png` | `/project/:id/run/:runId` | 预览、取消、继续、打开结果、查看日志 | running, failed, interrupted, completed, cancelled |
| P05 | `05-ai-settings.png` | `/settings/ai` | 保存 Provider、密钥、模型测试、ASR 测试、隐私设置 | key_missing, testing, pass, failed |
| P06 | `06-runtime-storage.png` | `/settings/runtime` | 环境诊断、设存储路径、清缓存、导出诊断 | ready, degraded, insufficient_space, busy |

## P01 首次启动

1. 启动先获取真实 RuntimeCheck，不要将视觉稿的「5/5 已就绪」写死。
2. 如 Node / FFmpeg / Chromium 缺失，列出实际路径和错误及修复步骤，禁用依赖相关的继续操作。
3. 可浏览本地工程的降级模式不阻塞查看缓存。
4. 点击「继续配置 AI」导航到 P05。

## P02 项目首页

1. 新建点击后弹出 D01 导入对话框。
2. 卡片根据项目状态显示已完成、进行中、等待继续；点击跳到 P03 或 P04。
3. `missing_source` 卡片要提供「重新定位」入口。
4. 创建成功后获得 `project_id`，禁止用假 ID 启动后端。
5. 空项目首页应替换三列占位项目，显示单一明显 CTA。

## P03 项目工作台

1. 使用 Go 暴露的 ProjectSnapshot 显示媒体信息。
2. 播放器默认预览源文件，不加载不真实的生成动效。
3. 输入 Ctrl+Enter 或点击按钮发送；按钮在 `starting` 禁用，防止重复计费。
4. 首次使用云 ASR/LLM 弹出 D02 隐私授权。
5. 工程 Run 创建成功跳 P04；缺模型 Key / 不支持 Tool Calling 时留在本页并显示可操作提示。
6. 模板卡片只展示「已安装且验证通过」的模板，不允许导入任意执行代码。

## P04 执行与结果

1. 首次进入：`GetRunSnapshot`，再 `ListEvents(after_seq)`，开始订阅，最后再补 gap。
2. 展示六个步骤：probe / asr / plan / render / compose / verify，render 展开 Overlay 子任务。
3. Pi Agent 内容显示：**决策摘要、已提交计划、工具执行**；不展示/不要求模型私有内部推理。
4. 所有状态由 Go 的持久化结果更新；Node 的进度需经过 Go 转发。
5. `failed|interrupted` 展示 D03，包含可复用产物和下一步重试按钮。
6. `completed` 展示导出视频、打开目录与再次制作入口；导出成功可展示 D04。
7. `cancelled` 只保留已成功产物，未完成文件不要当作成功。

## P05 AI 配置

1. Provider + 协议 + Base URL + model ID 必须分字段管理。
2. API Key 仅通过 Go 安全存储，只向 UI 返回是否配置与掩码，禁止读回原始值。
3. 「测试模型连接」必须做文本响应和工具调用往返两项检查，只有两项通过才标记 Tool Calling 成功。
4. ASR 配置独立测试语音识别与时间戳能力。
5. 无 Key 允许离线查看旧项目，但不能启动新云端分析。

## P06 Runtime 设置

1. Node、FFmpeg、ffprobe、Chromium、Wails/WebView2 版本来自实际探测。
2. 清缓存弹 D05；有正在执行任务时不允许删除被引用的缓存。
3. 源视频、工程数据库和 exports 永远不在「清理缓存」操作范围内。
4. 诊断包必须脱敏，不包含凭据、全文转写和完整音视频文件。

## 五个扩展状态 / Dialog

- D01 `07-import-dialog.png`：新建工程、上传本地视频、格式检查、创建前确认。
- D02 `08-cloud-privacy-dialog.png`：音频给 ASR、转写给 LLM 的用途及确认。
- D03 `09-failure-recovery-dialog.png`：错误码、缓存成功步骤、失败步骤、日志和继续动作。
- D04 `10-export-completed-dialog.png`：成片预览、视频信息、打开输出目录。
- D05 `11-clear-cache-dialog.png`：安全清理说明和防误删确认。

## 非目标

- 无传统 Timeline、无多轨素材管理页面、无多模板代码编辑器。
- Alpha 只支持有限内置模板；参考视频视觉重建、MotionGit 市场、任意 Agent 生成代码延后。
- 所有画面中的「已就绪」「67%」「3/6」都是示例值，开发不得写死。
