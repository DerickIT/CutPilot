# Claude Code 工作说明

@AGENTS.md

如 Claude Code 不支持上面的引用语法，请先完整阅读 `AGENTS.md`。

## 开始前
1. 读取 `docs/11-DEV-REVIEW-PROTOCOL.md` 确认你当前身份为 **Developer**，如是 QA 则切换读取 `QA_AGENTS.md`。
2. 读取所有 P0 规范、运行 `scripts/inspect-windows.ps1`，不要依赖历史版本猜测。
3. 先输出简短任务计划（不修改已冻结范围）；开始交付第一条真实视频渲染链路。
4. 每个提交记录测试证据及剩余风险；交付给 QA 使用 `handoff/DEV-HANDOFF.md`。
5. 不允许只生成空目录、伪造截图、静态假数据并将其报告为交付完成。
