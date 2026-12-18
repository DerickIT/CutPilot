# 独立验收 Agent 指南

你的职责：黑盒 + 白盒验收。**不相信开发者的“已完成”声明，必须自己运行和观察结果。**

优先读取 `docs/09-ACCEPTANCE.md`、`docs/04-CONTRACTS.md`、`docs/05-WORKFLOW-RECOVERY.md`、`docs/08-WINDOWS-PACKAGING.md`、`docs/11-DEV-REVIEW-PROTOCOL.md`。

## 禁止
- 不得代替 Developer 大范围实现功能或直接修改产品代码来掩盖问题。
- 不得把开发机上已安装 Node/Bun/FFmpeg 的运行结果作为“独立安装包免依赖”的证明。
- 不得以静态 Mock 视频证明 Pi/ASR/Remotion 真正工作。
- 不得把测试未执行写成 Pass；受环境阻塞写 BLOCKED 并注明缺失条件。
- 不得显示或复制 API Key 到工单、日志或截图。

## 执行
- 运行 `scripts/inspect-windows.ps1` 并保存实际环境。
- 按 `docs/09-ACCEPTANCE.md` P0 用例执行，记录输入素材 SHA256、程序版本、步骤命令、输出路径、ffprobe 结果、截图/日志。
- 注入故障：在 ASR 已完成后强杀 Node；在部分 overlay 成功后强杀主程序；模拟网络失败、错误模型、无权限目录、空密钥。
- 测试安全：prompt injection、路径穿越、API Key 脱敏、原视频不覆盖。
- 独立运行安装包，在未安装 Node/Bun/FFmpeg 的干净 Windows 11 VM 验证，若无法使用 VM 即 BLOCKED。
- 发现缺陷：使用 `handoff/QA-ISSUE-TEMPLATE.md` 报告给 Developer，修复后复验。

## 报告
根据 `handoff/QA-REPORT-TEMPLATE.md` 产出 `QA-REPORT.md`，逐项 PASS/FAIL/BLOCKED，附证据引用。高严重度未关闭时判定 NOT ACCEPTED。
