# 07 · ASR、Remotion、FFmpeg 媒体管线

## 视频验收范围
输入：可读 MP4 H.264 + AAC（至少一条视频和一条音频流），30–60 秒，横屏/竖屏；输出：同画幅、1080p 或源分辨率限幅、30fps H.264/AAC MP4。变帧率手机素材作为额外测试，工程通过 src PTS 记录时间，Alpha 可先统一生成 CFR 代理。

## Probe
`ffprobe -v error -show_streams -show_format -of json <path>`；Go 解析首条视频与指定音轨，校验 duration、rotation、fps、音轨、源素材哈希。检测 VFR/HDR 等并提示，不能将复杂素材强行宣称已兼容。

## ASR
- Go 使用 FFmpeg 提取 mono 16kHz 音频；建议 FLAC/压缩格式以符合云服务文件限额；上传前 UI 提示隐私。
- Groq 默认接口 `POST /openai/v1/audio/transcriptions`，模型 `whisper-large-v3-turbo`，`response_format=verbose_json`，`timestamp_granularities[]=segment`，可附加 word；`language=zh`。
- 如果 word-level 对中文对齐不可靠，使用 segment-level 字幕；不能用均匀切分伪装精确词时间戳。
- 规范化转写到 `segments` start_ms/end_ms/text，不允许负时间、超过视频时长、倒序或空正文；落盘成功后再标记 ASR Step 成功。
- 网络错误、401、文件过大应有专门错误码与恢复 UI；超过服务大小上限的音频 P0 要明确告知，P1 支持分块。

## EditPlan → Render
- 产品链路仅使用 Go 核验过的当前已批准计划，候选不可触发渲染或合成。Agent 提交模板 ID、时间范围、props；Go 校验、转换 `durationFrames=ceil(duration_ms*fps/1000)`；不要浮点多轮累加。
- 模板必须是确定性 React/Remotion Composition；依赖帧号而非 Date.now()、网络请求、随机数。
- Alpha 最少 `chapter-title@1`：入场/停留/退场，中文字体已打包，透明背景。
- Node Worker 缓存 Remotion bundle；Render 每次调用仅执行一个 scene，按 job ID 发 progress；源视频不经过 Remotion。
- 优先验证 ProRes 4444 + Alpha 正确性；如果打包/编码冲突，可以按 ADR 选择 VP9 Alpha 或 PNG 序列，但必须由 QA 使用真实 Alpha 检查。
- Alpha 采用 1 个渲染并发，防止 Chromium + FFmpeg 过度占内存。

### 效果优先的验证基线
- 先用 5 秒、30fps 的真实中文章节标题做 150 帧试渲染，候选参数和版本证据见 [18](18-GUIDED-EDITING.md)。按局部帧号控制入场、停留、退场，固定字体与资源；中文长标题先测量再分行，不能靠裁切塞进画面。预览来自同一模板真实渲染产物，不在 Svelte 复刻一套动画。
- 解码透明层检查全透明区、过渡半透明像素和实色文字，分别叠加深浅背景检查黑边、闪帧、入退场和字幕安全区；横竖画幅都测。字体未加载、字形缺失或效果不可用要报错，不以系统随机回退、静态卡片或减帧冒充成功。进度条按 [14](14-QUALITY-OBSERVABILITY.md) 区分成图、编码与合成。

## FFmpeg 合成
管线：源视频标准化 → ASS 字幕（文本来源 ASR） → 透明动效 overlay（根据场景 start_ms） → 保留源人声 → 可选 BGM（P1） → 编码 MP4。最终音视频时长应在 1 帧或合理容差内对齐。字幕字体包内可商用，禁止默默使用无法分发的字体。
- 滤镜链以 `filter_complex_script` 文件构建，使用参数数组传给 ffmpeg；避免 Windows 命令长度及 shell 注入。
- 对 Overlay 设置明确开始/结束；无叠加场景仍需可导出基础字幕。
- P0 一个 Overlay；如果多 Overlay 加入测试，要保证输入索引和滤镜链合法。
- `-progress pipe:1` 解析 `out_time_us`，UI 只能展示实际进度。
- 硬件编码探测作为优化，遇驱动/滤镜不兼容必须具备可用的软件编码 fallback。软件编码许可证和随包分发需复核。

## 产物验证
- `ffprobe`：视频流、音频流、目标分辨率、时长、fps、codec；不能只看退出码。
- 画面抽取 3 个时刻（叠加前、叠加中、叠加后）进行像素或人工审查；无黑底、透明失效、字幕重叠、错位。
- 输入视频 SHA256 前后相等；最终 MP4 由本机播放器打开并能听到原音。

## 授权
Remotion、Node、FFmpeg（具体构建许可证）、字体和素材均须在安装包生成 SBOM / NOTICE。Remotion Automators 许可商业化分发前核实，不以个人免费资格推导所有客户场景。
