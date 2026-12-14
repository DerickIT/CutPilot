# 文档与遗留契约说明

新版产品、开发和验收入口统一在仓库根目录 `README.md` 及以下文档：

- `docs/产品定义.md`
- `docs/用户流程.md`
- `docs/交互与视觉规范.md`
- `docs/系统架构.md`
- `docs/数据模型与协议.md`
- `docs/外部对齐设计.md`
- `docs/视觉模板设计.md`
- `docs/渲染与导出设计.md`
- `docs/验收标准.md`
- `docs/开发计划.md`

`docs/verification/p0-2026-12-11/` 是旧粗剪实现的历史验证记录，只用于说明当时验证过哪些 Go service/FFmpeg 行为，不是新版 UI、对齐或讲解视觉通过的证据。

`docs/contracts/project.schema.json`、`template.schema.json` 和 `job-preview.fixture.json` 是旧粗剪协议资产。直到新数据协议冻结、代码引用审查完成前，不要删除或用新 schema 原地覆盖；新版实现不得把它们当作新产品协议。
