# 08 · Windows 11 环境、构建与发行

## 已知与未知
从历史信息知道开发目标是 Windows 11、Go 开发、常使用 Codex CLI，但**无法远程确认你当前电脑真实版本**。所有版本通过 `scripts/inspect-windows.ps1` 采集到 `evidence/environment.json`，两名 Agent 必须使用同一报告；不允许文档伪称“已安装 Go 1.27/Node 24/Bun 1.x”。

## 官方硬门槛（截至 2026-12-18 查阅）
- Wails 3.0.0 稳定版，Go 1.26+。参考官方 `https://wails.io/quick-start/installation/`。
- Wails 3 Windows 需要 WebView2；NSIS 通过官方 `wails3 package GOOS=windows` 及工程 Taskfile 构建，产物名以官方任务为准。
- Node：建议 Node 22 LTS 或 24 LTS 中项目依赖已验证的一版；不要只按主版本推断兼容，`node --version` + Remotion/SDK 集成测试。
- Bun：作为 package manager/build tool，安装后的用户机器不需要 Bun；版本采用检测值并写锁/工具链报告。
- Chromium Headless Shell：明确预下载、路径定位、缓存策略与安装体积；从包外首次下载不满足“独立安装包”验收。
- FFmpeg + ffprobe：跟随发行目录分发，记录编译配置及许可证。

## `inspect-windows.ps1`
运行：`powershell -ExecutionPolicy Bypass -File .\scripts\inspect-windows.ps1 -OutputPath .\evidence\environment.json`。
采集 OS 版本/架构/Go、wails3、Node、Bun、pnpm/npm、FFmpeg、ffprobe、NSIS、GPU、RAM、磁盘可用空间、WebView2 注册表检测和可执行路径；不会收集密钥。结果必须供 QA 引用。

## 启动脚手架
1. 运行官方 `wails3 init`，选择 Svelte + TypeScript 模板（以当前 CLI 支持的模板选项为准）。
2. 确保 Wails 生成绑定/Taskfile 由官方模板创建，不手写猜测 API。
3. 前端改用 Bun install/build（若模板 task 指向 npm，按官方 Taskfile 更新）。
4. Node Worker TS 用 bun build / tsup 等离线发布工具打包到 `dist/worker/dist/main.mjs`（保留相对 `../src` 动态导入），不直接运行 TS。
5. 固定 npm 依赖锁与 Go 依赖版本；不要使用动态 latest 作为生产约束。

## 推荐逻辑发行树
```text
CutPilot/
  CutPilot.exe
  runtime/node.exe
  runtime/ffmpeg.exe
  runtime/ffprobe.exe
  runtime/chromium/chrome-headless-shell.exe 与其完整运行目录
  worker/dist/main.mjs
  worker/src/agent/ 与 prompts/（仅审核过的内置资源）
  worker/src/render/（包括 entry.jsx）
  worker/node_modules/（锁定的生产依赖及本机 compositor）
  worker/package.json、worker/bun.lock
  assets/fonts/NotoSansSC-VF.ttf（发行前确认授权）
  assets/templates/<builtin manifests>
  LICENSES/NOTICES.txt
```
软件需从 exe 安装目录读取只读运行时资源，从 `UserDataDir` 读取可写工程/缓存，不能在 Program Files 下写缓存。

## I4 候选物料（2026-12-19）

以下文件仅保存在 Git 忽略的 `bin/downloads/`，不代表已运行、已安装或已有分发许可。校验值为本地 SHA256，除特别标注外不是上游的签名或 SHA256 背书。

| 文件与固定来源 | 本地 SHA256 | 校验及发行注意事项 |
|---|---|---|
| [NSIS 3.13](https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip) `nsis-3.13/nsis.zip` | `ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8` | Scoop 清单 SHA1 `db14f8af2ea346b786c6ae19343f61aaf5e09b8e` 一致；仅构建机使用，核对 COPYING 和组件条款。 |
| [FFmpeg 9.1 Essentials](https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip) `ffmpeg-9.1/ffmpeg.zip` | `b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd` | GitHub release 资产 SHA256 一致；含 ffprobe，GPLv3，发行前核对完整对应源码、构建选项及通知义务。 |
| [Chrome for Testing Headless Shell 159.0.8154.112 win64](https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.112/win64/chrome-headless-shell-win64.zip) `shell-159/shell.zip` | `7ad3b156ffc0c19e6cb6ecb2767c00b4d97496425d1792688e1a98bed58e8ccd` | GCS 大小 130120919、MD5 `iQIJQWuoNW7D32W30FcyIA==` 一致；EXE 无 Authenticode 签名。ABOUT 列 Google Chrome 条款，不能仅凭 LICENSE.headless_shell 推断整包可再分发；需审计或替换。 |
| [Noto Sans SC 可变字体](https://raw.githubusercontent.com/google/fonts/a85815a42757630ce188fdad368c2dfc444d4773/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf) `noto-sc/NotoSansSC-VF.ttf` | `a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da` | Git blob 与上游一致；随附同目录来源的 [OFL 1.1](https://raw.githubusercontent.com/google/fonts/a85815a42757630ce188fdad368c2dfc444d4773/ofl/notosanssc/OFL.txt)，本地 `noto-license/OFL.txt`。与开发机测试字体不同，须重测排版。 |

## 包装验收步骤
- 在开发机执行官方 Wails package 任务并确保 NSIS 已安装；记录安装包 SHA256 和体积。
- 新建无 Node/Bun/FFmpeg、无 Go 的 Windows 11 x64 干净 VM；安装、第一次启动、打开设置、输入 API Key、导入真实 MP4、完整合成。
- 验证卸载不误删用户 `UserDataDir` 的项目与 exports，或明确提供用户数据清理选项。
- 重新启动客户端后 Worker 不出现悬挂子进程、运行时路径不依赖原开发机盘符。
- 不使用管理员权限运行核心功能；受限用户目录下仍应能创建工程和日志。

## 可选诊断命令
```powershell
go version
wails3 doctor
node --version
bun --version
ffmpeg -version
ffprobe -version
Get-Command makensis -ErrorAction SilentlyContinue
```

## 发行风险与回退
Node Bundle 找不到动态模块、Remotion Chromium 不包含、NSIS 额外文件没有收集、Windows Defender 误报、FFmpeg GPL/LGPL 发布义务、未签名软件警告。Alpha 可以是未签名内部测试包，但必须告知系统安全提示，不应默认绕过杀毒软件。
