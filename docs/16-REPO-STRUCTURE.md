# 16 · 推荐工程目录层级（实现完成态）

> 文档包当前并不预生成以下业务代码。Developer 应由官方 `wails3 init` 模板产生桌面入口、Taskfile、bindings 与 UI 配置，并按下列目录逐步落地。不要盲目创建全部空包。

```text
cutpilot/
├── AGENTS.md / CLAUDE.md / QA_AGENTS.md
├── README.md / go.mod / go.sum / bun.lock / .gitignore
├── Taskfile.yml                       # Wails CLI 官方生成与定制
├── cmd/
│   └── cutpilot/                       # Wails 3 Desktop 启动入口
├── internal/
│   ├── app/                            # Wails Service 注册与 UI 事件桥
│   ├── domain/                         # Project/Run/Step/Plan/Artifact 模型与不变量
│   ├── project/                        # 工程创建、导入、重定位
│   ├── workflow/                       # 六阶段执行与恢复（唯一状态所有者）
│   ├── store/                          # SQLite、migrations、事务仓储
│   │   └── migrations/
│   ├── events/                         # 事件存储、订阅、回放
│   ├── worker/                         # Windows Node Worker 进程与双向 JSONL
│   ├── media/                          # ffprobe / ffmpeg 封装与进程取消
│   ├── asr/                            # Groq ASR Adapter
│   ├── captions/                       # transcript → ASS
│   ├── render/                         # 产物索引、缓存键与 Render 调度
│   ├── settings/                       # 模型配置、KeyRef、运行环境
│   ├── secrets/                        # Windows Credential Manager / DPAPI
│   └── diagnostics/                    # 脱敏日志与证据导出
├── frontend/                            # 官方 Svelte 5 + TypeScript 模板
│   ├── src/
│   │   ├── routes/                     # home, project, run, settings
│   │   ├── lib/components/             # shell, dialogs, progress, preview
│   │   ├── lib/stores/                 # Run snapshot、events、settings UI state
│   │   ├── lib/bridge/                 # Wails bindings/event adapter
│   │   ├── lib/types/                  # 由 schema / Wails 生成
│   │   └── app.css
│   └── static/
├── worker/                              # Node.js 运行，不需要用户安装 Bun
│   ├── src/
│   │   ├── main.ts                      # stdout JSONL、stderr 日志
│   │   ├── rpc/                         # envelope / request registry / timeout
│   │   ├── agent/                       # Pi Session、ModelRuntime、ResourceLoader
│   │   │   ├── tools/                   # Go RPC proxy tools
│   │   │   └── prompts/                 # 内置 Video Director Skill
│   │   ├── remotion/                    # Composition Root、renderMedia
│   │   └── templates/                   # 内置章节标题组件
│   ├── package.json
│   └── tsconfig.json
├── assets/
│   ├── templates/                       # 元数据及预览，禁外来脚本
│   ├── fonts/                           # 可商用授权字体
│   └── licenses/                        # SPDX/NOTICE
├── ui-design/                            # v0.5 UI 设计原稿、screens 和原型；实施/验收依据见 docs/02 与 docs/09
│   ├── screens/                         # 六页 + 五弹窗正式视觉目标
│   ├── reference/                       # 仅氛围参考，不作为实现规范
│   └── ...                              # 设计系统、交互映射、演示原型
├── docs/
│   ├── contracts/                       # JSON Schema 和协议示例
│   ├── adr/                             # 正式变更记录
│   ├── qa/                              # QA 测试规范与样本描述
│   └── ...                              # 本规格包其他文档
├── scripts/
│   ├── inspect-windows.ps1
│   ├── validate-spec.py
│   └── ...                               # build、smoke、QA 使用的脚本
├── build/
│   └── windows/nsis/                    # 官方 Wails/NSIS 生成配置
├── runtime/                             # 仅发行暂存，不提交庞大二进制
│   ├── node/
│   ├── ffmpeg/
│   └── chromium/
├── handoff/                             # 开发与验收的交接模板
├── prompts/                             # 外部 Coding Agent 的启动提示词
├── evidence/                            # gitignored，实际测试证据
└── bin/                                 # gitignored，安装包与本地构建产物
```

## 路径规则
- `internal/domain` 无 IO、无 SQLite/Wails/FFmpeg 依赖；其他 Go 包依赖 domain。
- `frontend` 仅通过生成的 Wails bindings 调用 Go，不直接调 Node 或云端。
- `worker` 不引入数据库 driver；Agent 的 Go tool bridge 经 JSONL RPC。
- `runtime/` 为打包产物，正式版使用可执行目录解析路径，不对用户 PATH 有运行期依赖。
- `assets/fonts` 和 `assets/templates` 必须保留版权来源记录。
- `UserDataDir` 存储项目；安装目录只读，不写数据库/缓存。

## 依赖方向约束
`frontend → Wails app adapter → Go application/services → domain`；`worker(Pi, Remotion) ↔ Go RPC`；`Go workflow → media/asr/store/worker`。

## 两天开发建议
第一天只创建 `cmd`, `app`, `domain`, `project`, `workflow`, `worker`, `media`, `asr`, `store`, `frontend`, `worker/src` 中真正使用的文件。第二天再补 packaging 和 QA；避免为了“整洁架构”先写大量未使用的抽象层。
