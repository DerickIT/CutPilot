# 实际开工步骤（Windows PowerShell）

1. 解压此 zip 到 `D:\Code\CutPilot`。路径可以调整，不要依赖中文目录一定可用；测试时也要覆盖中文路径。
2. 执行：
```powershell
cd D:\Code\CutPilot
powershell -ExecutionPolicy Bypass -File .\scripts\inspect-windows.ps1 -OutputPath .\evidence\environment.json
python .\scripts\validate-spec.py
git init
git add .
git commit -m "docs: define cutpilot alpha"
```
3. 把 `prompts/DEVELOPER.md` 作为开发 Agent 第一条消息；把 `prompts/QA.md` 给独立验收 Agent，强调不同 worktree 与同一 commit hash。
4. Wails 3 的工程壳必须由开发 Agent 通过官方 CLI 生成到当前工程并合并，不能把当前文档包当成可执行应用。
5. 开发 Agent 使用 `handoff/DEV-HANDOFF.md` 交接；验收 Agent 使用 `handoff/QA-REPORT-TEMPLATE.md` 和 `docs/09-ACCEPTANCE.md` 执行。
6. 最终必须提供 `installer.exe`、SHA256、完整测试证据及 QA 签字报告；若环境不允许完成，必须明确 PARTIAL。

**重要**：本规格包只提供可执行环境检查脚本和离线规范校验脚本，未预置下载型自动安装脚本，因为目标电脑真实版本未知，且依赖许可证/发行安全须由 Agent 检查。
