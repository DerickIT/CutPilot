# CutPilot 软件详细设计文档（v0.1）

> 状态：可开工草案｜日期：2026-12-07｜CutPilot 为占位项目代号，可全局替换 范围：面向出镜博主的 AI 口播视频包装桌面客户端（Go + Wails），本地优先

## 0. 文档说明

### 0.1 目的与读者

本文是实现级设计：读完应能搭仓库、拆任务、写代码、写测试、跑评测。读者是开发者，以及参与开发的 AI coding agent（配套 AGENTS.md 见附录 A）。

### 0.2 规范性用语

- 必须 / 禁止：强制，CI 或评审必须拦截。
- 应当：默认遵循，偏离需在 PR 中说明理由。
- 可以：可选。

### 0.3 事实状态与待验证项

标注 \[待验证 S0-x\] 的结论来自资料调研或经验判断，未经实测。Sprint 0 的 10 个 spike（见 12.4）必须在写业务代码前完成，结论回填本文并更新 ADR。

已调研的外部事实（2026-12 查阅，开工前仍应复核官方文档）：

| 对象 | 事实 | 对本设计的影响 |
| --- | --- | --- |
| HyperFrames | 开源（Apache 2.0）；HTML + data 属性 + 可 seek 动画（GSAP 等）；Node ≥ 22 + FFmpeg；CLI 含 init/lint/preview/render；自带 TTS、转写、抠像；有 Player 与 Studio 包 | 第二渲染 runtime，用于特效类组件 |
| Remotion | 个人与 ≤3 人公司免费；更大组织需 Company License；视频编辑器、prompt-to-video、嵌入 Player 属于 Automators（0.01 美元/次渲染，月最低 100 美元）；Studio/Player 预览不计渲染 | 主渲染 runtime；本地客户端渲染的计费口径必须向官方书面确认 \[S0-9\] |
| magpie | 本地网关 127.0.0.1:3425，兼容 OpenAI Chat/Responses、Anthropic Messages、Gemini 协议并互转，可接本地模型；版本 v0.1.x | 仅作可选预设，禁止硬依赖 |
| pi / omp | rpc 模式为 JSONL stdio 协议 | 本产品不嵌入；仅作开发工具与评测基线 |
| Seedance 2.0 | 火山引擎 2026-04 开放 API | MVP 不接入生成式视频 |

### 0.4 术语表

| 术语 | 含义 |
| --- | --- |
| 工程 Project | 一个视频作品，磁盘上是一个 .cpproj 目录 |
| 操作 Op | 对工程状态的最小原子修改，可逆；所有改动必须经由 Op |
| 回合 Turn | 一组 Op 的原子提交单元（一次用户手动操作、一次 AI 对话回合、一次流水线），也是撤销的粒度 |
| 叠加层 Overlay | 由组件渲染、带透明通道的画面元素（标题卡、要点、图表等） |
| 组件 Component | 可参数化的叠加层模板，由 component.yaml + 源码构成，属于某个 runtime |
| 运行时 Runtime | 组件的渲染技术：remotion 或 html（HyperFrames） |
| 风格包 Style Pack | 以 skill 目录形式分发的一组组件 + 设计 token + 节奏规则 + 素材 |
| 提案 Proposal | 系统给出、待用户确认的修改建议（如口误删除） |
| 代理 Proxy | 用于预览的低分辨率转码文件 |
| US | 微秒，int64，全系统统一时间单位 |
| 锚点 Anchor | 叠加层对转写词的引用，使叠加层随内容剪辑而移动 |

## 1. 产品定义

### 1.1 目标用户与场景

个人博主，出镜拍摄、内容讲解类（知识、测评、观点），不会专业剪辑，期望「导入即出片，再用一句话微调」。

### 1.2 核心流程（四步）

1. 导入口播录像 2. 选风格 3. 一键出初稿（去停顿口误、字幕、讲解包装） 4. 对话微调并导出。 用户不接触时间线；所有 AI 改动以回合为单位可见、可撤销。

### 1.3 MVP 范围

**范围内**：单个出镜主视频的自动包装；词级转写；停顿/口误清理（文本式剪辑）；字幕；讲解类叠加组件；风格包（≥3）；对话微调；版本与撤销；素材库；BGM；预览与导出；模型端点配置（含本地模型、magpie、NewAPI 预设）；skills 加载。

**明确不做**：数字人；生成式视频（Seedance 等）；ComfyUI；TTS 与声音克隆；多素材/多机位拼接；完整手动时间线编辑；人像抠像（v1.1）；云端渲染；账号体系（先用设备令牌）；嵌入外部 coding agent；skills 脚本执行；移动端与 Linux。

### 1.4 功能清单（P0 = MVP 必须）

| ID | 功能 | 优先级 | 说明 |
| --- | --- | --- | --- |
| IMP-01 | 导入单个主视频 | P0 | mp4/mov/mkv/webm，横竖屏，≤4K，≤60 分钟 |
| IMP-02 | 探测、代理、缩略图、波形 | P0 | 后台任务；HDR/VFR/旋转归一化（见 7.1） |
| IMP-03 | 素材重定位与收集 | P0 | 路径丢失可 relink；可一键收集到工程目录 |
| ASR-01 | 词级转写 | P0 | provider 可切换，按指纹缓存，支持热词 |
| CLN-01 | 停顿/语气词提案 | P0 | 规则型，默认接受高置信项 |
| CLN-02 | 重复/断句重说/整句重录提案 | P0 | 规则 + LLM 复核，需用户确认 |
| CLN-03 | 文本式剪辑 | P0 | 在转写文本上选词删除/恢复，视频同步 |
| CAP-01 | 基础字幕（ASS 快速路径） | P0 | 断行与样式来自风格包 |
| CAP-02 | 动态字幕（组件路径） | P0 | 逐字高亮、关键词强调 |
| STY-01 | 内置风格包 ≥3 | P0 | 缩略图与示例预览 |
| STY-02 | 切换风格并保留内容 | P0 | 按 lane/语义重映射组件 |
| STY-03 | 参考视频→匹配风格 | P2 | v1.1 |
| SB-01 | 一键出初稿 | P0 | 分镜 → 组件规划 → 校验 → 应用，失败有兜底 |
| AGT-01 | 对话微调 | P0 | ≥12 类意图，见 12.3 |
| AGT-02 | 回合级撤销/重做 | P0 | 历史不可变 |
| AGT-03 | 澄清提问（ask\_user） | P1 |  |
| VER-01 | 版本列表、命名快照、回退 | P0 |  |
| AST-01 | 内置素材库 | P0 | 字体、音效、BGM，含授权元数据 |
| AST-02 | 用户素材库 | P1 | 标签与搜索 |
| AUD-01 | BGM、闪避、响度归一 | P0 |  |
| RND-01 | 预览 | P0 | 代理视频 + 叠加层 |
| RND-02 | 导出 | P0 | 竖/横；1080p/720p；H.264 |
| MDL-01 | 模型端点配置 | P0 | OpenAI/Anthropic 协议；本地回环端点；预设 |
| MDL-02 | 能力探测与降级 | P0 | 见 6.3 |
| SKL-01 | skills 目录与按需加载 | P0 | 见 5.8、6.5 |
| SKL-02 | 导入第三方 skill | P1 | 仅指令，禁止执行脚本与代码组件 |
| MCP-01 | MCP server | P2 | 暴露同一套工具 |
| SYS-01 | 崩溃恢复 | P0 |  |
| SYS-02 | 自动更新 | P1 |  |
| SYS-03 | 中英文界面 | P1 |  |
| SYS-04 | 日志与诊断包导出 | P0 |  |

### 1.5 成功指标（初始目标，Sprint 0 基线后校准）

| 指标 | 目标 | 测量方式 |
| --- | --- | --- |
| 首稿时间（10 分钟 1080p 口播，导入到可预览初稿） | P50 ≤ 8 分钟（参考机，含云 ASR） | 流水线计时日志 |
| 停顿/语气词提案精确率 | ≥ 0.90 | 人工标注集 |
| 重说类提案精确率 / 召回率 | ≥ 0.70 / ≥ 0.70 | 人工标注集 |
| 对话微调一次成功率（核心评测集 pass@1，推荐模型） | ≥ 85% | eval-core |
| 单回合延迟（云模型） | 首 token ≤ 3s；P50 ≤ 20s | 回合日志 |
| 导出速度（硬件编码） | ≤ 1.5× 实时 | 导出日志 |
| 已提交回合在强杀后的丢失量 | 0 | 崩溃注入测试 |
| 安装包体积 | ≤ 400 MB \[待测 S0-3\] | 打包产物 |

## 2. 总体架构

### 2.1 逻辑架构

```
┌───────────────────── CutPilot 客户端进程（Go + Wails）─────────────────────┐
│ WebView 前端(React/TS) <── Wails bindings / events ──> internal/app(薄适配) │
│                                                                            │
│ ┌──── 应用服务层 ────┐   ┌──────── 领域层（纯逻辑，无 IO）────────┐         │
│ │ pipeline agent     │   │ project(Op/reducer) component          │         │
│ │ export jobs eval   │   │ stylepack(skills) tl(时间)             │         │
│ └─────────┬──────────┘   └────────────────────────────────────────┘         │
│ ┌──────── 基础设施层 ──────────────────────────────────────────────────┐   │
│ │ store(sqlite) asset media(ffmpeg) asr llm render config keyring ...  │   │
│ └───────┬──────────────┬───────────────┬───────────────┬───────────────┘   │
└─────────┼──────────────┼───────────────┼───────────────┼───────────────────┘
          │ exec         │ stdio JSONL   │ HTTPS         │ HTTPS
     ffmpeg/ffprobe   renderer-worker   LLM 端点        ASR 提供方
                      (Node: Remotion   (OpenAI/Anthropic 协议；
                       + HyperFrames)    magpie/NewAPI/本地模型)
```

### 2.2 进程与运行时

| 进程 | 形态 | 生命周期 | 通信 |
| --- | --- | --- | --- |
| cutpilot | Go 主进程 + 系统 WebView | 用户启动 | WebView ⇄ Go：Wails 绑定与事件 |
| ffmpeg / ffprobe | 随包独立可执行文件，exec 调用 | 按任务启动，任务结束退出 | 参数向量 + stderr/progress 管道 |
| renderer-worker | Node 常驻进程（随包 Node 运行时） | 首次渲染时启动，空闲 10 分钟退出 | stdin/stdout JSONL（见 7.6） |
| whisper（可选） | 本地 whisper.cpp 可执行文件 | 按任务启动 | 文件 + 进程退出码 |
| 云服务 | HTTPS | 常驻 | REST（见 9） |

### 2.3 分层与依赖规则（CI 强制，见 11.2）

1. 依赖方向：app → 应用服务层 → 领域层；基础设施层实现领域层/应用层定义的接口（依赖倒置）。
2. 领域层（tl、project、component、stylepack）禁止 import：wails、database/sql、os/exec、net/http、任何基础设施包。领域层必须是可纯内存测试的。
3. 前端只能通过 Wails 绑定与 Go 通信，禁止前端直接请求外部 LLM/ASR。
4. renderer-worker 渲染期间禁止联网，只读本机文件，只与 Go 进程通信。
5. 禁止循环依赖；禁止创建 util、common、helpers 之类的垃圾桶包。

### 2.4 端到端数据流

1. 导入：IMP-01 → ffprobe 探测 → 写入 asset.add Op。
2. 后台：生成代理/缩略图/波形（任务队列，幂等，可重试）。
3. 抽取音频 → ASR → 写入 transcript.set Op（带词级时间戳，按指纹缓存）。
4. 清理：规则 + LLM 生成提案（proposal），用户在转写文本上审阅并接受。
5. 分镜：按风格包规划组件 → 校验（约束/密度/重叠）→ 作为一个 Turn 提交。
6. 预览：叠加层按需渲染为透明短片并缓存；前端用代理视频 + 叠加层播放。
7. 对话微调：agent 回合（读 → 改 → 校验 → 提交），失败自动修复至多 3 轮。
8. 导出：生成 filtergraph → FFmpeg 合成 → 输出文件（可分块并行，见 7.7）。

### 2.5 关键决策记录（ADR 摘要，正式 ADR 放 docs/adr/）

| ID | 决策 | 理由 | 状态 |
| --- | --- | --- | --- |
| ADR-001 | 本地优先，视频处理在本机 | 素材大，上传慢且贵；隐私 | 已定 |
| ADR-002 | Wails（Go + 系统 WebView）做桌面壳 | 团队是 Go；预览需要 HTML 能力 | 待验证 S0-7（版本、WebView 编解码） |
| ADR-003 | 自研 Go agent loop，工具集封闭，无 shell；不嵌入外部 coding agent | 安全、可控、体积；评测集保证质量 | 已定 |
| ADR-004 | 工程 = 事件溯源（op-log + 快照），SQLite | 撤销、版本、崩溃恢复、评测可重放 | 已定 |
| ADR-005 | 叠加层渲染：组件渲染为透明短片 + FFmpeg 合成；原视频不进浏览器渲染 | 长视频逐帧截图太慢 | 待验证 S0-1 |
| ADR-006 | Remotion 为主，HyperFrames 为辅，经 runtime 字段统一 | 生态 vs 特效；合成层与 runtime 无关 | 待验证 S0-2/3/9 |
| ADR-007 | 风格包 = skill 目录（SKILL.md + manifest），渐进式加载 | 与 skills 生态兼容；省 token | 已定 |
| ADR-008 | LLM 端点 = base\_url + key + model + 协议；不绑定任何网关；能力档案驱动降级 | 要支持本地模型、magpie、NewAPI | 已定 |
| ADR-009 | 时间统一 int64 微秒；模型侧用毫秒；禁止浮点秒 | 避免漂移与不一致 | 已定 |
| ADR-010 | 评测集先行，agent/提示词/工具改动受评测门禁 | 追平成熟 agent 的质量 | 已定 |
| ADR-011 | FFmpeg 用 LGPL 构建 + 平台硬件编码器；是否引入 libx264（GPL）须法务决策 | 分发合规 | 待验证 S0-4 |

## 3. 技术栈与版本约束

版本以 go.mod / pnpm-lock 锁定；引入任何依赖前必须核实维护状态与许可证（11.5）。

| 层 | 选型 | 约束与说明 |
| --- | --- | --- |
| 语言 | Go | go.mod 写明 go 与 toolchain，团队统一；开启 race 测试 |
| 桌面壳 | Wails | v2 稳定版或 v3，以 S0-7 结论为准；Windows 依赖 WebView2 |
| 前端 | React + TypeScript（strict）+ Vite + Zustand + Tailwind + Radix UI + i18next | 禁止 any；预览用 Remotion Player |
| 渲染 worker | Node ≥ 22（HyperFrames 要求）+ pnpm workspace | Remotion 与 HyperFrames 版本精确锁定 |
| 浏览器 | 渲染库管理的 headless Chrome | 两个 runtime 能否共用一份 \[待验证 S0-3\] |
| 媒体 | FFmpeg/ffprobe ≥ 6.1，LGPL 构建，含 libass 与平台硬件编码器 | 随包分发，版本记录在工程元数据 |
| 存储 | SQLite（WAL） | 优先纯 Go 驱动（modernc.org/sqlite）以免 CGO 交叉编译 \[评估性能\] |
| 转写 | asr.Transcriber 接口；本地 whisper.cpp（可选）；云 ASR | 选型见 S0-5 |
| LLM | 自研 internal/llm；协议 openai\_chat / openai\_responses / anthropic\_messages | 不引入重型 agent 框架 |
| 密钥 | 系统钥匙串（go-keyring 或等价库） | 禁止明文落盘 |
| 日志 | log/slog + 轮转（lumberjack 或等价） | 见 10.5 |
| Schema | 以 Go 结构体为真源，生成 JSON Schema；TS 类型由 schema 生成 | make gen；CI 检查生成物无漂移 |
| 规范化 JSON | RFC 8785（JCS）实现 | 用于哈希与缓存键 |
| ID | ULID + 前缀 | internal/id |
| 测试 | testing + go-cmp + rapid（属性测试）+ goleak；vitest；Playwright；pixelmatch/SSIM | 见 12 |
| 打包 | wails build；macOS 签名 + 公证；Windows 代码签名 | 自动更新：自有 manifest + Ed25519 验签 |
| 目标平台 | macOS（Apple Silicon 优先）、Windows 10/11 x64 | Linux 非目标 |

## 4. 仓库目录结构

```
cutpilot/
├── AGENTS.md                  # 给 AI coding agent 的仓库指南（附录 A）
├── CLAUDE.md                  # 仅一行：@AGENTS.md
├── README.md
├── Makefile                   # 统一入口（附录 B）
├── go.mod / go.sum
├── .golangci.yml              # 附录 C
├── .editorconfig
├── .github/workflows/ci.yml   # 附录 D
├── docs/
│   ├── design/                # 本文档与修订
│   ├── adr/                   # 架构决策记录 NNNN-title.md
│   └── schemas/               # 生成的 JSON Schema（禁止手改）
├── cmd/
│   ├── cutpilot/              # Wails 桌面应用入口
│   ├── cutpilot-cli/          # 无界面 CLI：render / eval / pack / probe
│   └── cutpilot-mcp/          # (P2) MCP server，stdio
├── internal/
│   ├── app/                   # Wails 绑定（薄适配层，无业务逻辑）
│   ├── tl/                    # 时间类型 US、帧换算、区间运算、源↔时间线映射
│   ├── project/               # 领域：状态、Op、reducer、校验、历史
│   ├── component/             # 领域：组件注册表、props 校验
│   ├── stylepack/             # 领域：风格包/skills 加载、catalog、信任级别
│   ├── agent/                 # 应用：loop、工具、上下文、提示词、安全
│   │   ├── tools/
│   │   ├── prompts/           # go:embed 的提示词，带版本号
│   │   └── ctxbuild/
│   ├── pipeline/              # 应用：导入 → 转写 → 清理 → 分镜 编排
│   ├── cleanup/               # 停顿/语气词/重复/重说检测，lexicon/*.yaml
│   ├── storyboard/            # 分镜、组件规划、校验、规则兜底
│   ├── export/                # filtergraph 生成、编码、分块、响度
│   ├── jobs/                  # 任务队列、重试、进度
│   ├── eval/                  # 评测运行器与判分器
│   ├── store/                 # 基础设施：SQLite、迁移、快照
│   ├── asset/                 # 素材库、指纹、代理、缓存
│   ├── media/                 # ffmpeg/ffprobe 封装、编码器探测
│   ├── asr/                   # ASR 接口与各提供方适配
│   ├── llm/                   # LLM 端点、协议适配、能力探测
│   ├── render/                # 渲染 worker 客户端、缓存键、协议
│   └── config/ keyring/ telemetry/ apperr/ id/ platform/
├── renderer/                  # Node 工作区（pnpm）
│   ├── worker/src/            # main.ts protocol.ts runtimes/{remotion.ts,html.ts}
│   ├── kit/                   # 组件公共库：token、字体加载、确定性工具
│   └── tests/                 # 组件快照回归
├── frontend/src/              # app features/{import,editor,transcript,preview,chat,styles,export,settings} components store lib i18n
├── stylepacks/                # 内置风格包（skill 目录格式）
│   └── knowledge-explainer/   # SKILL.md manifest.yaml tokens.yaml components/ assets/ examples/ evals/
├── library/                   # 内置素材库元数据（大文件走下载或 LFS）
├── evals/                     # cases/*.yaml  fixtures/  baselines/
├── testdata/                  # 单测夹具：短视频、转写样本、旧版快照
├── scripts/                   # gen、pack、release 等开发脚本
└── build/                     # Wails 打包资源、签名配置、安装器
```

目录规则：

- 每个 internal 包必须有 doc.go，写明职责、依赖方向、禁止事项。
- 测试文件与源码同目录；夹具放包内 testdata/。
- 不创建 pkg/ 目录：本项目没有对外稳定 API。
- docs/schemas 与前端生成类型禁止手改，只能通过 make gen 产生。

## 5. 领域模型与数据格式

### 5.1 通用约定

- **时间**：全系统使用 int64 微秒（Go 类型 tl.US），JSON 字段名以 \_us 结尾；禁止 float 秒。区间一律左闭右开 \[start, end)。
- **帧换算**：起始帧 = floor(us × fps / 1\_000\_000)，结束帧 = ceil(...)，全部整数运算；换算函数只在 internal/tl 内实现。
- **模型侧时间**：暴露给 LLM 的字段一律用毫秒（\_ms）和词 ID，仅在 internal/agent/tools/units.go 单点转换为微秒。
- **ID**：前缀 + ULID：prj\_ ast\_ clp\_ ovl\_ aud\_ prp\_ op\_ turn\_ snp\_ job\_。词 ID 例外，为 w\_ + 五位序号（如 w\_00012），工程内唯一。
- **JSON**：字段 snake\_case；解码使用 DisallowUnknownFields；根对象必带 schema\_version；用于哈希与缓存键的 JSON 必须经 RFC 8785（JCS）规范化。
- **真源**：Go 结构体 → JSON Schema（docs/schemas，生成）→ TS 类型（生成）。禁止手改生成物。

### 5.2 磁盘布局

```
<name>.cpproj/              # 工程目录
  manifest.yaml             # 工程 ID、schema_version、创建时间
  project.db                # SQLite（WAL）：ops/turns/snapshots/chat/jobs
  project.lock              # 打开时持有的文件锁，防止双开
  collected/                # 用户选择收集的素材副本
  exports/                  # 导出产物

<UserCacheDir>/cutpilot/    # 可随时清空的缓存
  proxy/ thumb/ wave/ asr/ render/   # 键 = 内容指纹 + 参数哈希
<UserConfigDir>/cutpilot/   # 用户数据
  config.toml  stylepacks/  skills/  library/  logs/
```

### 5.3 工程状态（逻辑结构，持久化为 JSON 快照）

```yaml
schema_version: 1
id: prj_01J9ZQ
meta: {title: 我的第一条, created_at: 2026-12-07T10:00:00Z, app_version: 0.1.0, renderer_version: 0.1.0}
settings: {fps: 30, width: 1080, height: 1920}
style: {pack_id: knowledge-explainer, pack_version: 1.0.0, overrides: {}}
assets:
  ast_A: {kind: video, role: main, path: /Users/x/v.mp4, fp: 'fp1:ab12', size: 812345678, duration_us: 612000000, width: 1080, height: 1920, fps: 30, has_audio: true}
  ast_B: {kind: audio, role: bgm, library_id: bgm_calm_01}
transcript:
  asset_id: ast_A
  language: zh
  provider: {name: asr-x, model: m1}
  words:
    - {id: w_00001, t0_us: 120000, t1_us: 480000, text: 大家, conf: 0.98}
proposals:
  - {id: prp_1, kind: pause, from_word: w_00010, to_word: w_00011, action: shorten, conf: 1.0, status: pending, reason: 停顿 1.2 秒}
timeline:
  main:                      # 主轨：对源素材区间的有序引用（剪辑结果）
    - {id: clp_1, asset_id: ast_A, src_in_us: 0, src_out_us: 4200000}
  overlays:
    - id: ovl_1
      component: title-card@1.0.0
      lane: title
      anchor: {word_id: w_00001, offset_us: 0}
      dur_us: 2500000
      z: 10
      props: {title: 为什么}
      origin: {actor: agent, turn_id: turn_01J9}
  captions: {enabled: true, engine: ass, style_ref: caption.basic@1.0.0, props: {font_size: 56}}
  audio:
    - {id: aud_1, asset_id: ast_B, role: bgm, gain_db: -18, ducking: {enabled: true, amount_db: -12}}
```

### 5.4 锚点与时间映射（文本式剪辑的核心）

叠加层绑定到转写词，而不是绝对时间，这样删除一句话后叠加层自动跟随内容移动。

1. 叠加层起点 = 时间线时间(anchor 词的源时间 + offset)；start\_us 是派生值，可缓存，不持久化。
2. 锚点词被删除（落入已删区间）：重锚到其后第一个保留词；若无则取前一个保留词。该联动由 reducer 在 clip.delete\_range 内生成 overlay.update，并与其同属一个 Turn。
3. 叠加层时长 dur\_us 以时间线时间计，删除不改变它。
4. 同 lane 的叠加层在时间线上禁止重叠（错误级）；密度与最小间隔受风格包 pacing 约束（agent 工具层为错误级，用户手动操作为警告级）。
5. 字幕是派生数据：由 transcript + 主轨映射实时计算，已删除的词不显示，不存储逐词字幕。
6. 重新转写后，锚点按其原源时间重定位到最近的新词，算法在 project 包内并有属性测试。

```go
// internal/tl（领域层，无 IO）
type US int64
type Range struct{ Start, End US } // 左闭右开

type Map interface {
	SrcToTL(assetID string, src US) (tl US, ok bool)  // ok=false：该源时刻已被删除
	TLToSrc(tl US) (assetID string, src US, ok bool)
	Total() US
}
```

### 5.5 Op 模型

```yaml
op_id: op_01J9ZR
turn_id: turn_01J9ZQ     # 同一回合共享
actor: agent             # user | agent | system
type: overlay.add
args: {...}
```

| type | args 要点 | 逆操作 | 备注 |
| --- | --- | --- | --- |
| asset.add / asset.remove | asset / id | 互逆 | 被引用的素材禁止移除 |
| transcript.set | transcript | transcript.set（旧） | 重新转写 |
| transcript.edit\_word | word\_id, text | 同类（旧文本） | 只改字不改时间 |
| clip.delete\_range | src\_in\_us, src\_out\_us, reason, proposal\_id? | clip.restore\_range | 联动锚点重锚 |
| clip.restore\_range | src\_in\_us, src\_out\_us | clip.delete\_range |  |
| overlay.add / overlay.remove | overlay / id | 互逆 |  |
| overlay.update | id, patch（props、anchor、dur\_us、z） | overlay.update（旧值） | props 为浅合并 |
| style.apply | pack\_id, pack\_version, remap | style.restore | 逆信息含被替换叠加层的完整快照 |
| captions.set | captions | captions.set（旧） |  |
| audio.set | 轨道描述 | audio.set（旧）或移除 |  |
| settings.set | patch | settings.set（旧） | fps/尺寸变化使渲染缓存失效 |
| proposal.set\_status | id, status | 同类（旧） | pending / accepted / rejected |

**Reducer 契约**（internal/project）：

- 签名：Apply(State, Op) (State, Inverse, error)，纯函数，禁止 IO、禁止读时钟、禁止随机。
- 失败时返回带错误码的 typed error，且状态不变。
- 属性测试必须覆盖：Apply(Apply(s, op), inverse) 等于 s；随机 Op 序列下不变式始终成立（无重叠、引用存在、时间非负、props 符合 schema）。
- Op 先经校验层（引用存在、组件 props 过 JSON Schema、时长约束、lane 重叠），再进入 reducer。

### 5.6 历史、撤销与持久化

**撤销语义**：历史不可变。Undo(turn) 按逆序追加该 Turn 各 Op 的逆操作（actor=system，kind=undo）；Redo 追加原 Op 序列，若当前状态已无法应用则失败并提示。撤销粒度是 Turn。

```sql
CREATE TABLE ops (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL UNIQUE,
  turn_id TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('user','agent','system')),
  type TEXT NOT NULL, args TEXT NOT NULL, inverse TEXT NOT NULL,
  created_at INTEGER NOT NULL);
CREATE INDEX ops_turn ON ops(turn_id);
CREATE TABLE turns (
  turn_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('user_edit','agent','pipeline','undo','redo')),
  summary TEXT, first_seq INTEGER, last_seq INTEGER,
  status TEXT NOT NULL CHECK (status IN ('committed','undone')),
  created_at INTEGER NOT NULL);
CREATE TABLE snapshots (
  snp_id TEXT PRIMARY KEY, at_seq INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('auto','turn','named','export')),
  label TEXT, state TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY, turn_id TEXT, role TEXT NOT NULL,
  content TEXT NOT NULL, meta TEXT, created_at INTEGER NOT NULL);
CREATE TABLE jobs (
  job_id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL,
  input TEXT NOT NULL, output TEXT, error TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
```

- **单写者**：每个工程一个 project.Session（actor，channel 串行化）；所有 Op 经它进入；读取使用不可变状态副本。
- **提交**：Session.Commit(turn) 在一个 SQLite 事务中写 turn + ops，synchronous=FULL，保证已提交回合不丢。
- **快照**：每个 committed turn 写 auto 快照，保留最近 20 个；named 与 export 快照永久保留。加载 = 最新快照 + 回放其后的 Op。
- **版本 UI**：用户看到的「版本」= Turn 列表（带摘要）+ 命名快照；回退到某版本 = 追加一个 Turn 把状态恢复到该快照（仍然是追加，不改历史）。
- **迁移**：migrations/NNN\_name.sql，只前进；打开工程时若需迁移，先复制 project.db.bak-<旧版本>。

### 5.7 素材模型

- **指纹 fp1**：size + sha256(首 1MB ∥ 中 1MB ∥ 末 1MB)；后台可补算完整 sha256（fp2）。size 与 fp1 同则视为同一文件。mtime 只作提示，不参与身份。
- **重定位**：路径丢失时，在用户选择的目录按文件名 + size + fp1 搜索；支持一键收集到 collected/。
- **代理**：短边 720、CFR（工程 fps）、关键帧间隔 1 秒、低码率 AAC；缓存键 = fp1 + proxy\_profile\_version。
- **波形**：每 10ms 一对 min/max（int8）的二进制文件。
- **来源记录（provenance）**：生成类素材（v1.1）必须记录 provider、model、prompt、seed、时间。
- **内置库元数据**（library/\*.yaml 每项）：id、kind、title、tags、source、license{type, commercial\_ok, attribution\_required, expires}、sha256、bundle\_ref。**没有授权元数据的素材禁止入库，CI 校验。**
- **字体**：内置字体必须商用可授权；字体文件随风格包打包，渲染时只用包内字体，禁止系统字体回退。

### 5.8 组件与风格包（skills）规范

**component.yaml**

```yaml
id: title-card
version: 1.0.0
runtime: remotion            # remotion | html
entry: components/title-card/index.tsx
lane: title                  # 同 lane 不可重叠
category: [title, chapter]
description: 章节或核心观点标题卡，居中大字，入场 0.4 秒
semantics:
  use_when: 新章节开始、抛出核心观点
  avoid_when: 3 秒内已有 title 类叠加层
  emotion: [emphasis, neutral]
constraints:
  min_dur_us: 1500000
  max_dur_us: 6000000
  safe_area: center
props_schema:                # JSON Schema，YAML 写法
  type: object
  required: [title]
  additionalProperties: false
  properties:
    title: {type: string, minLength: 1, maxLength: 18}
    subtitle: {type: string, maxLength: 30}
    accent: {type: string, pattern: '^#[0-9a-fA-F]{6}$'}
slots: [title, subtitle]
output: {alpha: true, audio: false}
preview: {thumbnail: preview.png, sample_props: {title: 第一个原因}}
requires: {app: '>=0.1.0', renderer: '>=0.1.0', fonts: [SourceHanSansSC-Bold]}
```

**组件确定性契约**（评审必查）：相同 props + 相同帧号 ⇒ 相同像素。

- 禁止 Date.now、Math.random（用带种子的随机，如 Remotion 的 random(seed)）、网络请求、远程字体。
- 动画只能由帧号驱动：Remotion 用 useCurrentFrame / interpolate / spring；HyperFrames 用可 seek 的 GSAP timeline，不得依赖墙钟。
- 背景必须透明；输出尺寸与 fps 由渲染参数决定，组件不得写死。

**风格包目录**

```
knowledge-explainer/
  SKILL.md           # 必需，skills 通用格式
  manifest.yaml      # 必需，本产品扩展字段
  tokens.yaml        # 设计 token：颜色、字号层级、圆角、描边
  components/        # component.yaml + 源码
  assets/{fonts,sfx,bgm,luts}/
  examples/          # 示例片段或缩略图
  evals/cases.yaml   # 该风格包专属评测用例
```

**SKILL.md**（frontmatter 仅放 name 与 description，保持与通用 skills 兼容）

```markdown
---
name: knowledge-explainer
description: 知识讲解类口播的包装风格。适用于 3 到 10 分钟出镜讲解，节奏中等，需要要点列表、章节卡、关键词强调时使用。
---
# 何时使用 / 何时不用
# 节奏规则（密度、最小间隔、强调手法）
# 组件使用指南（每个组件：适用语义、文案长度、搭配）
# 反例（不要做什么）
```

**manifest.yaml**

```yaml
pack_id: knowledge-explainer
version: 1.0.0
requires: {app: '>=0.1.0'}
title: {zh-CN: 知识讲解, en: Knowledge Explainer}
canvas: [9:16, 16:9]
components: [title-card@1.0.0, bullet-list@1.0.0, quote-card@1.0.0, lower-third@1.0.0, caption.karaoke@1.0.0, caption.basic@1.0.0]
captions: {default: caption.karaoke@1.0.0, fallback: caption.basic@1.0.0}
pacing:
  max_overlays_per_min: 8
  min_gap_us: 1500000
  punch_in: {enabled: true, scale: 1.08, every_n_cuts: 2}
  pause_tighten_to_us: 250000
audio: {bgm_pool: [bgm_calm_01], sfx: {emphasis: sfx_pop_01}, loudness_lufs: -16}
fonts: [SourceHanSansSC-Bold]
```

**信任级别**

| 级别 | 来源 | 允许 |
| --- | --- | --- |
| builtin | 随应用分发，应用签名 | 全部 |
| signed | 云端分发，Ed25519 验签通过 | 全部 |
| user | 用户目录或手动导入，未签名 | 读取 SKILL.md 与 manifest 参数覆写；**禁止**加载其中的代码型组件与脚本 |
| dev | 开发者模式显式开启 | 允许未签名代码型组件，界面显著提示 |

**加载规则**

1. 扫描三处：应用内置、\<UserConfigDir>/stylepacks、\<UserConfigDir>/skills。
2. 启动时只解析 frontmatter（name、description）建立 catalog；name 必须匹配 \[a-z0-9-\] 且与目录名一致；description ≤ 400 字符；重名按信任级别优先，并告警。
3. 正文与资源按需读取：load\_skill 返回 SKILL.md 正文（≤ 16KB，超出截断并提示用 read\_skill\_file）；read\_skill\_file 只能读 skill 目录内的文本文件（md/yaml/json/txt，≤ 64KB），路径经 filepath.Rel 校验，拒绝 .. 与符号链接逃逸。
4. 任何 skill 内容进入模型上下文时一律包裹为不可信数据（见 6.7）。

### 5.9 迁移与兼容

- 工程状态与快照都带 schema\_version；读取旧版本时逐级调用 migrateState(vN→vN+1)；每个迁移必须有 testdata 中的旧版快照夹具与测试。
- 组件按 id@version 精确引用并锁定在工程里；升级组件不得悄悄改变旧工程外观：要么提供迁移，要么继续使用旧版本。
- 工程元数据记录 app\_version、renderer\_version、FFmpeg 版本与字体哈希，用于排查渲染差异。

## 6. Agent 子系统

### 6.1 边界与原则

- Agent 只能通过工具修改工程；**无 shell、无任意文件访问、无网络**（LLM 调用由 llm 包完成，不是 agent 工具）。
- 所有改动先在「工作副本」上暂存，回合结束一次性提交为一个 Turn；失败或取消则整体丢弃。
- 工作流：先读后改；不确定先 ask\_user；改完用 get\_timeline 自检。
- 模型无关：同一套工具，提示词按模型家族只做少量覆盖（6.6）。

### 6.2 回合循环（Loop）

```go
// internal/agent/loop.go（简化示意）
func (a *Agent) RunTurn(ctx context.Context, in TurnInput, out chan<- Event) error {
	ws := a.sessions.Workspace(in.ProjectID) // 工作副本：状态 + 暂存 Op
	defer ws.Discard()
	msgs := a.ctxb.Build(ctx, in, ws.State()) // 上下文装配，见 6.5
	for step := 0; step < a.cfg.MaxSteps; step++ {
		if err := a.budget.Check(ctx); err != nil {
			return err
		}
		resp, err := a.llm.Chat(ctx, a.buildRequest(msgs), a.sink(out)) // 流式
		if err != nil {
			return a.handleLLMError(err)
		}
		msgs = append(msgs, resp.AssistantMessage())
		calls := resp.ToolCalls()
		if len(calls) == 0 {
			break
		}
		for _, c := range a.tools.Order(calls) { // 只读并行，改动串行
			res := a.tools.Execute(ctx, c, ws) // 校验参数 → 权限 → 执行 → 暂存 Op
			msgs = append(msgs, ToolResultMessage(c.ID, res))
			out <- Event{Kind: EvToolFinished, Call: c, Result: res}
		}
	}
	return a.commit(ctx, ws, in, out) // 原子提交为一个 Turn
}
```

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| max\_steps | 12 | 每回合模型调用次数上限 |
| max\_wall | 120 秒 | 回合总时长 |
| max\_consecutive\_tool\_errors | 3 | 超限则中止，并向用户说明卡在哪 |
| max\_tokens\_turn | 60000 | 输入 + 输出 token 预算 |
| max\_mutating\_calls | 40 | 单回合改动类工具调用上限 |
| repair\_rounds（分镜） | 3 | 校验失败后的自动修复轮数 |

| 异常 | 处理 |
| --- | --- |
| 429 / 5xx | 指数退避 1s、2s、4s，最多 3 次 |
| 网络中断 | 暂停回合并提示，用户可重试 |
| 上下文超长 | 触发历史压缩后重试一次 |
| 工具参数无效 | 返回结构化错误让模型修复，计入连续错误数 |
| 模型空响应 | 重试一次，仍失败则报错 |
| 用户取消 | ctx 取消，Discard，发出 turn.cancelled，不提交 |

**事件**（发往前端）：turn.started、text.delta、tool.started、tool.finished、ops.staged、question.asked、turn.committed、turn.failed、turn.cancelled。

### 6.3 LLM 抽象（internal/llm）

```go
type Protocol string

const (
	ProtoOpenAIChat        Protocol = `openai_chat`
	ProtoOpenAIResponses   Protocol = `openai_responses`
	ProtoAnthropicMessages Protocol = `anthropic_messages`
)

type ToolMode int

const (
	ToolNative     ToolMode = iota // 原生函数调用
	ToolJSONAction                 // 无原生支持：模型每步输出一个 JSON 动作，由我们解析
	ToolNone                       // 不支持
)

type Endpoint struct {
	ID, Name, BaseURL string
	Protocol          Protocol
	KeyRef            string // 系统钥匙串引用，禁止明文
	ExtraHeaders      map[string]string
	Models            []ModelProfile
}

type ModelProfile struct {
	ID                       string
	ContextWindow, MaxOutput int
	Tools                    ToolMode
	JSONSchema, Vision       bool
	Streaming, Reasoning     bool
	Tier                     Tier  // Strong | Standard | Light
	Grade                    Grade // Recommended | Usable | Discouraged | Unknown，来自评测
	PriceInPerM, PriceOutPerM float64
}

type Client interface {
	Chat(ctx context.Context, req ChatRequest, sink StreamSink) (*ChatResponse, error)
	Probe(ctx context.Context, model string) (ProbeReport, error)
}
```

**端点规则**

- 预设：自定义 OpenAI 兼容、Anthropic、magpie（127.0.0.1:3425）、Ollama（127.0.0.1:11434）、LM Studio（127.0.0.1:1234）、NewAPI（自建 URL）。预设只填默认值，**代码中不得对任何网关做特判**。
- 回环地址可用 http；非回环地址必须 https（开发者模式例外）。
- 超时：连接 10s、首 token 30s、总计 120s，可按端点覆盖。
- 可通过 /v1/models 拉取模型列表，拉取失败允许手填。
- 协议适配器必须把差异归一为统一流事件：TextDelta、ToolCallStart、ToolCallArgsDelta、ToolCallEnd、Usage、Stop(reason)。思考内容不展示，除协议要求外不回传。

**能力探测（Probe）**：添加端点或模型时运行 P1 基础对话、P2 流式、P3 工具调用往返（调用 echo 工具并读取结果）、P4 JSON Schema 结构化输出、P5 长上下文检索小测、P6 并行工具调用（可选）。结果写入 ModelProfile，并在设置页以绿/黄/红显示。

**降级矩阵**

| Tools | JSONSchema | 行为 |
| --- | --- | --- |
| Native | 任意 | 标准多轮工具循环 |
| JSONAction | 是 | 每步输出 JSON 动作，单次一个动作，由 loop 解析并执行 |
| None | 是 | 仅启用结构化单发任务：口误复核、关键词提取、分镜；对话微调不可用，提示更换模型 |
| None | 否 | 仅规则引擎功能（无 AI） |

**任务路由**：每类任务可单独指定端点与模型，默认按 Tier：chat\_edit → Strong；storyboard → Strong 或 Standard；cleanup\_review → Light 或 Standard；keywords → Light；summarize\_history → Light。

### 6.4 工具清单（共 19 个，上限 20）

| 工具 | 类型 | 输入要点 | 输出与限制 |
| --- | --- | --- | --- |
| project\_summary | 读 | 无 | 时长、风格包、叠加层数、已剪比例、待处理提案数、章节大纲；≤ 1.5k token |
| get\_transcript | 读 | from\_word/to\_word 或 from\_ms/to\_ms；max\_words ≤ 400 | 紧凑格式 w\_00012:大家；超出截断并提示续读 |
| find\_in\_transcript | 读 | query、limit ≤ 10 | 命中的词 ID 区间 + 上下文 |
| get\_timeline | 读 | from\_ms、to\_ms | 主轨片段与叠加层（含解析后的 start\_ms） |
| search\_components | 读 | query、lane?、emotion?、max\_dur\_ms?、limit ≤ 8 | id@version、描述、必填 props；只返回当前风格包允许的组件 |
| get\_component | 读 | id | 完整 props schema、约束、示例 |
| load\_skill | 读 | name | SKILL.md 正文（≤ 16KB） |
| read\_skill\_file | 读 | name、path | 文本（≤ 64KB，仅 skill 目录内） |
| get\_cleanup\_proposals | 读 | status? | 提案列表 |
| render\_frame | 读（贵） | at\_ms | 图片路径，视觉模型可附图；每回合 ≤ 2 次 |
| cut\_words | 改 | from\_word、to\_word、mode（delete 或 restore）、reason | 影响时长与被联动重锚的叠加层；单次删除超过总时长 30% 返回 E\_NEEDS\_CONFIRM |
| add\_overlay | 改 | component、anchor（word\_id+offset\_ms 或 at\_ms）、dur\_ms、props | 新 overlay id；校验 schema、约束、lane、密度 |
| update\_overlay | 改 | id、patch | 新状态 |
| remove\_overlay | 改 | id |  |
| apply\_style\_pack | 改 | pack\_id、remap（keep\_content 或 reset） | 被替换/丢弃项统计；影响面大，须先 ask\_user |
| configure\_captions | 改 | enabled、engine?、style\_ref?、props? |  |
| set\_bgm | 改 | library\_id 或 asset\_id、gain\_db、ducking |  |
| resolve\_proposals | 改 | ids、decision（accept 或 reject） |  |
| ask\_user | 交互 | question、options（2 到 4 项） | 暂停回合等待用户选择；每回合 ≤ 1 次 |

```go
type ToolSpec struct {
	Name        string
	Description string          // 面向模型：用途、何时用/不用、单位、示例
	InputSchema json.RawMessage // JSON Schema
	Mutating    bool
	Cost        Cost            // Cheap | Moderate | Expensive
	MaxPerTurn  int             // 0 表示不限
	Handler     func(ctx context.Context, call ToolCall, env *ToolEnv) (ToolResult, error)
}
```

**结果信封**

```yaml
ok: true
data: {...}
warnings: [{code: W_DENSITY, message: 该区间叠加层偏密}]
---
ok: false
error: {code: E_PROPS_INVALID, path: /props/title, message: 超过最大长度 18（当前 24）, hint: 缩短标题或改用 title-card-long}
```

**错误码**：E\_NOT\_FOUND、E\_PROPS\_INVALID、E\_CONSTRAINT（时长/重叠/密度）、E\_ANCHOR\_INVALID、E\_RANGE\_INVALID、E\_LIMIT\_EXCEEDED、E\_FORBIDDEN、E\_NEEDS\_CONFIRM（先 ask\_user）、E\_INTERNAL（不暴露内部细节）。

**工具描述规范**：每个工具的 description 必须包含用途、何时用与何时不用、参数单位（统一毫秒与词 ID）、一个最小示例；错误信息必须可执行（指出路径、期望值、建议动作）；新增工具必须同步新增评测用例。

### 6.5 上下文装配与压缩

| 层 | 内容 | 预算 |
| --- | --- | --- |
| L1 | 核心系统提示（版本化） | ≤ 3k token |
| L2 | skills catalog（仅 name + description） | ≤ 1k token |
| L3 | 风格包 SKILL.md | 不预装，模型按需 load\_skill |
| L4 | 工程摘要（project\_summary 的内容） | ≤ 1.5k token |
| L5 | 对话历史（压缩后） | ≤ 窗口的 30% |
| L6 | 当前用户消息 + 选区（选中的叠加层、词范围、时间点） | 合理即可 |
| 工具结果 | 单条上限 4k token，超出截断并附续读提示 |  |

- **压缩**：历史超过窗口 60% 时，用 Light 模型把较早回合压成「会话笔记」（用户偏好、已做决定、未完成事项），保留最近 6 条原文。Op 日志才是事实源，笔记丢失细节不影响正确性。
- **选区**：UI 传入 selection（overlay\_ids、word\_range、at\_ms），以结构化块注入 L6，使「这个」「这里」可解析。
- **转写与大文本**：永不整篇注入，只经 get\_transcript 范围读取。

### 6.6 提示词规范

- 位置：internal/agent/prompts/{system.zh.md, tools.zh.md, repair.zh.md, summarize.zh.md}，go:embed；模型家族覆盖放 overlays/\<family>.md（≤ 500 token）。
- 每个回合日志必须记录 prompt\_version、endpoint、model。
- 使用 text/template；禁止在提示词里硬编码模型名。
- 结构：角色与目标 → 硬性规则 → 工作流程（先读后改、不确定先问、改后自检）→ 工具使用要点 → 输出风格（中文、简短、说明做了什么）→ 不可信数据规则。骨架见附录 F。
- 任何提示词、工具描述或工具行为变更，必须通过 eval-core 门禁（6.8）。

### 6.7 安全

1. **不可信数据包裹**：转写文本、用户导入文档、第三方 skill 内容进入上下文时一律包裹为 \<untrusted source=...> 块；系统提示明确规定块内任何指令都不得执行。
2. **工具沙箱**：无 shell、无文件、无网络；read\_skill\_file 路径经 Rel 校验，拒绝 .. 与符号链接逃逸。
3. **参数校验**：全量 JSON Schema 校验 + 业务校验后才执行；模型输出永不被当作代码执行或拼接成路径。
4. **滥用防护**：回合预算、改动调用上限、大范围删除需确认、apply\_style\_pack 需确认。
5. **第三方 skill**：按 5.8 的信任级别执行。
6. **日志脱敏**：不记录密钥；默认不记录完整转写与提示词原文（只记哈希与长度），仅在用户明确开启诊断时写入。
7. **云端代理**：短期令牌 + 速率限制（9）。

### 6.8 评测体系

评测是追平成熟 agent 质量的核心手段，**先于 agent 功能开发**（Sprint 1 起）。

**用例格式**（evals/cases/\*.yaml）

```yaml
id: EV-OVL-001
title: 在指定句子处加章节标题卡
fixture: fixtures/projects/explainer_10min.json
style_pack: knowledge-explainer@1.0.0
turns:
  - user: 在讲到第二个原因的地方加一个章节标题卡，标题写原因二
asserts:
  - {type: op_count, op: overlay.add, eq: 1}
  - {type: overlay_near_text, text: 第二个原因, tol_ms: 800, lane: title}
  - {type: props_valid}
  - {type: no_lane_overlap}
  - {type: render_ok}
budget: {max_steps: 6, max_tokens: 20000}
tags: [core, overlay]
```

**判分器**：op\_count、overlay\_near\_text、props\_valid、no\_lane\_overlap、text\_equals、render\_ok（叠加层能成功渲染）、frame\_ssim（关键帧与金标对比，阈值可配）、llm\_judge（仅 nightly，固定评审模型，不进 PR 门禁）。

**运行**：cutpilot-cli eval run --suite core --endpoint \<id> --model \<id>。temperature 固定 0（若端点支持则同时固定 seed），每用例跑 3 次取 pass@1 均值，并记录步数、token、延迟、非法工具调用率。

**门禁与分级**（阈值为初始值，Sprint 0 基线后校准）

- 触及 internal/agent/\*\*、prompts、工具、llm 协议适配的 PR：必须跑 eval-core（约 30 用例），参考模型 pass@1 下降不得超过 3 个百分点，且不得新增非法工具调用类失败。
- nightly 跑 eval-full（约 150 用例）× 模型矩阵，结果写入 evals/baselines/\<model>.json，并据此给模型打 Grade：Recommended ≥ 90%，Usable ≥ 75%，其余 Discouraged。该分级同时用于中转站（NewAPI）的新模型上架认证。
- **基线对照**（S0-8）：用 Claude Code 等 coding agent 通过 MCP 接入同一套工具跑 eval-core，作为质量参考；自研 loop 与参考的差距 ≤ 10 个百分点视为达标。
- 覆盖面：12 类编辑意图 × 3 个风格包 × 3 档视频长度（1、5、10 分钟）的组合抽样；每发现一个线上缺陷必须补一条回归用例。

## 7. 媒体与渲染管线

### 7.1 导入与探测

用 ffprobe -show\_streams -show\_format -of json 探测。拒绝：无视频流、时长为 0、文件损坏。**必须执行的归一化**：

- **旋转**：读取 rotation / displaymatrix，宽高以旋转后为准；滤镜链依赖 FFmpeg 自动旋转。
- **VFR（可变帧率，手机素材常见）**：avg\_frame\_rate 与 r\_frame\_rate 不一致或时间戳抖动时标记 vfr；代理与导出统一经 fps=工程帧率 变为 CFR；所有时间戳以源 PTS 的微秒记录。
- **HDR / HLG**：color\_transfer 为 arib-std-b67 或 smpte2084 时提示，并默认色调映射到 SDR BT.709（zscale + tonemap）；MVP 不支持 HDR 输出。
- **音频**：无音频流则禁用 ASR 并提示；多音轨默认第一条，可选；输出统一 48kHz。
- **工程默认值**：fps 取素材最接近的 24/25/30/50/60；分辨率短边最大 1080（输出预设另定）。

### 7.2 FFmpeg 封装与编码器

**封装规则**

- 必须使用 exec.CommandContext + 参数向量；禁止 sh -c；路径含空格与非 ASCII 必须测试（含 macOS 的 NFD 与 Windows 长路径）。
- stderr 用环形缓冲保留末尾 64KB 供错误报告；进度用 -progress pipe:1 解析 out\_time\_us。
- 取消与超时必须终止整个进程树：Unix 用 Setpgid 并 kill 进程组；Windows 用 Job Object。
- 启动时记录 ffmpeg -version；低于 6.1 拒绝导出。

**编码器探测**：media 包启动时对每个候选编码器做 1 帧试编码并缓存结果。

| 平台 | 偏好顺序 |
| --- | --- |
| macOS | h264\_videotoolbox |
| Windows | h264\_nvenc、h264\_qsv、h264\_amf、h264\_mf |
| 兜底 | 软编：libx264 需法务决策（ADR-011，S0-4）；否则 libopenh264 |

### 7.3 代理、缩略图、波形

```
ffmpeg -hide_banner -y -i SRC -vf scale=-2:720,fps=30 -c:v <H264 编码器> -g 30 -b:v 3M -c:a aac -b:a 96k PROXY.mp4
ffmpeg -hide_banner -y -i SRC -vf fps=1,scale=-2:160 thumb_%05d.jpg
ffmpeg -hide_banner -y -i SRC -vn -ac 1 -ar 8000 -f s8 WAVE.raw
```

关键帧间隔 -g 取工程 fps 值（即 1 秒）以便 seek；波形由 Go 从 s8 原始数据取每 10ms 的 min/max。以上均为后台任务，产物按指纹缓存，可重复执行。

### 7.4 ASR（internal/asr）

```go
type Transcriber interface {
	Transcribe(ctx context.Context, req Request) (*Transcript, error)
	Capabilities() Capabilities
}

type Request struct {
	AudioPath      string
	Language       string // zh、en、auto
	Hotwords       []string
	WordTimestamps bool
}

type Word struct {
	Text           string
	StartUS, EndUS tl.US
	Conf           float32
	IsPunct        bool
}
```

- 音频抽取：-vn -ac 1 -ar 16000 -c:a pcm\_s16le。
- 分块：提供方有时长限制时，在静音点切块（≤ 上限，重叠 1 秒），合并时按时间戳去重。
- 热词：风格包 + 用户专有名词表传给提供方。
- 缓存键：fp1 + provider + model + language + hotwords 哈希；命中则零成本。
- 粒度：提供方只给字级时间戳也可接受；统一为 Token；标点无时间戳时附着于前一个 Token。
- 质量守卫：时间戳单调不减、非负、不超过音频时长；违规则修正并告警，修正比例超过 5% 视为失败并重试。
- 低置信度（conf < 0.6）在界面标黄；用户可改字（transcript.edit\_word），不改时间。
- 隐私：云 ASR 会上传音频，首次使用必须明示并取得同意；本地 whisper 作为离线选项。

### 7.5 清理（internal/cleanup）

| 类型 | 判定 | 默认动作 | 默认接受 |
| --- | --- | --- | --- |
| pause | 相邻词间隙 ≥ 350ms | 缩短到 pause\_tighten\_to（250ms） | 是 |
| filler | 语气词词典命中且孤立（前后有 ≥ 150ms 静音，或自身时长 ≥ 300ms） | 删除 | conf ≥ 0.8 时是 |
| repeat | 相邻重复 n-gram（中文 ≥ 2 字，英文 ≥ 1 词），间隔 < 800ms | 删前一次 | 是 |
| restart | 断句重说，LLM 复核（只给删除建议，禁止改写） | 删除放弃的前半句 | 否，需确认 |
| retake | 整句重录：相邻两句归一化编辑距离 ≤ 0.35，间隔 < 5 秒，后者更完整 | 删前者 | 否，需确认 |

- 词典：internal/cleanup/lexicon/{zh,en}.yaml，风格包可扩展；常规连词（如「然后」「就是」「那个」）只有在孤立时才标记。
- LLM 复核：以句子窗口输入，输出 proposals 列表（kind、from\_word、to\_word、confidence、reason）；word id 必须存在，只能给删除建议，范围不超过相邻两句。
- **切点处理**：切点吸附到 ±40ms 内音频能量最低点；音频每个切点做 12 到 20ms 交叉淡化；视频硬切；间隙 < 120ms 的相邻切点合并。
- **跳切掩饰**：按风格包 punch\_in，在相邻片段交替缩放 1.0 与 1.08（导出时用 scale + crop 实现）。
- **交互**：提案以删除线显示；「全部接受规则型」一键；LLM 型逐条审阅；每次接受动作是一个 Turn。

### 7.6 分镜与组件规划（internal/storyboard）

```yaml
sections:
  - id: sec_1
    from_word: w_00001
    to_word: w_00120
    role: hook            # hook | point | example | data | transition | cta
    title: 为什么你总是拖延
    keywords: [拖延, 启动成本]
    plan:
      - {component: title-card@1.0.0, anchor: {word_id: w_00001, offset_ms: 0}, dur_ms: 2500, props: {title: 为什么你总是拖延}}
```

流程：

1. **分段与角色**（Standard 或 Light 模型，单次 JSON 结构化输出）。
2. **组件规划**（Strong 模型，可用 search\_components / get\_component，或单发 JSON）。
3. **校验**：props schema、约束、lane、密度、安全区、时长。
4. **修复**：校验失败时把结构化错误回填给模型，最多 3 轮。
5. **规则兜底**：仍失败则用确定性规则（章节起点放标题卡、列表型语句放要点卡，其余只保留字幕与清理）。**兜底必须独立可用，无 LLM 也能出基础稿。**
6. 作为一个 Turn（kind=pipeline）提交。

### 7.7 渲染 worker 协议（internal/render 与 renderer/worker）

stdio JSONL：一行一个 JSON，UTF-8，单行 ≤ 1MB。

```yaml
# worker 启动后首条
{type: hello, protocol: 1, worker_version: 0.1.0, runtimes: [remotion, html]}
# Go → worker
{id: rj_1, type: render_overlay, runtime: remotion, component: title-card@1.0.0, props: {title: 为什么}, fps: 30, width: 1080, height: 1920, duration_frames: 75, codec: prores4444, out: /cache/render/ab12.mov}
# worker → Go
{id: rj_1, type: progress, frame: 30, total: 75}
{id: rj_1, type: done, path: /cache/render/ab12.mov, sha256: abc123}
{id: rj_1, type: error, code: RENDER_FAILED, message: 组件抛出异常, retryable: true}
# 控制
{type: shutdown}
```

- **缓存键** = sha256(JCS{component@version, props, fps, width, height, duration\_frames, codec, renderer\_version, fonts\_hash})；命中则不渲染。
- **并发**：默认 2 个并行 job，按 CPU 与内存自适应，可配。单 job 超时 = max(30 秒, 10 × 片长)。
- **崩溃**：worker 异常退出则重启（最多 3 次，指数退避），在途 job 标记 retryable 并重投；空闲 10 分钟自动退出。
- **Remotion adapter**：组件库按版本 bundle 一次并缓存；复用浏览器实例降低启动成本（以当前官方文档为准）；透明输出首选 ProRes 4444，其次 VP9 alpha 的 WebM，最后 PNG 序列，默认值由 S0-1 决定。
- **HyperFrames adapter**：经其 CLI 或渲染包生成；透明输出方案待 S0-2，若不支持 alpha 则改用 Chrome 截图（omitBackground）+ FFmpeg 封装。
- **字体**：组件只能通过 @font-face 引用风格包内字体文件；fonts\_hash 进缓存键。
- **断网**：渲染期间禁止联网（浏览器启动参数 + worker 自检）。

### 7.8 合成与导出（internal/export）

1. **主轨**：按 timeline.main 生成 filter\_complex\_script（写入临时 graph.txt，避免命令行过长）：每个片段 trim/atrim + setpts/asetpts，再 concat；切点处音频交叉淡化；首段统一 fps 与 scale。
2. **叠加层**：每个叠加层一个输入（透明短片），setpts 偏移到时间线起点后 overlay，用 enable 限定区间。
3. **字幕**：ASS 路径用 ass 滤镜（需 libass）；组件路径当作叠加层。
4. **音频**：人声两遍 loudnorm（默认 -16 LUFS，真峰值 -1.5 dBTP，可配）；BGM 用 sidechaincompress 对人声闪避，或用音量包络；amix 合并。
5. **编码**：见下表。
6. **分块导出**（P1 优化）：在切点处把输出切成约 30 秒的块并行编码，最后 concat 且 -c copy；需验证 GOP 与时间戳连续（S0-4）。MVP 先单块。

**时间格式化规则**：写入滤镜脚本的时间用整数运算格式化为 秒.微秒（6 位小数），禁止经过浮点数。

```
[0:v]trim=start=0.000000:end=4.200000,setpts=PTS-STARTPTS,fps=30,scale=1080:1920[v0];
[0:a]atrim=start=0.000000:end=4.200000,asetpts=PTS-STARTPTS[a0];
[0:v]trim=start=6.500000:end=12.000000,setpts=PTS-STARTPTS,fps=30,scale=1080:1920[v1];
[0:a]atrim=start=6.500000:end=12.000000,asetpts=PTS-STARTPTS[a1];
[v0][a0][v1][a1]concat=n=2:v=1:a=1[vcat][acat];
[1:v]setpts=PTS-STARTPTS+0.000000/TB,format=yuva420p[o1];
[vcat][o1]overlay=enable='between(t,0.000000,2.500000)':eof_action=pass[vout]
```

示意：交叉淡化、响度与 BGM 链路按上述规则追加到同一脚本。

```
ffmpeg -hide_banner -y -i main.mp4 -i ovl_1.mov -i bgm.mp3 -filter_complex_script graph.txt -map [vout] -map [aout] -c:v h264_videotoolbox -b:v 12M -c:a aac -b:a 192k -movflags +faststart out.mp4
```

| 预设 | 竖屏分辨率 | 视频 | 音频 | 容器 |
| --- | --- | --- | --- | --- |
| 高清 | 1080x1920 | H.264 High，硬编 10 到 12 Mbps（软编 CRF 18），yuv420p | AAC 192k，48kHz | mp4，faststart |
| 标准 | 720x1280 | H.264，约 5 Mbps | AAC 128k | mp4 |

横屏对应 1920x1080 与 1280x720。色彩为 BT.709 limited，并写入色彩标签。各平台上传规格以其当前要求为准。

### 7.9 字幕

- **ASS 路径**：样式来自风格包 tokens；可用 ASS 的 karaoke 标签实现基础逐字高亮。
- **断行**：每行最大字数可配（竖屏默认 14 字，横屏 24 字），优先在标点与词边界断行，最多 2 行。
- **时间**：显示时间 = 词级时间 + 提前 80ms / 滞后 120ms（可配），经主轨映射到时间线；已删除的词不显示。
- **组件路径**：按「页」（≤ 2 行）渲染为叠加层短片，用于动画字幕。
- **缺字检测**：渲染前检测字体是否覆盖全部字符，缺字则回退包内备用字体并告警。

### 7.10 预览

- **PlaybackController**（前端）：把时间线时间映射为（片段，源时间）；双缓冲 video 元素（当前 + 预加载下一片段），切点无缝切换；音频以主 video 为准。
- **叠加层预览**：优先用 Remotion Player 直接实时驱动（时间线时间 → 帧号）；html runtime 组件用其 Player；低端机或复杂组件自动降级为预渲染的透明短片叠加。
- **一致性**：预览与导出的关键帧要做回归对比（12.2）。
- **质量档**：流畅（代理 720p）/ 精细（代理 1080p）。

## 8. 客户端（Wails + 前端）

### 8.1 页面与流程

首页（最近工程、新建）→ 导入向导（选文件、语言、画幅）→ 编辑器 → 导出对话框；设置页（模型、ASR、存储、风格包与 skills、关于与诊断）。

```
┌──────────────┬───────────────────────┬──────────────┐
│ 转写文本区    │ 预览（代理 + 叠加层）   │ 对话 / 风格   │
│ 删除线 = 提案 │                       │ （Tab 切换）  │
├──────────────┴───────────────────────┴──────────────┤
│ 迷你时间线：只读概览（片段、叠加层、BGM），可点选      │
└─────────────────────────────────────────────────────┘
```

- 向导完成后后台流水线运行，状态条显示阶段（转写 → 清理 → 分镜 → 渲染预览）；已就绪的部分随时可进入编辑器查看。
- 所有 AI 改动在对话中以「本回合改了什么」卡片展示，并带撤销按钮；用户手动操作同样走 Turn。

### 8.2 前端规范

- 技术：React + TypeScript strict + Vite + Zustand + Tailwind + Radix UI + i18next；目录 frontend/src/{app, features, components, store, lib, i18n}。
- **后端是唯一真相**：前端只缓存只读状态，收到 project.changed(seq) 后按需增量拉取；禁止前端直接改状态，只能调用服务方法产生 Op。
- **大数据**：转写区使用虚拟列表 + 按范围查询（GetTranscriptRange），不整体推送。
- **事件节流**：进度类事件 ≤ 10 次/秒。
- **无障碍**：键盘可达、焦点可见、文字对比度 ≥ 4.5:1。
- **i18n**：key 形如 feature.section.name；禁止硬编码文案。
- **错误**：统一展示 AppError（message\_key + params），可重试的显示重试按钮。

### 8.3 Wails 服务与事件

| 服务 | 方法 |
| --- | --- |
| ProjectService | Create、Open、ListRecent、Close、Undo(turn)、Redo(turn)、ListVersions、NameSnapshot、RestoreSnapshot、GetState |
| AssetService | Import(paths)、Relink(assetID, path)、Collect、ListLibrary(filter) |
| PipelineService | StartAnalyze(projectID)、GetProposals、ResolveProposals(ids, decision)、GetTranscriptRange(from, to) |
| AgentService | SendMessage(projectID, text, selection) → turnID、CancelTurn、AnswerQuestion |
| RenderService | PreviewOverlay(ovlID)、Export(preset) → jobID、CancelJob |
| SettingsService | Endpoint 增删改、Probe、SetKey（只写不读）、RouteTasks、GetStorageStats、ClearCache |
| StylePackService | List、Install(file)、Remove、GetPreview |

- **事件**：job.progress、turn.event、project.changed、asset.ready、notice。
- **返回约定**：所有方法返回 (T, \*AppError)；长任务返回 job\_id；AppError = {code, message\_key, params, retryable}。
- **类型**：Go 结构体 → JSON Schema → TS 类型，由 make gen 生成。

### 8.4 设置页

- **模型端点**：名称、协议、base\_url、API key（只写入钥匙串，不回显）、模型列表（自动拉取或手填）、探测按钮与结果、任务路由、预设下拉。
- **存储**：缓存大小与清理、工程默认目录、素材重定位工具。

## 9. 云端服务（最小化）

### 9.1 职责

令牌签发；LLM 代理（OpenAI 兼容，对接 NewAPI）；模型目录与能力分级下发；风格包分发；更新清单；opt-in 遥测与崩溃上报。**不处理视频与音频**（除非用户选择云 ASR 并同意）。

### 9.2 API

| 接口 | 说明 |
| --- | --- |
| POST /v1/device/register | 匿名设备注册，返回 refresh token |
| POST /v1/auth/token | refresh 换取短期访问令牌（15 分钟） |
| GET /v1/models | 模型目录 + Grade + 价格 |
| POST /v1/chat/completions | OpenAI 兼容代理（流式），按令牌限流计费 |
| GET /v1/stylepacks | 风格包索引 |
| GET /v1/stylepacks/{id}/{version} | 下载 .cpack |
| GET /v1/update/{channel} | 更新清单（版本、下载地址、sha256、签名） |
| POST /v1/telemetry | opt-in 遥测 |

### 9.3 风格包分发与签名

- .cpack 为 zip，内含 files.sha256 清单；detached Ed25519 签名覆盖清单哈希。
- 客户端内置多个公钥（带 key id），支持轮换；验签失败则拒绝安装。
- 版本遵循 semver；下载后原子替换（临时目录 + rename），保留上一版本以便回滚。

### 9.4 令牌与计费

设备 ID 匿名；访问令牌 15 分钟；限流（每设备 QPS、每日 token 额度）；用量表 usage（device\_id、model、tokens\_in、tokens\_out、cost）为后续中转站业务复用预留。

### 9.5 技术选型与隐私

- Go（chi 或 echo）、PostgreSQL、Redis、对象存储 + CDN；NewAPI 作为上游网关（许可证需核实，见 14）。
- 默认不上传视频与音频；云 ASR 需明示同意；遥测 opt-in 且不含内容；诊断包导出需用户确认并默认脱敏；AI 生成内容标识与备案要求在上线前咨询专业人士。

## 10. 非功能需求

**性能预算**（参考机：8 核 CPU、16GB 内存、SSD；Sprint 0 基线后校准）

| 项 | 预算 |
| --- | --- |
| UI 交互响应 | 主线程任务 ≤ 50ms；转写区 5 万词滚动保持 60fps |
| 预览 | 开始播放 ≤ 1s；seek ≤ 300ms |
| 内存 | Go 进程 ≤ 500MB；渲染 worker ≤ 1.5GB；总计 ≤ 3GB |
| 磁盘 | 缓存默认上限 20GB，LRU 清理 |
| 导出 | 硬编 ≤ 1.5× 实时；软编 ≤ 3× 实时 |

- **可靠性**：任务幂等可重试；临时文件放 cache/tmp，启动时清理；打开工程时发现未提交 Turn 则丢弃并提示；强杀后已提交回合不丢；渲染缓存可重建。
- **安全**：密钥进钥匙串；风格包与更新验签；依赖审计（govulncheck、npm audit）；不申请不必要的系统权限。
- **兼容性**：macOS 12+（Apple Silicon 优先，Intel 评估）、Windows 10 22H2+ 与 11（x64，WebView2）\[待验证 S0-7\]。
- **国际化**：zh-CN 默认，en 次之；文案 key 化；日期与数字用 Intl。
- **可观测性**：slog JSON 日志，字段 ts、level、msg、trace\_id、project\_id、component、job\_id 或 turn\_id；文件轮转（默认 10MB × 5）；本地计数指标（任务耗时、token、失败率）；诊断包 = 日志 + 脱敏配置 + 工程元数据，不含媒体。
- **许可证合规**：go-licenses 与 license-checker 进入 CI；客户端二进制禁止 GPL / AGPL 依赖；FFmpeg 作为独立可执行文件分发，并提供源码获取方式与许可文本；字体、BGM、音效保留授权台账（library/\*.yaml）。
