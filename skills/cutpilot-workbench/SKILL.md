---
name: cutpilot-workbench
description: 打开或恢复本地 CutPilot 视频工作台，在当前 Codex 工程中查看项目状态，并通过结构化工具修改场景、字幕、图层与渲染输出。用户提出“打开工作台”“打开剪辑项目”，或需要检查和调整视频工程时使用。
---

# CutPilot 视频工作台

使用 CutPilot 界面和结构化 MCP 工具；不要直接修改生成的合成 HTML。

## 打开工程

1. 解析用户指定的视频工程目录为绝对路径。打开已有工程前，确认目录含 `visualhyper.project.json` 或受支持的 artifact 工程文件；不得为打开界面而创建占位项目。
2. 调用 `open_visualhyper_web_panel` 并读取返回的本地地址。
3. 在宿主提供的内置浏览器打开该地址，确认显示 CutPilot 视频工作台。
4. 只报告实际返回的工程路径与打开结果；不要声称未执行的导入、预览或渲染已成功。

## 修改项目

- 修改前调用 `get_visualhyper_project`，读取当前 revision 和内容。
- 通过 `apply_visualhyper_operations` 提交结构化修改，并包含当前 `baseRevision`。
- 遇到 revision conflict 时重新读取并基于最新状态调整，不能覆盖其他改动。
- 使用项目资源查询工具发现素材；不得臆造资产路径。
- 不通过 MCP Base64 传输大体积本地媒体。

## 当前边界

- CutPilot 当前处于迁移阶段；有源码的模块不代表已接入 Go 桌面客户端。
- 不宣称平面 MP4 可恢复原图层，也不宣称未验证的工程格式或导出能力已完成。
- `visualhyper.project.json`、MCP 工具名和外部工程字段是兼容协议标识；保留这些字段不表示产品界面使用上游品牌。
