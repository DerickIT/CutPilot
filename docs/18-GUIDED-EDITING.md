# 18 · 从口播理解到用户确认：协作剪辑设计与来源

2026-12-19 · Developer 设计记录。六组只读调研汇总；上游源码与文档不是本机运行、中文成片质量或再分发授权的证据。[ADR-011](adr/011-guided-editing.md) 规定用户决定权；本文说明选择依据。P0 不加入自动 Vision、动效市场、外部脚本或新的工作流阶段。

## 一个可检验的创作决策

合成用例，非实际用户视频。原片 00:02.000–00:05.200：“不是降价百分之三十，而是降到原价的百分之三十。”

- **听到了什么**：显示 Go 从转写段回查的原句和时间，可点击回听。主题概括为 AI 判断，不当作源文件属性。
- **为什么值得加标题**：两个相同数字代表不同含义。建议在转折处用 `chapter-title@1` 显示“降价 30% ≠ 降到原价的 30%”，而非重复一个脱离语境的“30%”。不建议再叠加第二个动效抢占注意力。
- **用户怎么改**：撤选标题只留 `basic-ass` 字幕，在本地更新预览清单，不重新付费；或补充“标题再短一些”，主动请求新建议。若用户要求“放左边，别挡脸”，而当前模板无定位参数且没有视觉分析，应明确说明限制，允许放弃标题，不承诺自动避让。
- **实际执行什么**：Go 返回选择后的计划，用户确认所见版本。撤选后即使原候选仍有标题，渲染器也不能收到该场景。见 [对应数据](contracts/examples/plan-review.json) 与 [C01–C07](09-ACCEPTANCE.md)。

## 1. 理解视频：能证明什么就展示什么

| 证据 | 可以说 | 不能推断 |
|---|---|---|
| 本机 ffprobe | 时长、轨道、画幅、旋转等 | 内容类型、画面主体 |
| 授权后转写的时间段 | 这段口播的识别结果、可定位时间 | 逐字准确、说话者身份 |
| Pi 对转写的概括 | 可能的主题、转折、章节和强调理由 | 画面有人、人物在右侧、没有挡脸 |
| 后续可选本地信号 | `silencedetect` 检出低音量；`scdet` 检出帧差 | 必须删掉停顿、一定发生切镜；闪光也会造成帧差 |

[Groq ASR](https://console.groq.com/docs/speech-to-text) 支持 verbose JSON 和段/词时码。P0 用中文、段级优先；低可信内容提示回听，不均分出假词时码。费用按实际请求统计，最低计费时长和价格须按当时模型核对；失败重试可能再次收费。按[数据政策](https://console.groq.com/docs/your-data)，默认推理处理不等于承诺绝不留存，故障及滥用调查等存在例外，不为用户预设 ZDR。详见 [数据边界](15-SECURITY-PRIVACY.md)。

后续若有画面理解需求，先评估本地代表帧与场景筛选，再单独审批视觉处理范围。不能从 ASR 或模型配置推导图像同意。参考 [FFmpeg filters](https://ffmpeg.org/ffmpeg-filters.html#silencedetect)、[scdet](https://github.com/FFmpeg/FFmpeg/blob/master/libavfilter/vf_scdet.c)。

## 2. Editing Skills：首版写一套可复核的导演规则

P0 在 `worker/src/agent/prompts/` 维护一份随包、只读、版本化的 `cutpilot-video-director` 知识，逻辑上分下列规则，不为每条规则启动 Agent。Skill 决定是否值得编辑；Catalog 提供当前可执行选项；EditPlan 只表达实际动作。

| 观察 | 推荐操作 | 反例或降级 |
|---|---|---|
| 观点转折、章节开始、口播明确列举 | 先定位原句，选最有价值的转折，标题保持原意 | 开场寒暄或每隔数秒固定加标题；没有好位置可只加字幕 |
| 数字、单位、否定、条件、专名 | 同原句核对，保留“并非”“仅当”等限定 | 只放大数字会误导时不用强调，识别存疑提示回听 |
| 中文换行 | 按语义分组再测量字宽，优先一行；避免标点行首、左引号行尾、数字与百分号拆分 | 按英文空格切中文、按固定字数无条件断行 |
| 动效与字幕竞争 | 默认保留字幕区域；只推荐已验证画幅和时长 | 当前无安全位置或无法表达目标时说明局限，不虚构模板参数 |
| 用户明确不要动效 | 仅提供字幕建议，解释将保留原音 | 不能为了展示模板强行加标题；什么都不做时允许退出 |

版本变更用同一批脱敏样例检查引文可定位、否定/数字不失真、无越权建议、有合理留白；记录失败反例，不以 JSON 合法代替创作质量。上游只供调研，不直接摘录打包：

- [W3C 中文排版](https://www.w3.org/TR/clreq/#prohibition_rules_for_line_start_end)、[WAI 字幕](https://www.w3.org/WAI/media/av/captions/#automatic-captions-are-not-sufficient)：换行禁则和自动识别误读；不能把字幕识别当成校对完成。
- [Netflix 简中指南](https://partnerhelp.netflixstudios.com/hc/en-us/articles/215986007-Chinese-Simplified-Timed-Text-Style-Guide) 是特定交付条件，不照搬其字符数/秒到竖屏口播；[使用条款](https://help.netflix.com/legal/prodsvcsterms) 不作为再分发许可。
- [Remotion 字幕 Skill](https://github.com/remotion-dev/skills/tree/main/skills/remotion-captions) 可参考时码和源片段关联方式，未核实独立复用许可；不安装、不执行。

## 3. Pi 运行边界

静态依据：[1.10.0 元数据](https://registry.npmjs.org/@earendil-works%2fpi-coding-agent/1.10.0)、[SDK 参数与默认资源](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/src/core/sdk.ts#L64-L103)、[提示组装](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/src/core/system-prompt.ts#L190-L203)、[可调用工具](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/src/core/agent-session.ts#L1609-L1621)。锁定并运行前不宣称兼容。

- 每次规划显式提供隔离工作目录、模型、凭据来源、内存 settings/session 和最小资源加载器。无 read/bash 时不能依赖默认技能目录发现；由应用将审核过的文字直接组装为系统指令。不得因此打开读盘工具或扫描用户目录。确认提示中没有本机用户名和绝对路径。
- `customTools` 提供定义，`tools` 是名称列表。检查 `getActiveToolNames()` **和** `getCallableToolNames()`，包括隐藏可调用项。若端点不支持点号，测试五个固定下划线别名与现有五个 RPC 的双向一一映射；不允许任意字符串替换或动态查找方法。不能证明隔离则拒启。
- 不以自然语言“已完成”、调用 ACK 或单个工具的 `terminate` 推定成功。混批工具可能继续调用；成功提交后禁止再覆盖当前候选。核对同一 attempt 的 settled，再由 Go 进入待确认。上游 [工具终止语义](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/extensions.md#L2320) 不能代替 [05 的检查点](05-WORKFLOW-RECOVERY.md)。

## 4. Motion Library：首个模板自行实现，逐项审核再扩库

P0 只需一条可验证的 `chapter-title@1`。Catalog 由 Go 按安装清单、模板版本和实际资源过滤，Pi 和 UI 共享同一可用集合；不因 Schema 枚举含有关键词模板就认为已安装。沿用 Manifest v1 的 `description` 说明用途，暂不塞入未定义的 tags、外链或代码。画幅、时长、标题长度等限制由 Go 复核。视觉预览与导出共用模板实现。以下是参考优先级，不是已引入的依赖清单。

| 来源 | 适配判断 | 准入结论 |
|---|---|---|
| [Magic UI BlurFade · e5cde31](https://github.com/magicuidesign/magicui/blob/e5cde3180ee339fccdebdd572cf0aaed60d0304f/apps/www/registry/magicui/blur-fade.tsx) | 低：将视口触发改成局部帧驱动的淡入、微移，模糊仅用于短暂入场 | 优先独立实现。[MIT](https://github.com/magicuidesign/magicui/blob/e5cde3180ee339fccdebdd572cf0aaed60d0304f/LICENSE.md) 的声明义务不覆盖 Pro 或独立素材 |
| [Animate.css fadeInUp · v4.1.1](https://github.com/animate-css/animate.css/blob/v4.1.1/source/fading_entrances/fadeInUp.css) | 低：只需位移与透明度，不依赖 CSS 时钟 | [标签许可](https://github.com/animate-css/animate.css/blob/v4.1.1/LICENSE) 与 [main](https://github.com/animate-css/animate.css/blob/main/LICENSE) 不同，不只看包版本 |
| [React Bits BlurText · 14b5503](https://github.com/DavidHDev/react-bits/blob/14b5503e0fe85fa507300b71ca108facbaeb1932/src/content/TextAnimations/BlurText/BlurText.jsx) | 中：中文须按字素而非空格错峰 | [附加许可限制](https://github.com/DavidHDev/react-bits/blob/14b5503e0fe85fa507300b71ca108facbaeb1932/LICENSE.md)；不把移植组件收录或分发为模板 |
| [lottie-web 5.13.0](https://github.com/airbnb/lottie-web/tree/v5.13.0) | 中高：帧率映射、表达式和外链审查 | 暂缓；播放器 MIT 不覆盖动画文件，[素材许可](https://lottiefiles.com/page/license) 另核，不能批量搬库 |

准入顺序：固定来源及修订 → 逐项核代码、字体、素材、商用与分发权限 → 内置逐帧实现 → 封闭参数、无网络、无运行时脚本 → 横竖屏和透明边缘验片 → 真实预览、资源哈希、SBOM/NOTICE → 发布 Catalog。任一条件不满足不推荐。

## 5. 用户审阅：最短可行路径

P03 在原视频旁允许空需求发起分析，D02 控制数据外发。P04 复用计划卡，先展示依据和可选动作，随后显示用户将批准的当前版本。无需新增路由或时间线。人离开时停止计时和后台资源占用，重开能继续审阅；批准后只做用户选择的内容。交互以 [02](02-UX-PAGES.md) 为准，快照与冲突见 [04](04-CONTRACTS.md)，待确认态与旧稿差异见 [17](17-UI-DESIGN-ALIGNMENT.md)。

## 6. 质量、进度与发行

- [透明视频](https://www.remotion.dev/docs/transparent-videos) 与 [renderMedia](https://www.remotion.dev/docs/renderer/render-media)：首测透明 MOV，`imageFormat: 'png'`、`codec: 'prores'`、`proResProfile: '4444'`、`pixelFormat: 'yuva444p10le'`，`concurrency: 1`。透明底上做入场、停留、退场；不能把浏览器实际耗时、随机数或独立 CSS 动画当视频时钟。先验 [07](07-MEDIA-PIPELINE.md) 的质量门槛，再测复用 bundle 和浏览器对耗时的影响。
- [renderer 4.0.550 发布包](https://registry.npmjs.org/@remotion/renderer/-/renderer-4.0.550.tgz) 静态核查：`onStart.frameCount` 提供分母，`onProgress.renderedFrames` 仅为成图计数，首个进度可能先到。该版 `progress` 是包含编码封装的片段比例，不能当整条视频进度或把内部权重写死。按 [14](14-QUALITY-OBSERVABILITY.md) 分段展示。随包核对浏览器、`@remotion/compositor-win32-x64-msvc` 原生文件及其 FFmpeg/DLL，并非仅放一个最终合成用 FFmpeg 即可。
- [Remotion 4.x 条款](https://www.remotion.dev/docs/terms-4-0#software-license)、[FAQ](https://www.remotion.dev/docs/license/faq)、[遥测](https://www.remotion.dev/docs/telemetry)：不能由开源示例或个人免费资格推定桌面编辑器再分发权。以锁定版本 LICENSE 和实际主体核对；发行前向许可方澄清桌面再分发、逐片段与最终成片的计量方式、用量请求及离线运行条件。不要把未来版本条款套用到 4.x，不在客户端嵌入商业私钥；不能把不可见的联网行为当作已获用户同意。
