# Developer → QA 交接单（每个阶段填写一份）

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
