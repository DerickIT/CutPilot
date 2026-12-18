# 11 · 一个 Agent 开发 + 一个 Agent 验收协议

## 角色与隔离
- Developer Agent（Claude 或 Codex 任一）：拥有 feat 分支与源码写权限，提交实际功能、日志与交接。
- QA Agent（另一工具）：只读主工程/构建产物和证据，拥有单独 qa 分支用于测试脚本/QA 报告；不能重写生产代码以使测试通过。
- 你作为 Product Owner 负责范围冲突和高风险许可决定；两个 Agent 不得互相自行降低 P0。

## Git 推荐
```powershell
git init
git add .
git commit -m "docs: cutpilot alpha spec"
git worktree add ..\cutpilot-dev -b feat/alpha-implementation
git worktree add ..\cutpilot-qa -b qa/alpha-audit
```
开发工作树完成阶段提交后，QA 使用可复现 commit/hash 对照构建；不能在不同版本上交叉比较。真实视频和密钥不应入 Git。

## 流程
1. Developer 领取任务 → 按 PRD/契约开发 → commit → 按 handoff 模板提交版本号、功能、命令与测试输出。
2. QA 检出对应 commit → 独立环境检查 → 执行 P0 用例 → 报告 PASS/FAIL/BLOCKED + 证据。
3. FAIL → QA 按 Issue 模板注明复现、期待、实际、严重度 → Developer 修复加回归测试 → QA 复验。
4. 全部 P0 PASS 后 QA 发布签字报告；开发者自报 PASS 只能作为参考。
5. 禁止修改既定验收标准以适应实现；如需改动，创建 ADR 并由用户决定。

## 开发者交付必填
Commit、Build ID、环境报告路径、功能清单、真实执行命令、构建/测试日志、安装包路径、已知缺陷、未完成 P0、隐私/许可风险。

## QA 报告必填
Commit、安装机环境、每个用例状态与证据、严重缺陷、是否实际运行安装包、最终判定。没有干净 Windows 验证时 A02=BLOCKED。

## 双 Agent 提示词入口
`prompts/DEVELOPER.md` 与 `prompts/QA.md`。两者不得共享产品代码写权限，也不得仅通过聊天声称测试完毕。
