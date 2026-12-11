# CutPilot P0 Windows 启动验证

- 验证日期：2026-12-11
- 构建文件：`bin/cutpilot.exe`
- 构建文件大小：15,037,440 bytes
- 构建文件时间：2026-12-11 20:26:16
- 进程启动时间：2026-12-11 20:28:20
- 进程 ID：63512
- 进程路径：`D:\Code\OPC\CutPilot\bin\cutpilot.exe`
- 进程响应：`Responding=True`

## 环境

- Windows：Windows 11 Pro N for Workstations 10.0.26200
- Go：go1.27.4 windows/amd64
- Node：v24.22.1
- npm：11.13.0
- Wails：v3.0.0
- ffmpeg：`D:\SoftSetup\YoutubeDownloader\ffmpeg.exe`，可由 Windows PATH 发现
- ffprobe：`D:\SoftSetup\YoutubeDownloader\ffprobe.exe`，可由 Windows PATH 发现

## 已验证

1. `wails3 build` 成功完成。
2. Wails bindings 在构建过程中成功重新生成，工作树没有产生 binding 差异。
3. 最新 `bin/cutpilot.exe` 成功启动。
4. 启动后的 CutPilot 进程保持响应。
5. ffmpeg 和 ffprobe 可被当前 Windows 环境发现。

## 尚未验证

本记录只证明 Windows 构建和桌面进程启动正常，不等同于完整 P0 验收。以下步骤仍需在真实 GUI 中执行并记录：

- 通过系统文件选择器导入 Unicode 路径视频和严格 timed JSON；
- 修改转写词并关闭重开确认持久化；
- 删除源区间并确认 ripple 后时间线和字幕映射；
- 返回真实预览 PNG；
- 导出并用 ffprobe 检查 H.264/AAC MP4；
- 取消、失败、重试导出；
- 关闭应用后重新打开项目。
