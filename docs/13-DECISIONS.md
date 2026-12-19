# 13 · 架构决策记录（ADR 索引）

| ADR | 决策 | 理由 | 状态 |
|---|---|---|---|
| ADR-001 | Go/Wails 3 为桌面宿主，Svelte 5 为 UI | Go 核心、轻量客户端 | 冻结 |
| ADR-002 | Pi SDK 通过 Node Worker 内置 | 用成熟 Agent Session、Tool/Models | 冻结 |
| ADR-003 | Go 独占 SQLite 和 Workflow | 断点恢复可靠性 | 冻结 |
| ADR-004 | 双向 stdio JSONL RPC | 免端口、低部署复杂度 | 冻结 |
| ADR-005 | Remotion 输出动效，FFmpeg 合成 | 本地资源与质量可控 | 冻结 |
| ADR-006 | 无 timeline UI，内部 EditPlan 时间字段 | 产品聚焦 AI 口播 | 冻结 |
| ADR-007 | 固定六阶段、SQLite 检查点 | 两天目标预算 | 冻结 |
| ADR-008 | 首版云 Groq ASR + 自定义 LLM | 降低本地模型安装门槛 | 冻结 |
| ADR-009 | Windows NSIS，随包 Node/FFmpeg/Chromium | 用户无需安装开发环境 | 冻结 |
| ADR-010 | 暂不执行外部 Skills 和动态生成代码 | 缩小安全和 QA 面 | 冻结 |
| [ADR-011](adr/011-guided-editing.md) | 先分析并建议，用户确认当前版本后才执行 | 将外发授权、候选提交和制作批准分开，防止未经确认渲染 | 产品行为已确认，待实现 |

## 变更模板
日期、提出者、背景、候选方案、涉及 P0、性能/成本、安全和许可影响、验收标准变更、用户批准状态、相关提交链接。未获批准的变更不可写为“已决定”。
