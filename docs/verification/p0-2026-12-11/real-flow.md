# CutPilot P0 真实媒体闭环验证

- 验证日期：2026-12-11
- 验证方式：Windows 临时集成测试，使用真实 ffmpeg、ffprobe 和 Wails Service
- 临时测试文件：验证完成后已删除
- 临时媒体和导出文件：均位于测试临时目录，验证完成后由测试清理

## 输入与工具

- 源视频：临时生成的 6 秒测试视频，文件名包含 Unicode 字符
- 转写：严格 timed JSON，包含 3 个词，时间范围覆盖保留区间和删除区间
- ffmpeg：通过 Windows PATH 发现
- ffprobe：通过 Windows PATH 发现

## 过程结果

1. 使用真实 ffmpeg 生成 320x240、6 秒、H.264/AAC 源视频。
2. 使用 `ImportProject` 导入 Unicode 路径视频和 timed JSON，项目 revision 为 `1`。
3. 提交 `transcript.edit_word`，将 `after` 修改为“已修订”，revision 增加到 `2`。
4. 提交 `clip.ripple_delete_range`，删除源区间 `[2,000,000, 3,000,000)` 微秒，revision 增加到 `3`。
5. Project summary 验证 timeline 总时长为 `5,000,000` 微秒。
6. 使用 revision `3` 请求真实预览，返回内容通过 PNG 解码校验。
7. 使用 revision `3` 创建真实导出任务，任务完成并生成 artifact。
8. 使用 ffprobe 读取导出文件时长，结果在 `4.8–5.2` 秒范围内。
9. 关闭持久化 Service 后重新打开项目，revision 保持为 `3`，clip 数量为 `2`，修订文字“已修订”保持存在。

## 结果

- 真实媒体导入：通过
- Unicode 路径：通过
- 词修订：通过
- Ripple 删除：通过
- 真实 PNG 预览：通过
- 真实 H.264/AAC MP4 导出：通过
- 导出时长：通过
- 关闭重开持久化：通过

## 限制

本次验证调用的是 Wails Service 的真实 Go 入口和真实媒体工具，没有通过浏览器 fixture 或 fake runner 替代媒体处理；但没有自动化操作 Windows 文件选择器和 WebView2 窗口中的鼠标点击。因此系统文件选择器到前端按钮的人工 GUI 操作仍需单独确认。
