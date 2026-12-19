# Developer → QA 交接单（每个阶段填写一份）

## 2026-12-19 · I4 桌面制作、事件与恢复（Developer 自测，非独立验收）

**未生成安装包，A02 BLOCKED；独立 QA 未执行。** 分支 `feat/i4-production-experience`，基线 `7baab23`。Build ID `I4-win-amd64-6147fcf`，生产代码与桌面测试 `6147fcfd018e183dfa7427d6ecccbbdf3d4bf50c`。环境 `evidence/environment.json`。下列路径相对 `evidence/dev/i4/`，日志、截图、媒体和二进制不入 Git。

### 构建与桌面证据

- `6147fcf/CutPilot.exe`：25,574,912 字节，SHA-256 `afd58b67d29926d150c53a688dc664ef3f974784551b3013196a240a94d46ee7`。`6147fcf/build.txt` 核对 Windows amd64、revision、`vcs.modified=true`（构建时有未提交文档等变更，非干净检出）。这是 production 标签 EXE，不是随包运行时验证。
- `6147fcf/{bare,synthetic}.log` 及对应截图：裸 EXE 仅 SQLite 可用（1/5），禁用导入。显式指定已有开发机 FFmpeg/ffprobe 后 3/5，D01 打开和取消；从已生成的隔离工程打开原片和完成任务，两个播放器各自静音、跳至 2.5 秒、播放至 00:04、暂停，界面读到提交建议工具和用量。两次退出码均为 0。`6147fcf/synthetic/result.png` 是跳转时的标题与字幕，截图时仍有浏览器加载指示，随后的播放时钟见日志。未自动操作正式程序的系统选片器或 D02。
- `0b06d52` 引入的独立测试宿主使用正式前端和 Wails 服务，仅允许选择本次合成视频，替换 ASR、模型诊断与模型 SSE。`flow-replay.log`（租约修复前，93.76 秒）及 `flow-replay/`：D01 新建工程、播放原片、两次 D02 主动勾选、发起分析、审阅、关闭字幕、未保存不可批准、保存并确认第 2 版、返回工作台再进最近任务，`composing.png` 显示真实 FFmpeg 00:04/00:30，回读事件并播放成片。5/5 仅代表此测试宿主使用开发机组件，非安装结果。

- `d4a7dc3/flow.log`、`d4a7dc3/draft.log` 与 `d4a7dc3/stable.log` 出现字幕未切换；`d4a7dc3/focus.log` 的前台键盘焦点假设不成立，且 WebView2 退出写入与 Go 清理发生竞争。`draft-settled.log` 报 ElementNotEnabled，`draft-ready.log` 保留草稿但未保存到 v2。`6147fcf` 将本地草稿编辑与提交门禁分开，推迟焦点触发的重读，保留提交前版本校验；测试浏览器数据改到脚本的隔离目录。`refocus.log` 全流程 46.36 秒通过，`refocus/draft.png` 可见字幕已取消、草稿未保存、第 1 版确认禁用；手动刷新不丢草稿，手动保存后仅确认第 2 版。最终快照核对 1 个场景、字幕关闭、保留原声；ffprobe 核对 1080p30、30 秒，seq 27，SHA-256 `bb8ea554957c4db0b9422ee7eadceb79e589f2b34a5b09a67f2382c823807391`。`6147fcf/flow.log` 在该提交再次通过（49.45 秒，同 SHA-256、同 seq，合成 ASR 一次），`6147fcf/flow/composing.png` 可见重入后的 00:05/00:30，`6147fcf/flow/result.png` 有标题无字幕。合成视频在测试临时工程内，不是交付样片。

### 恢复、编辑与测试证据

- `handoff-before.log` 复现转写提交后、规划开始前宿主退出仍显示 running/transcribe。`d4a7dc3` 保留同一执行租约到规划，`handoff-after.log` 带 race 验证原宿主退出后中断一次、保留成功转写、拒绝异主规划/取消/失败和自动重试。死宿主由已退出的测试子进程标识模拟；不是强杀正式桌面。`cancel-stages.log` 与 `handoff-after.log` 覆盖转写、交接、规划、待确认和 render/compose/verify 的取消边界，后四项为 SQLite 状态回归，不等于实杀每个阶段的进程树。
- `reopen-check.log` 曾复现 compose 恢复时又进入 render 导致失败。`6268a5b`、`a7cdc20` 后，`resume-rebuild.log` 验证缺缓存的中断检查点可重建；`resume-cache.log` 验证真实进入 compose 时停止服务，新实例复用已登记 MOV，不二次规划，等长改写被拒。两次恢复结束 seq 31；与 `6147fcf/synthetic.log` 中正常导出（seq 27）同为 1920×1080、30 fps、30 秒，SHA-256 均为 `c9e844ecdd2b8902f9008e5ac1faee8e2973dcc8c12feb121d6a8284e59beb87`。每次独立用例均只调用一次合成 ASR；SQLite 记录 4 对工具事件、2 条合成用量。撤销成片后 Range 206 → 404，原片仍为 206。未使用真实付费服务或上传用户素材。
- `64786c9` 加强口播纠正、否定、百分比、标题节奏和证据约束，脚本化模型回归见 `client-final.log`。`5bd8bb1` 横竖屏排版、入场与退场见 `motion/commands.log`、`render-tests.log`、`alpha-checks.json`（后两者也在 `motion/`）。系统 Edge + 系统 Noto，横竖 ProRes 4444 各 150 帧；0/149 透明，18/75/137 稳定，另有深浅背景截图。
- `lease-full.log`：普通 Go 13 个测试包、带 integration production 标签的 race 15 个测试包、含 desktopflow 的 vet、模块校验通过。`client-final.log`、`worker-check.log`：Worker TypeScript、构建和 36/36 测试通过。`event-contract.log`：前端 TypeScript、Svelte 146 文件 0 错误/警告、含契约样例的事件测试 4/4、10 份 JSON 及 5 项审阅用例通过。`spec-final.log`、`recovery-final.log`：两套迁移、回滚、并发确认和游标通过，最新版本另复测 store/app/preview 取消、重开、事件及双播放器隔离的 race 用例。全量 Go 检查在租约修复后、最后一次 UI 修改前；`6147fcf` 对应 `refocus-build.log`、`refocus-assets.log`：TypeScript、Svelte 146 文件无错误/警告、Vite 170 模块、嵌入资源与桌面包 race、全仓带标签 vet、4 项前端事件测试均通过。

### I4 复现（仓库根目录 Git Bash，锁定依赖已就绪）

以下为本机执行命令，路径按新证据目录参数化。需交互式 Windows 桌面、WebView2、已有 Edge 和系统 Noto，PATH 中有受信任的开发版 Node、FFmpeg、ffprobe。不要复用已有截图目录或把用户机器的素材、密钥带入这些测试。

```bash
set -eo pipefail
export GOWORK=off GOPROXY=off GOTOOLCHAIN=local
bun run --cwd frontend build
node frontend/node_modules/typescript/bin/tsc -p worker/tsconfig.json
bun run --cwd worker build
bun run --cwd worker test
node --test frontend/runEvents.test.ts
bun run --cwd frontend typecheck
bun run --cwd frontend check
python -I scripts/test-migration.py internal/store/migrations/001_initial.sql
python -I scripts/test-review-migration.py
python -I scripts/validate-spec.py
python -I scripts/test-plan-review.py
go test -mod=readonly -count=1 ./...
go vet -mod=readonly -tags 'integration production desktopflow' ./...
go mod verify
go test -mod=readonly -race -tags 'integration production' -count=1 -p 2 ./...
out=evidence/dev/i4/repro-$(git rev-parse --short HEAD)
mkdir "$out"
go build -mod=readonly -tags production -ldflags '-H windowsgui' -o "$out/CutPilot.exe" ./cmd/cutpilot
go version -m "$out/CutPilot.exe" > "$out/build.txt"
sha256sum "$out/CutPilot.exe" | tee "$out/sha256.txt"
powershell.exe -NoProfile -File ./scripts/test-desktop-windows.ps1 -Executable "$out/CutPilot.exe" -ScreenshotDir "$out/bare" 2>&1 | tee "$out/bare.log"
powershell.exe -NoProfile -File ./scripts/test-desktop-windows.ps1 -Executable "$out/CutPilot.exe" -RuntimeDir 'D:/SoftSetup/YoutubeDownloader' -ScreenshotDir "$out/synthetic" -SyntheticProject 2>&1 | tee "$out/synthetic.log"
powershell.exe -NoProfile -File ./scripts/test-desktop-windows.ps1 -OfflineFlow -ScreenshotDir "$out/flow" 2>&1 | tee "$out/flow.log"
```

### I4 仍需验证或处理

- A02：`bin/downloads/` 仅有候选物料，自动权限阻止运行新下载的 NSIS 3.13、FFmpeg/ffprobe 9.1 与 Chrome Headless Shell 159。未使用这些二进制做测试，未完成可分发浏览器选择、FFmpeg 对应源码/NOTICE、字体与 Remotion 等许可核查、完整安装树、安装卸载或干净 Win11 x64 验收。来源与摘要见 `docs/08-WINDOWS-PACKAGING.md`。
- 未测真实 Groq/LLM、真实计费与代表性口播质量；系统文件选择器、连续换片、125% 缩放和完整 UI 门禁仍待人工/独立 QA。合成用量不能当账单。不要外发含本机路径的证据。
- 补验强杀宿主/Worker/FFmpeg、PID 复用与权限不足、旧版无租约交接、跨机状态、密集丢广播及长分页。文件发布与数据库登记间崩溃可能遗留未登记成片，失效动效文件也可能残留。打开输出目录、安全缓存清理、Relink、TestASR 未接入。

## 2026-12-19 · I3 指导式制作与 Windows 桌面（Developer 自测，非独立验收）

- 分支 `feat/guided-media-pipeline`，代码 `d6144dd1ab1f13661ac622b1a4c7edad4f5b686f`，Build ID `I3-win-amd64-d6144dd`。开发机 `evidence/environment.json`；下列日志与产物相对 `evidence/dev/i3/`，不入 Git。`d6144dd/CutPilot.exe` 25,471,488 字节，SHA-256 `e69020e34db78f9a2d1209aba0949586bb37942b28c37aac6c9c2fd4e977bc3b`。Go 内嵌 revision 已核对，`vcs.modified=true`：工作树保留未提交的 `docs/10-TWO-DAY-PLAN.md` 删除，两个 library 文件状态标记无内容差异。不是干净检出构建。**无安装包，A02 BLOCKED；独立 QA 未执行。**
- `6e9af93`、`9f1016a`、`18ea56e`、`3b4431d`：Wails 绑定、DPAPI 与分用途 D02、SQLite 转写/候选/批准/事件/租约、Pi 五工具、真实帧及合成时间、批准后才渲染并登记导出。`27fa390` 统一模型诊断与分析的 POST 地址；旧基地址授权需重新确认。`d6144dd` 修复首页缺少 D01 实例绑定导致的点击无响应，修正首页引导和缺失组件信息。
- `guided-offline-final.log`（基地址）、`endpoint-check.log`（完整地址含尾斜线）：内存模型诊断 4 次，ASR fixture 1 次；未授权拒绝、Start 幂等、旧版本拒绝、撤销模型授权后本地确认和重放；`awaiting_confirmation` seq 6 → `completed` seq 16。合成源、真实音频提取、SQLite、Node/Pi、Remotion、FFmpeg 与 ffprobe；临时成片 1920×1080、30 fps、30000 ms，两次 SHA-256 均为 `3501b891a9592509a2e188652e1c36d66b0605a0796509f416e3db13d3f48386`。成片由测试清理；独立横竖动效证据 `render-alpha.json`、`render-compose.log`。开发机使用 Edge 与本机字体。ASR 文本及模型 SSE 为离线样本，不证明转写精度或建议质量，不涉及付费请求或素材上传。
- `desktop-d6144dd.log`、`d6144dd/{bare,developer}/`：隔离 APPDATA、LOCALAPPDATA、WebView2。真实 UI Automation 操作 P02 → P05 → P06 重新检查；裸 EXE 为 1/5（SQLite，禁用导入），显式开发 FFmpeg 目录后为 3/5，D01 打开和取消，均退出 0。已目视核对 D01 和组件状态。早期原生选片试验未能核对合成样本，出现非预期本地预览，已停止该路径并移除该截图；不得收集或分发旧试验目录。仅使用下列新脚本，脚本不选文件。A05 完整导入、实际播放/拖动与切换、125% 及桌面 D02/P04 完整流程仍待验证。
- `connected-build.log` Worker 28/28 与 TypeScript；`picker-check.log` 前端 TypeScript、Svelte 144 文件 0 错误/警告、Vite 167 模块通过（随后旧选片驱动失败，不计 GUI 通过）。`go-d6144dd.log` 普通 Go 13 包、带标签 race 15 包、vet、模块校验通过。`connected-race.log` 旧命令漏传 SQL 路径导致 IndexError；`migrations-final.log` 更正后两套 SQLite 迁移、9 份 JSON 语法与样例、5 项审阅测试通过。

### I3 复现（Git Bash；本机已具备锁定依赖及开发工具）

```bash
set -eo pipefail
export GOPROXY=off GOWORK=off GOTOOLCHAIN=local
(cd frontend && bun run typecheck && bun run check && bun run build)
node frontend/node_modules/typescript/bin/tsc -p worker/tsconfig.json
(cd worker && bun run build && bun run test)
go test -mod=readonly ./...
go test -mod=readonly -tags integration -count=1 -run 'TestLLMDiagnosticAndAnalysisShareEndpointNotConsent|^TestGuidedOfflinePipeline$' -v ./internal/app
go test -mod=readonly -race -tags 'integration production' -count=1 -p 2 ./...
go vet -mod=readonly -tags 'integration production' ./...
go mod verify
python -I scripts/test-migration.py internal/store/migrations/001_initial.sql
python -I scripts/test-review-migration.py
python -I scripts/validate-spec.py
python -I scripts/test-plan-review.py
out=$(mktemp -d evidence/dev/i3/repro-XXXXXXXX)
go build -mod=readonly -tags production -ldflags '-H windowsgui' -o "$out/CutPilot.exe" ./cmd/cutpilot
powershell.exe -NoProfile -File ./scripts/test-desktop-windows.ps1 -Executable "$out/CutPilot.exe" -ScreenshotDir "$out/bare"
powershell.exe -NoProfile -File ./scripts/test-desktop-windows.ps1 -Executable "$out/CutPilot.exe" -RuntimeDir 'D:/SoftSetup/YoutubeDownloader' -ScreenshotDir "$out/developer"
```

开发目录参数须按本机可信 FFmpeg/ffprobe 位置调整。仅复核散装 EXE，不替代随包验证。P0 缺口：真实供应商 A04/A06/A07 未测，ASR 诊断未接；P04 当前轮询，工具/用量持久化与按 seq 补齐、取消、重启恢复、孤立导出恢复、FFmpeg 子树清理待完成；首启、结果预览、重定位、缓存清理与诊断未齐。尚缺 NSIS、随包运行时、字体/浏览器/FFmpeg/Remotion 许可、NOTICE/SBOM 和干净 Win11 安装。不得将局部测试当作 P0 签字。

## 2026-12-19 · I2 原片预览与授权转写（Developer 自测）

- 本地 `main` 已快进至 `5ed2f1c`（包括独立 UI 探针及设计原包），`feat/guided-media-pipeline` 复验代码 `867ab905cc1d7a1021c5bcf371d8cbd50e005ff8`。环境 `evidence/environment.json`，阶段日志 `evidence/dev/i2/`，仅保存在开发机。没有正式桌面 Build ID、EXE 或安装包；A02 **BLOCKED**，独立 QA 未执行。
- `b60480e`、`a9a214a`、`186c831`、`0847c8c`：`audio.log` 证明双轨素材选中第二条 AAC（880 Hz），输出 16 kHz 单声道 FLAC。`consent.log` 覆盖单次确认、变更范围、并发、落盘重开、撤销与代次；`pipeline.log` 使用合成 MP4、假密钥和内存 RoundTripper，未授权、换模型/源、撤销再同意的旧任务均零请求。有效任务仅一次 multipart，`audio.flac` 474567 字节，发送前删除临时音频；替换文件拒绝上传。250–1500 ms 是离线回复，不代表识别精度。未联网、读取真实密钥或发起计费请求。仅默认 Groq 预设，D02 界面、配置重载、密钥库、Run 调度、转写持久化/缓存和 A06 仍需联调。Gate 信任宿主私有配置目录；不要将 Gate、GroqJob 或文件路径绑定给 UI。
- `3e07229`、`c6102a1`、`867ab90`：`workbench.log` 为 Go 切换/撤销、Svelte 构建和资产测试；`pipeline.log` 两次乱序 206 重组 770784 字节、30 秒 900 帧 MP4，SHA256 与源一致，FFmpeg 解码 H.264/AAC 成功。不是 WebView2 实播。宿主须为同一窗口注册 PreviewService 和 PreviewAssets，保留 `/media/` 前缀，关闭地址日志；验证键盘、拖动、音量、切换、缩放与撤销。A15 的成片预览和重定位尚未实现。
- `2e15647`：`adapters.log` 和 `final.log` 中 Python SQLite 3.49.1 实测 v1→v2、失败回滚、不可变版本、两连接竞争确认、租约与跨序号缺口分页。Go 端仅验证 database/sql 调用边界及错误路径，尚无注册驱动和业务事务写入。写库前显式升级旧工程；读库不升级。不能从旧版本推断已确认。

### I2 复现（Git Bash，项目根目录）

`final.log` 含实际命令及输出，包括使用已有 TypeScript 5.9.3、Node 类型 26.6.3 的 Worker 严格检查命令。两套构建、Svelte 138 文件 0 错误 0 警告、Node 11/11、普通 Go 11 包、带标签 race 12 包、vet、两套迁移、9 份 JSON 语法与样例检查、5 项审阅契约及 diff 检查通过。未做干净依赖安装或完整 Draft 2020-12 校验。

```bash
set -eo pipefail
export GOWORK=off GOPROXY=off GOTOOLCHAIN=local
(cd frontend && bun run typecheck && bun run check && bun run build)
(cd worker && bun run build && bun run test)
python -I scripts/test-migration.py internal/store/migrations/001_initial.sql
python -I scripts/test-review-migration.py
python -I scripts/validate-spec.py
python -I scripts/test-plan-review.py
go test -mod=readonly -count=1 ./...
go vet -mod=readonly -tags 'integration production' ./...
go test -mod=readonly -race -tags 'integration production' -timeout 120s -count=1 ./...
go test -mod=readonly -race -tags integration -count=1 -v -run 'Test(OfflineAudioPipeline|RejectReplacedFLAC|SeekRealMP4)$' ./internal/asr ./internal/preview
git diff --check main..HEAD
```

I1 其余未完成门禁仍保留，包括正式 Wails 宿主、真实 Pi 建议与审阅、Remotion 透明动效、Windows 进程树、授权字体/运行时许可、NSIS 和干净机验收。未以本轮离线通过替代这些门禁。

## 2026-12-19 · I1 正式工程与审批后纯字幕导出（Developer 自测）

- 分支 `feat/alpha-implementation`，复验代码 `1475350a6ac9d46aef7256f253c83ae9b73c102b`。按产品负责人要求进入业务开发；此前的 S0 缺项未豁免。环境 `evidence/environment.json`，开发机版本同下方 I0。没有桌面 Build ID、EXE 或安装包。独立 P0、A01–A15、C01–C07 尚未签字，A02 **BLOCKED**，不能将以下局部测试当作验收通过。
- `828f213`、`361488b`、`9725958`、`c1a1b93`：工程 ID、SQLite 初始迁移、ffprobe 与 D01 单次本机选择。路径、替换、过期、并发双击和失败清理有单测；Go 只用测试替身验证了成功调用边界，未成功写入真实 SQLite；磁盘测试仅限 Python 迁移。`33b2b88`、`1475350`：Svelte P02/P03/P06/D01 部分页面、固定服务名调用和生产资源嵌入。第一次打包缺生成事件注册表，当前仅方法调用，不加载 typed-events 插件；恢复事件插件要与实际 bindings 一起提交。尚未联调生产 Wails GUI、播放器、首启、AI 配置、P04、D02–D05 或截图/缩放。
- `93d962f`、`4bea178`：Go 监督真实 Node 进程，hello、异常断开、pending、shutdown；空能力列表，拒绝业务调用。`88dd459`、`90e99ac`、`e104e4e`、`c7f8919`：只读导演知识、模板元数据、候选与证据验证、审批和序列化恢复。无真实 Pi Session、Remotion、持久化审阅事务、租约或事件补齐。`b9ff8e6` 仅解析离线 Groq 响应，未使用真实密钥、付费模型、上传媒体或验证 ASR 准确性。
- `95f2692`、`6931225`、`4e47afa`、`53c521d`：ASS、横竖屏 30 秒真实 FFmpeg、进度、取消、原音、帧数与音画时长校验、独占发布。`evidence/dev/media/compose-recheck.log` 和 `media/verify.log`（后者相对 `evidence/dev/`）包含真实字幕像素、AAC 负载和时间数据。使用本机 FFmpeg、系统字体；只取消直接子进程；发布要求文件系统支持同卷硬链接。尚未实现崩溃后孤儿文件重新登记。

### 复现（Git Bash，项目根目录）

已使用官方模板先前安装的前端工具，锁文件指向 npm 官方源，版本和完整性摘要未变；没有验证干净安装。Worker 当前无第三方运行依赖，源码类型检查使用已有 TypeScript 5.9.3 与 Node 类型，见 `evidence/dev/worker/commands.log`。先生成两套资源，再运行集成标签。最终输出 `evidence/dev/i1-final.log`：常规 Go 9 包通过，带标签 race 10 包通过，vet 成功；Svelte 137 文件 0 错误 0 警告，Vite 构建通过，Worker 11/11，契约语法/样例 9 文档及 5 测试通过（非完整 Draft 2020-12 校验）。

```bash
export GOPROXY=off GOWORK=off GOTOOLCHAIN=local
(cd frontend && bun run typecheck && bun run check && bun run build)
(cd worker && bun run build && bun run test)
go test -mod=readonly -count=1 ./...
go vet -mod=readonly -tags 'integration production' ./...
go test -mod=readonly -race -tags 'integration production' -timeout 120s -count=1 ./...
python -I scripts/test-migration.py internal/store/migrations/001_initial.sql
python -I scripts/validate-spec.py
python -I scripts/test-plan-review.py
out=$(mktemp -d evidence/dev/guided-XXXXXXXX)
go test -mod=readonly -count=1 -tags integration -run 'Test(ApprovedCaptionExport|ExportRequires)' -v -artifacts -outputdir="$(cygpath -am "$out")" ./internal/workflow
```

### 真实产物与限制

`evidence/dev/guided-yPPByMnm/`（本机忽略目录）：`test.log`、`ffprobe.json`、`frames.png`、`audio.log`，成片位于 `_artifacts/internal/workflow/TestApprovedCaptionExport/1025776851/prj_sample/exports/`。合成色底与正弦音，不是真人口播；离线响应与方案来自测试，确认命令由测试驱动。未批准无输出，撤选标题并确认 revision 2 后发布一次；重放无派发、重复发布被拒，不能将带动效方案静默降级。实际 H.264/AAC 1080×1920 30fps、900 帧、两轨各 30000ms，384284 字节。检查 0.5/3/6 秒抽帧：首句单行，转折句两行，末帧采样无字幕。成片 SHA256 `9c3f00774ccf31a08a856d363b6ae9c21419935bb3f506f23fcc4cd1e7b4e320`，源文件前后一致，输入输出 PCM SHA256 均为 `5e644a9691891bdaf3b02d5a63e6ddec63d2f0a1623257d027a6d1c1e59f454c`。

**阻塞**：自动权限拒绝根 Go 依赖安装，未接通 Wails、Go SQLite、Windows Job Object 和完整 JSON Schema。单独的 FFmpeg 选项临时文件操作被拒后未重试，以上为正常业务测试。Pi/Remotion 安装、随包 Chromium、字体及 FFmpeg 分发许可、makensis、干净 Win11 和独立 QA 待落实。未推送远端。

## 2026-12-19 · I0 技术底座（Developer 自测，非产品验收）

- 分支 `feat/foundation-verification`，复验代码 `70ef9609c6f2c4836cbcd2087356df732f614699`。未完成任何完整 P0；三个 S0 均未通过，暂不进入业务开发。无安装包，未在干净机运行，A02 **BLOCKED**；其他产品验收 **NOT RUN**。
- 本机 `evidence/environment.json`：Windows 11 Pro N for Workstations x64 26300，WebView2 159.0.4402.55，Go 1.27.4，Wails 3.0.0，Node 24.22.1，Bun 1.4.4，FFmpeg/ffprobe N-129410-g7deb6639f9。下表路径相对本机 `evidence/foundation/`，未将日志、媒体、个人路径、二进制提交 Git。复验需重新生成。

| 代码 | 判定与界限 | 证据 |
|---|---|---|
| `b9d7741` Windows | PASS：WebView2 GUID、安装范围回退、无效版本、缺失工具和 native stderr。实机未找到 makensis。 | `inspect-test.log`、环境报告 |
| `71fc3ae` Go / Node | PASS：UTF-8、1 MiB、LF/CRLF、中文路径、反向请求、shutdown、超时取消直接子进程。非正式 RPC；并发、崩溃清理、Job Object 未测。 | `go-core/recheck.log`、`jsonl/loopback.log` |
| `75fdb8a` FFmpeg | PASS：开发机合成测试源 5 秒 640×360 150 帧；抽取单声道 FLAC，FFmpeg 生成的 2 秒透明矩形叠加、ASS、抽帧、原音 PCM 一致、源文件未变。不是 Remotion。 | `media/synthetic-scmyj7u1/{commands.log,result.json,output.mp4}` |
| `70ef960` Wails | PASS：精简样例 `tsc`、Svelte 141 文件 0 错误 0 警告、Vite、绑定重生成比对、Go build/vet、实际点击 Greet → `Hello ShellProbe!`、时钟 11:38:10 → 11:38:11；静音 data URL 21 帧、AAC 8451 解码字节。Go test 无测试文件，非本地文件 seek 或扬声器测试。 | `wails/reproduce.log`、`wails/minimal.png` |

首次 GUI 驱动未发现页面（`wails/gui.log`）。给样例显式设置独立 WebView2 profile 后，原模板通过（`wails/gui-profile.log`、`greet.png`），模板本身有一处无 href 警告。精简时曾误用无 `-i` 的绑定生成参数，比对失败后旧 EXE 与新选择器不匹配，报 `timeout: first Go event`。修正参数并串联构建成功条件后，截图又暴露透明底黑字问题（`wails/minimal-transparent.png`）；显式白底深字并增加背景断言后重新运行和查看截图通过。生成器 `events/index.ts` 末尾多一个空行，保留原始生成结果。

### 复验命令（Git Bash，仓库根目录）

```bash
powershell.exe -NoProfile -File './scripts/inspect-windows.ps1' -OutputPath './evidence/environment.json'
powershell.exe -NoProfile -File './scripts/test-inspect-windows.ps1'
python -I scripts/validate-spec.py
(export GOWORK=off CGO_ENABLED=0 GOPROXY=off GOTOOLCHAIN=local; cd spikes/go-core && go test -count=1 -v ./... && go vet ./...)
(export GOWORK=off CGO_ENABLED=0 GOPROXY=off GOTOOLCHAIN=local; cd spikes/jsonl && go test -count=1 -v ./... && go vet ./...)
python -I spikes/media/verify.py
```

桌面样例完整命令及来源见 [Wails 复验说明](../spikes/wails-shell/README.md)。锁文件为样例 `go.sum`、`frontend/bun.lock`（模板锁中为 npmmirror，非生产源批准）。仅复用官方模板已安装依赖；未验证全新安装。Svelte 5.61.1、Vite 8.4.4、TypeScript 5.9.3。开发样例 `spikes/wails-shell/bin/shellprobe.exe` SHA256 `409727ff78a80e4dd27b2a37cab5b69e7b432236f4b1f1bc81028bb7e62fbecb`，非发行包。

合成源 SHA256 `22847dcd05c9e8d9c12a42dbcaa8ef1c02dca50096a18292b9fa4a5c728b7a73`；两次输出 SHA256 均为 `b360e10cf4f380a8115a87c104c9d64877721c370d84b4df12966d0238964c81`。无真实口播、Pi/ASR 调用、Remotion 输出或 NSIS 哈希。

### 待复核与下一批门禁

- **FAIL（文档样例）**：Python SQLite 3.49.1 内存执行文档 DDL，回滚与重放成功，但开启外键后 events、artifacts 仍能引用未知 run（`go-core/sqlite-ddl.log`）。以示例文件为基准，`props_schema_ref` 指向缺失的 `docs/edit-plan.schema.json`。`validate-spec.py` 的 6 份 JSON 语法/样例检查无法检出这些问题。先明确引用基准、宽高组合、响应互斥和 revision 字段，再按契约变更流程补样例、单测、QA 用例、ADR，不在本批修改契约。
- **BLOCKED（依赖安装未获准）**：Go SQLite 磁盘重开、Schema 和 Windows Job Object；Bits UI、Lucide 完整集成；Pi、Remotion 运行。单文件 Svelte 编译未解析导入（`ui/compile.log`）。先把组件探针与已测壳的 Svelte/Vite 版本对齐，再验证 Dialog 焦点、Esc 和 125% DPI。
- **S0-1**：需固定 Chromium、compositor，实测 5 秒 150 帧 Remotion 透明标题和 FFmpeg 合成；**S0-2**：需验证隔离 Pi Session 恰好五个允许工具，另经授权实测模型提交计划；**S0-3**：缺 NSIS、可再分发的完整运行时和干净 Win11 VM，须验离线安装、卸载不删用户数据。当前 PATH 的 GPLv3+ FFmpeg 和系统字体不是发行授权凭据。不得为验证自动上传媒体或发起计费请求。

## 2026-12-19 · 协作剪辑规格交接（无产品构建）

- 分支 `feat/foundation-verification`；`87b9ea1` 为 UI 对齐基线，`1402514` 为 ADR-011、六项来源调研、审阅及确认契约、样例和验收。产品方向见 [18](../docs/18-GUIDED-EDITING.md)。本机 `ui-design/` 原始交付包未纳入这两个提交，异机对图前需另备相同设计包。无新生产依赖、安装包、媒体或云调用；I0 构建不含本次设计。
- 从仓库根执行 `powershell.exe -NoProfile -File './scripts/inspect-windows.ps1' -OutputPath './evidence/environment.json'`（仍缺 makensis）、`python -I scripts/validate-spec.py`（9 份 JSON 语法与样例基本检查）、`python -I scripts/test-plan-review.py`（5 项离线样例约束检查）、`git diff --cached --check`（提交前通过）。日志 `evidence/foundation/plan-review-final.log`。
- 未安装 Draft 2020-12 校验器；上述测试不替代完整 Schema 校验、Go 幂等/崩溃测试或真实界面。无新增完整 P0 通过；C01–C07 **NOT RUN**。独立 QA 需特别检查未批准零执行、跨版本和迟到回包、付费请求数、中文语义、画面安全区、进度真实性。Remotion 桌面分发许可、计量和联网行为仍需核定。

## 后续阶段模板

- 交付日期：
- Commit hash / Git branch：
- 里程碑 / 已完成 P0 ID：
- 未完成、已知缺陷：
- 本机 environment.json：
- 依赖版本和 lockfile：
- 执行命令（完整）：
- 命令输出 / 日志文件：
- 真实测试媒体 SHA256 和来源（不附敏感视频）：
- 真实 Pi/ASR 调用证据：
- Remotion Overlay 与 FFmpeg 输出路径、SHA256：
- Windows NSIS 安装包路径、SHA256：
- 需要 QA 优先关注的风险：
