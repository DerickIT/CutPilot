# CutPilot UI 设计系统 v0.5

## 设计目标

Apple-inspired，但不照搬 macOS 系统控件。目标是一个易于使用的 Windows AI 视频创作桌面软件，强调清晰、克制、可预测、透明的执行过程。建议默认浅色模式，夜间模式未来通过 tokens 延伸。

## 基础 Token（参照 prototype.html）

| Token | 值 | 用途 |
| --- | --- | --- |
| `color.bg` | `#F5F6FA` | 主内容区背景 |
| `color.surface` | `#FFFFFF` | 卡片 / 弹窗 |
| `color.surfaceMuted` | `#F8F9FC` | 次级面板 |
| `color.text` | `#191B2E` | 主要文字 |
| `color.muted` | `#7B8094` | 说明文字 |
| `color.border` | `#E8EAF2` | 边框 |
| `color.primary` | `#7256EF` | 操作、选中态 |
| `color.secondary` | `#3978F6` | 进度渐变辅助 |
| `color.success` | `#169C73` | 完成 |
| `color.warning` | `#D38C25` | 可恢复异常 |
| `color.error` | `#D95C63` | 失败 |
| `radius.control` | `10~11px` | 输入、按钮 |
| `radius.card` | `16px` | 卡片 |
| `radius.modal` | `21px` | 弹窗 |
| `space.base` | `4px` | 使用 4 / 8 / 12 / 16 / 24 / 32 单位 |
| `shell.sidebar` | `232px` | 一级导航 |
| `shell.topbar` | `66px` | 顶部上下文栏 |
| `content.paddingX` | `40px` | 页面内容 |
| `content.paddingY` | `31px` | 页面内容 |

## 字体与排版

- `Inter, -apple-system, BlinkMacSystemFont, Segoe UI, PingFang SC, Microsoft YaHei, sans-serif`。
- H1：28px / 700~780；H2：20~22px / 700；卡片标题：14~16px / 700；正文：12~14px；辅助文本：11~12px。
- 中文界面优先可读性，允许适度放大至系统 125% 缩放，不裁切重要文案。
- 不要把图片中 AI 生成的不可复制字体视为字体来源。产品使用系统字体或经过授权的产品字体。

## 布局

- 目标截图尺寸：1512 × 982。最低目标内容宽度建议 1120，低于该宽度时主列可改上下堆叠。
- 左侧导航固定 232px，右侧主内容可滚动。
- 首页三列卡片；工作台和执行页双列布局；设置页双列卡片。
- 页面最大主内容宽度建议 `min(100%, 1360px)`；不要出现超宽文本段落。
- 所有页面使用统一 `AppShell`, `Sidebar`, `Topbar`, `Card`, `StatusChip`, `SectionHeader`, `PrimaryButton`。

## 状态设计

- `idle`：正常可操作。
- `loading`：局部骨架、Spinner，按钮禁用重复提交。
- `success`：绿色图标加可读状态文字。
- `warning`：琥珀色，有恢复指令。
- `error`：红色，保留错误码和解决动作。
- `disabled`：解释禁用原因，不要只有灰色按钮。
- `empty`：清楚的下一步行动。
- `interrupted`：显示缓存可复用情况和「继续执行」。

## 动效 / 可访问性

- 页面与面板入场 120~180ms，ease-out；不要让 UI 动画影响高负载的视频渲染。
- 支持 `prefers-reduced-motion`。
- Tab / Shift+Tab 可操作全部控件，焦点环 ≥2px；Esc 关闭弹窗但不取消后台任务。
- 表单必须有可见 Label；错误用文字解释，不只靠颜色。
- 浅色文字对比度需满足 WCAG AA；特别注意 11px 说明文字在小屏上的对比度。
- 进度含可读文本、百分比或明确的「计算中」，不得伪造数字。

## 素材与视频

- 视频缩略图用本地项目生成的实际帧，不在真实 UI 中使用 mock 人物。
- 风格卡展示真实模板生成的缩略图并标注 `template_id`。
- 播放器要有原视频/导出视频身份标识，且提供原生/系统播放器回退。
