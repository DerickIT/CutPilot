# Kanvis Studio 时间线剪映对齐规格书

> Spec 版本: v1.1（评审修订版）
> 创建日期: 2026-08-01（v1.0）/ 2026-08-01（v1.1 代码审计修订）
> 方法论: g-stack /spec 五阶段工作流
> 影响组件: `ArtifactTimeline.tsx`, `EditorShell.tsx`, `keyboard-shortcuts.ts`, `styles.css`, `store.ts`, `ArtifactInspector.tsx`
> 预计工作量: 4-4.5 天（分 4 个里程碑）

## v1.1 修订记录（基于实际代码逐行审计）

v1.0 经逐行代码验证后有 10 处事实性修正，修订要点：

| # | v1.0 的说法 | 代码实际 | 修订动作 |
|---|------------|---------|---------|
| 1 | "播放头拖动 + 点击定位 ✅ 可用" | 只有标尺点击定位；播放头 CSS 为 `pointer-events: none`，**拖拽完全不存在** | G5 升级为"从零实现拖拽"，进里程碑 1 |
| 2 | "Ctrl+Z/Y 快捷键没接到时间线全局" | Ctrl+Z/Y **已接线**（`keyboard-shortcuts.ts` L48-49 → `EditorShell.tsx` L240-247） | 删除该任务，替换为真正的 bug：快捷键双轨制 |
| 3 | 未提及 | **Ctrl+B / Delete 被 EditorShell 和 ArtifactTimeline 两个 window keydown 双重绑定，按一次触发两次** | 新增里程碑 1 头号任务：快捷键单轨化重构 |
| 4 | "在 core 包 operations.ts 新增 layer.ripple-delete"（§4.3.3）与"波纹删除无需修改 core operations"（架构验证§1）自相矛盾 | 图层编辑**根本不走** operations.ts（那是 project 级 operation）；layer 走 `artifact.ts` 的 ArtifactEdit 体系 | 统一为纯前端方案 A；operations.ts 从改动清单移除 |
| 5 | "操作记录为单个 undo 步骤"（§4.3.3）与"方案A 每个前移操作产生独立 undo 步骤"（风险表）自相矛盾 | artifact 侧**无批量事务**：循环 10 次 onCommit = 按 10 次 Ctrl+Z 才能回退 | 明确接受多步 undo 妥协；单步 undo 列入"契约扩展后续工作" |
| 6 | 轨道排序"不新增字段，直接利用数组顺序"（~2h） | 契约**没有重排数组的 edit kind**（split 固定插 index+1）；ADR 0005 决策 5 明确"不暴露任意轨道增删直到有真正 track 实体" | 轨道排序移出本期，进"契约扩展后续工作" |
| 7 | 里程碑 3 任务 10"拖拽到空白自动添加轨道" | 同上，违反 ADR 0005 决策 5 | 删除该任务 |
| 8 | "J 键倒放多点加速"（P1，~2h 的一部分） | HTML `<video>` **不支持负 playbackRate**；主预览路径是 iframe（HyperFrames 桥），倒放=每帧一条 SEEK postMessage，成本被严重低估 | J 倒放降级 P2；L 正放倍速保留（video 路径直接可行，iframe 需扩桥协议） |
| 9 | "M 键添加标记点" | M 已被 `toggle-mute` 占用（keyboard-shortcuts.ts L68）；数据模型无 marker 字段 | 键位冲突标注待决策，保持 P2 |
| 10 | 测试命令 `npm test -- --grep "Timeline"` | ui 包用 **vitest**（无 `--grep` 参数，会静默跑全量）；pnpm workspace；node_modules 未安装 | 修正为 `pnpm install && pnpm --filter @visualhyper/ui test` |

另有两处隐患补充：**store.zoom（0.6-2，服务预览画布）与时间线 zoom（0.35-5，组件内 useState）是同名两套**，统一时须新增 `timelineZoom` 字段而非复用；**时间线拖拽无任何 rAF 节流**（pointermove 直接 setState 全量重渲染）、**2.8x 缩放下帧刻度全量生成约 1770 个 DOM 节点**——与 Phase 6 的 30fps 验收标准直接冲突，已补入里程碑任务。

---

## Phase 1: Why — 问题陈述

### 五个核心问题回答

| 问题 | 答案 |
|------|------|
| **Who** | 使用 Kanvis Studio 进行口播视频剪辑的内容创作者。这类用户 90% 以上有剪映/CapCut 使用经验，肌肉记忆已经形成。 |
| **What（当前）** | 时间线已有基础 move/trim/snap/右键菜单/缩放滑块/轨道控件，但布局仍是"开发者视角"——轨道头太宽且不可调、片段是纯色块无缩略图/波形、缺少框选和多选、**滚轮完全无响应**、**播放头只能点不能拖**、播放时滚动逻辑生硬、无磁性合拢、缩放中心不对。用户每操作一次都要"思考"，无法形成肌肉记忆。 |
| **What（目标）** | 用户第一次把素材拖进时间线，操作 30 秒内能说出"跟剪映差不多"。核心操作（选、拖、裁、删、缩放、播放）的肌肉记忆可以直接从剪映迁移，不需要重新学习。 |
| **Why now** | 时间线是剪辑软件的"桌面"，是用户停留时间最长的区域。目前右侧 Inspector 已完成剪映对齐（jianying-ux-gap-audit.md），时间线是最后一块体验短板。开源版本发布前必须打磨到位，否则口碑起不来。 |
| **Done 标准** | 5 名有剪映经验的用户盲测，4/5 能在无提示的情况下完成"导入→裁切→删除→调整字幕→导出"全流程，且操作时间与剪映相差不超过 20%。 |

### 不做什么（Out of Scope，避免膨胀）

以下是专业 NLE（Premiere/FCPX）的功能，**剪映也没有或不是默认**，本阶段不做：

- 关键帧动画曲线编辑器
- 多机位编辑
- 色轮/调色面板
- 复杂的音频混音器
- 时间重映射/变速曲线
- 磁力时间线的完整 FCPX 式片段连接（只做基础的波纹删除合拢）
- **轨道增删与轨道排序**（v1.1 新增：受 ADR 0005 决策 5 契约限制，见"契约扩展后续工作"章节）

---

## Phase 2: 现状审计（Current State Audit）

> v1.1：本表全部行号已经逐行复核，结论以代码为准。

### 已有功能（保留并优化）

| 功能 | 实现位置 | 状态 |
|------|---------|------|
| 标尺点击定位（仅点击，无拖拽刮擦） | `ArtifactTimeline.tsx:382-386` `seek()` | ✅ 可用，需扩展为拖拽刮擦 |
| **播放头拖拽** | 不存在（`.timeline-playhead` 为 `pointer-events: none`，styles.css L455） | ❌ **完全没有**，见 G5 |
| 片段 move/trim-start/trim-end 拖拽 | `ArtifactTimeline.tsx:387-406` + 全局 pointermove L226-286 | ✅ 可用（无 rAF 节流） |
| 吸附（Alt 关闭，半秒粒度） | `snapFrame()` L40-44 | ✅ 可用 |
| 右键菜单（图层: 分割/删除/锁定；字幕: 分割/删除/编辑） | `openContextMenu()` L119-123，渲染 L625-638 | ✅ 基础可用，菜单太少 |
| 缩放滑块 + ± 按钮 + 适配 | `ArtifactTimeline.tsx:589-592` | ✅ 可用（组件内 useState） |
| 轨道头 mute/hide/solo/lock | `renderTrackControls()` L453-549 | ✅ 可用 |
| 字幕双击编辑 + 自动保存 | `startCaptionEdit()` L176-181（Enter/blur/点外部三触发，无 debounce） | ✅ 可用 |
| 播放头自动跟随滚动 | L350-362 | ⚠️ 逻辑生硬（边缘 10%/90% 触发，且播放中手动滚动会被拽回） |
| 轨道高度三档切换（紧凑/标准/宽松） | L97-100, L593（28/36/48px） | ✅ 可用 |
| 紧凑/展开双模式 | L97, L594 | ✅ 可用 |
| **撤销重做 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y** | `keyboard-shortcuts.ts` L48-49 → `EditorShell.tsx` L199-247（先试 artifact 级 undo，回退 store.undo） | ✅ **已接线**（v1.0 误判） |
| 快捷键（Ctrl+B 分割/Delete/方向键） | ⚠️ **双轨制**：EditorShell 全局层 + ArtifactTimeline L288-338 本地层，Ctrl+B/Delete **双触发** | 🐛 **bug，里程碑 1 必修** |
| 帧级刻度（缩放到 2.8x 显示帧刻度） | L213-223 | ⚠️ 可用但 60s@30fps 生成约 1770 个 DOM 节点 |
| 滚轮缩放 | 不存在（时间线无任何 wheel 处理） | ❌ 见 G1 |
| 波纹删除 | `rippleDelete()` L343-347 只调 onDelete，**是 stub** | ❌ 见 G3 |

### 差距清单（按优先级排序）

| ID | 差距 | 剪映行为 | 当前 Kanvis | 优先级 |
|----|------|---------|------------|--------|
| G0 | 快捷键双轨制双触发 | —（这是 bug 不是差距） | Ctrl+B/Delete 按一次执行两次；duplicate-clip/select-all 派发后无人接收 | **P0（bug）** |
| G1 | 滚轮缩放 | Ctrl+滚轮以**鼠标位置**为中心缩放；Shift+滚轮横向滚动 | 无滚轮支持，按钮缩放以播放头为中心 | **P0** |
| G2 | 框选多选 | 拖拽空白区域画矩形选多个片段 | 仅单选 | **P0** |
| G3 | 真正的波纹删除 | 删除后后面所有片段自动前移合拢无空隙 | 删除后留空隙（rippleDelete 是 stub） | **P0** |
| G4 | 片段视觉 | 视频显示缩略图条带，音频显示波形，字幕显示文字 | 纯色块 + 名称文字（音频仅有与数据无关的 CSS 竖条纹） | **P0** |
| G5 | 播放头拖拽手柄 | 播放头顶部有可拖拽手柄，标尺上按住可连续刮擦 | 播放头是 `pointer-events: none` 的细线，**完全不可拖** | **P0** |
| G6 | 吸附提示线 | 拖拽时对齐到其他片段边缘/播放头，显示竖线提示 | 只有数值吸附，无视觉提示线 | **P1** |
| G7 | 时间轴高度可拖拽 | 时间线整体高度可上下拖拽调整 | 固定 260px（styles.css L385） | **P1** |
| ~~G8~~ | ~~轨道排序拖拽~~ | 轨道头可上下拖拽重排顺序 | 契约无 track 实体、无 reorder edit kind | **移出本期**（契约扩展） |
| G9 | J/K/L 播放控制 | J 倒放、K 暂停、L 正放多点加速 | 只有空格播放/暂停 | **P1（L/K 做，J 降级 P2）** |
| G10 | 中键/空格拖拽平移 | 按住中键或 H 键后拖拽平移时间线 | 只能拖动滚动条 | **P1** |
| G11 | 多选批量操作 | 选中多片段后可批量删除/移动/静音 | 单选 only | **P1** |
| G12 | 拖拽时的幽灵预览 | 拖拽片段时半透明副本跟随鼠标 | 无预览，只能拖动 | **P1** |
| G13 | 时间码点击输入 | 点击时间码可直接输入数字跳转 | 时间码只读 | **P1** |
| G14 | 缩放中心智能切换 | 根据 zoom 级别自动切换刻度密度（帧→0.5s→1s→5s→10s） | tickSeconds 有基础逻辑但刻度样式太弱 | **P1** |
| G15 | 轨道折叠分组 | 视频/音频/字幕分组显示，可整组折叠 | 紧凑模式已按 kind 分 4 条泳道 | **P2** |
| G16 | 标记点（Marker） | M 键添加标记，标记点在标尺上显示 | 无标记字段；**M 键已被 toggle-mute 占用** | **P2（键位待决策）** |
| G17 | 数值拖拽 scrubber | 属性面板数值可左右拖拽改变 | 差距审计已列为 P1（Inspector 侧） | **P2** |
| G18 | 跨轨吸附 | 不同轨道间的片段边缘也互相对齐 | 只吸附到半秒网格 | **P2** |
| G19 | 片段锁定视觉 | 锁定片段显示锁图标 + 斜纹 + 不可拖拽 | 只有 locked class，无视觉斜纹 | **P2** |
| G20 | 片段过渡图标 | 片段之间有过渡时显示小方块图标 | 数据模型仅有图层入/出转场（transitionIn/Out），无片段间转场实体 | **P2（契约扩展）** |
| G21 | hover 时预览帧 | 鼠标在标尺或片段上 hover 时预览画面跳到该帧 | 无（iframe 桥需新增 SEEK 节流消息） | **P2** |
| G22 | 触控板双指缩放 | pinch 手势缩放时间轴 | 无 | **P3** |

---

## Phase 3: 用户没提到但必须做的"隐形"体验细节

这些是剪映用户用的时候不会特意说"好"，但缺了就会感觉"不对劲"的地方：

| ID | 细节 | 为什么重要 |
|----|------|----------|
| H1 | **缩放中心跟鼠标**：滚轮缩放时鼠标在哪个时间点，那个点就留在原位（类似 Google Maps 缩放体验） | 这是所有专业时间线的标准行为。如果缩放中心在播放头，用户要反复缩放+拖动才能看到目标区域，会非常烦躁 |
| H2 | **拖拽时的时间码 tooltip**：trim 或 move 片段时，鼠标旁边显示当前起止时间码 | 用户需要精确对齐到某一秒时不用盯着顶部时间码 |
| H3 | **trim 手柄 hover 区域**：片段边缘 8px 范围内鼠标变成 `ew-resize`，而不是当前 CSS 的 7px 透明手柄 | 剪映的 trim 判定区域比视觉宽，让"裁边"这个操作很容易命中；当前 7px 且透明，偏窄 |
| H4 | **点击空白处取消选择**：点轨道空白区域取消所有选中 | 现在点击空白区域没有反应，用户需要按 Esc 或点其他片段才能取消选中 |
| H5 | **空格键停止后回到起点？不**：剪映默认是"播放-暂停"模式（停在哪就在哪），不是 PR 的"回到上次起点"模式 | 不要做 PR 式的回到起点，那是老 NLE 的肌肉记忆，剪映用户预期的是停在哪就在哪 |
| H6 | **轨道头最小宽度保护**：轨道头拖拽缩小到 80px 就不能再小，防止缩到看不见文字 | 防止用户把 UI 拖坏 |
| H7 | **片段最小宽度 12px + 内容自适应**：时长太短的片段文字自动隐藏只留颜色条 | 防止极短片段上文字溢出（当前已有 `clipWidth = Math.max(12, ...)` 保护，保留） |
| H8 | **右键菜单在视口边缘时自动翻转**：右键靠近屏幕右侧/底部时菜单向左侧/上方展开 | 否则菜单会被浏览器窗口截断 |
| H9 | **播放中开始拖拽 → 自动暂停后执行**（v1.1 修订） | v1.0 写"播放时拖拽操作自动忽略"——忽略用户意图比暂停更糟。剪映语义：播放中拖动片段/播放头时先自动暂停，再正常执行操作。防误操作且不打断意图 |
| H10 | **Ctrl+Z / Ctrl+Y 撤销重做**：已全局接线（EditorShell），无需新增 | v1.1 修正：真正的问题是 Ctrl+B/Delete 双触发，见 G0 |
| H11 | **时间线背景网格动态密度**：随着缩放，背景竖线网格自动变密/变疏，永远保持大约 120px 间隔 | 给用户视觉上的"速度感"，知道自己在什么缩放级别 |
| H12 | **选中片段时轨道头高亮**：选中某片段时，它所在轨道的轨道头也高亮一下 | 帮助用户定位"我选的片段在哪条轨" |
| H13 | **紧凑模式轨道标签自动省略**：compact 模式下轨道名过长时用省略号，hover tooltip 显示全名 | 防止轨道名撑坏布局 |
| ~~H14~~ | ~~拖拽到空白区域自动添加轨道~~ | **v1.1 删除**：ADR 0005 决策 5 明确"不暴露任意轨道增删直到 Artifact 契约有真正的 track 实体" |
| H15 | **拖拽/框选到视口边缘自动滚动**（v1.1 新增） | 拖片段或画框选到时间线左右边缘 20px 内时，时间线按距离比例自动横向滚动（越快越靠近边缘滚得越快）。剪映/PR/AE 标准行为，长素材下没有它拖拽就是残废 |
| H16 | **Shift+滚轮横向滚动**（v1.1 新增） | 剪映默认：滚轮=垂直滚动，Shift+滚轮=水平滚动，Ctrl+滚轮=缩放。成本极低（原生滚轮转 scrollLeft），和 G1 同一个 wheel 处理器里做 |
| H17 | **播放中手动滚动后暂停自动跟随**（v1.1 新增） | 当前跟随逻辑（L350-362）在播放中用户手动浏览时会把滚动拽回播放头，打断浏览。剪映行为：播放中用户手动平移 → 跟随让位；停止后重新播放 → 恢复跟随 |
| H18 | **Esc 优先级链**（v1.1 新增） | Esc 按以下顺序只触发一层：时间码输入框 > 字幕编辑 > 框选进行中 > 右键菜单 > 清空多选 > 清空单选。避免一键连爆多层状态 |

---

## Phase 4: 详细设计

### 4.1 布局重构

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  ◀ ▶  │  00:00:30:15  │  分割 ✂  删除 🗑  波纹删除  │  - ═══════ + ⤢   │  ⤢  ↕  │
│ (撤销重做)  (时间码可点击输入)    (工具栏)            (缩放滑块+适配)    (高度/宽度拖拽)
├────────┬────────────────────────────────────────────────────────────────────┤
│        │ ┃0s     5s    10s    15s    20s    25s    30s┃ ← 标尺（带帧刻度）
│  字幕  │ ┃  ▼         ▼                  ▼            ┃
│        │ ┃───字幕1────├───字幕2──┘     └─字幕3────┨   ┃
├────────┼────────────────────────────────────────────────────────────────────┤
│        │ ┃███▌▐███▌▐███▌▐███▌▐███▌▐███▌▐███▌▐███▌    ┃ ← 视频缩略图条带
│  视频1 │ ┃╔════════════════════════╗                  ┃
│  👁🔒S │ ┃║     场景01 · 12.3s    ║   (空隙)          ┃
│        │ ┃╚════════════════════════╝                  ┃
├────────┼────────────────────────────────────────────────────────────────────┤
│        │ ┃░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░         ┃ ← 音频波形
│  旁白  │ ┃╔══════════════════════════════════╗         ┃
│  🔊🔒S │ ┃║         旁白_01.wav · 18s        ║         ┃
│        │ ┃╚══════════════════════════════════╝         ┃
└────────┴────────────────────────────────────────────────────────────────────┘
      ↑                                          ↑
  轨道头宽度可拖拽(最小80px)           底部水平滚动条（自动隐藏）
```

**关键布局参数：**

- 时间线整体高度：默认 280px（当前固定 260px，styles.css L385），可拖拽区间 180px ~ 500px
- 轨道头宽度：展开模式 180px（当前 220px 太宽），紧凑模式 72px（保持），可拖拽 80px ~ 240px
- 标尺高度：32px（当前 28px 略小），播放头顶部手柄突出标尺 4px
- 标准轨道高度：38px（当前 36px），紧凑 28px，宽松 48px
- 轨道头与内容区之间有 1px 分隔线，拖拽分隔线可调整宽度
- 时间线顶部边框与预览区之间有 4px 拖拽条（鼠标移上去显示 ↕ 光标）

### 4.2 片段视觉升级

**视频片段（Video Clip）：**

- 背景：CSS 线性渐变模拟缩略图条带（因为真实缩略图需要渲染端支持，先用 CSS 生成 5 段交替明暗的色块模拟）
- 左侧 3px 竖条：当前视频品牌色（#5d95ff，保持现有蓝色系）
- 名称文字：白色 11px，左上角，超出截断
- 时长标签：右下角 9px 半透明白色
- 选中状态：外层 2px #25d7b8 边框 + 发光阴影
- 锁定状态：上层叠加斜纹 `repeating-linear-gradient(45deg, ...)` + 右下角锁图标
- trim 手柄：左右各 8px 区域，hover 时显示蓝色竖条，光标 ew-resize

**音频片段（Audio Clip）：**

- 背景：紫色系 + CSS 竖线模拟波形（当前 `repeating-linear-gradient` 等距竖条纹与音频数据无关，优化为高度随机分布的竖线，视觉上更像真实波形）
- 左侧 3px 竖条：紫色 #ad67ff
- 波形：40 条竖线，高度在 30%-80% 之间随机分布，模拟真实音频波形密度
- 静音时波形变灰 + 斜线叠加

**字幕片段（Caption Clip）：**

- 背景：青绿色系 #25d7b8 半透明，保持现有
- 显示字幕文字内容（已有，优化字体大小和截断）
- 选中时边框加粗到 2px

**拖拽预览（Ghost Preview）：**

- 拖拽时原位置保留半透明占位（opacity: 0.4）
- 鼠标位置跟随一个 0.7 透明度的副本
- 吸附到目标位置时显示 2px 粗的竖线提示（#25d7b8，从轨道顶到底）

### 4.3 交互范式对齐

#### 4.3.0 快捷键单轨化重构（P0，bug 修复，最优先）

**现状问题**：`EditorShell.tsx` L233-337 的 window keydown 与 `ArtifactTimeline.tsx` L288-338 的 window keydown 并存，Ctrl+B/Delete 双触发（按一次分割/删除两次），且 `duplicate-clip`/`select-all` action 派发后无人接收（死快捷键）。

**目标架构**：

```
键盘事件
  └─ EditorShell window keydown（唯一入口）
       └─ editorShortcutAction()（keyboard-shortcuts.ts，唯一映射表）
            ├─ 全局动作：undo/redo/播放/seek/面板 → EditorShell 直接处理
            └─ 时间线动作：split/delete/ripple/zoom/select-all →
                 kanvis:shortcut CustomEvent（已有机制，扩展 action 集）
                      └─ ArtifactTimeline 统一接收执行
```

规则：

1. **删除** `timelineShortcutAction()`（L72-84）和时间线本地 keydown（L288-338），映射合并进 `editorShortcutAction()`
2. `kanvis:shortcut` 事件负载从 action 字符串升级为 `{ action, payload? }`，接收方单一化
3. **输入焦点守卫**：`event.target` 为 input/textarea/contenteditable 时，带 Ctrl/Cmd 修饰键的组合放行，单字母（J/K/L/S/H/M/V/C/F/Tab）与空格一律不触发——否则字幕编辑和时间码输入时打字会炸
4. 重构后验收：按一次 Ctrl+B 只分割一次；按一次 Delete 只删除一次

#### 4.3.1 滚轮缩放 + 横向滚动（P0）

```
事件: wheel 事件在 .artifact-track-scroll 上（{ passive: false }）
分支:
  - event.ctrlKey || event.metaKey（Mac 双指 pinch 会触发 ctrlKey=true）→ 缩放
  - event.shiftKey → 横向滚动（scrollLeft += deltaY）
  - 否则 → 原生垂直滚动，不干预
缩放行为:
  1. 阻止默认滚动（preventDefault）
  2. 计算鼠标相对于滚动视口的 X 位置
  3. 计算鼠标下对应的时间点（保持该点在视口中的像素位置不变）
  4. deltaY > 0 → zoom out（zoom / 1.15），deltaY < 0 → zoom in（zoom * 1.15）
  5. zoom 钳位在 [MIN_ZOOM(0.35), MAX_ZOOM(5)]
  6. 调整 scrollLeft 使鼠标下的时间点保持原位
  7. rAF 合并高频 wheel 事件（触控板 pinch 事件流极密）
```

#### 4.3.2 框选（Marquee Select）（P0）

```
状态机:
  IDLE → DRAGGING_MARQUEE: pointerdown 在空白区域（非 clip、非 handle、非 playhead、非标尺）
  DRAGGING_MARQUEE → IDLE: pointerup

视觉:
  - 拖拽过程中显示 1px 虚线矩形，填充 rgba(37,215,184,0.08)
  - 矩形覆盖到的片段和字幕全部设为选中（相交判定，非全包判定）
  - 按住 Shift 拖动：添加到已选（不清除之前的选择）
  - 不按修饰键：替换选择
  - Ctrl/Cmd 点击单个片段：toggle 选中状态
  - Shift 点击两个片段：连续选中中间所有片段（同轨道按时间序）
  - 框选到视口左右边缘 20px 内：自动横向滚动（H15）

数据结构:
  selectedLayerIds: Set<string>（替代单个 selectedLayerId）
  selectedCaptionIds: Set<string>
  右键菜单和批量操作基于这两个 Set
```

#### 4.3.3 波纹删除（Ripple Delete）（P0）

**v1.1 架构修正**：图层编辑走 `artifact.ts` 的 ArtifactEdit 体系（parameter/layer/split-layer/delete-layer），**不走** operations.ts（project 级）。v1.0 中"在 operations.ts 新增 layer.ripple-delete"的说法作废。

**本阶段实现（方案 A，纯前端）**：

```
1. 找到被删除片段的起止帧，duration = 被删片段.durationFrames
2. 删除该片段（onDelete，1 次提交）
3. 所有 startFrame > 被删片段起点 的未删除图层（跨轨道全局前移，与剪映波纹删除
   语义一致——剪映波纹删除本就作用于所有轨道），startFrame -= duration，
   循环调用 onCommit（每层 1 次提交）
4. 提交前校验每层 allowedEdits 包含 startFrame，不满足的图层跳过，
   结束后 toast 提示"N 个片段已前移，M 个因权限跳过"
5. 播放头如果在被删片段之后，也前移对应时长
6. 锁定图层跳过不前移
```

**已知妥协（写入验收标准，不隐瞒）**：
- 每层前移 = 1 次独立提交 = 1 步 undo。删 1 个片段前移 8 层 = 按 9 次 Ctrl+Z 全部回退。
  单步 undo 需要 artifact 契约新增批量 edit kind，见"契约扩展后续工作"。
- 字幕联动前移（project.captions 走 caption.updateTiming 批量 operations，天然单步 undo）
  价值高成本低，列入里程碑 2 任务；但图层与字幕分属两侧 undo 栈，复合 undo 同样待契约扩展。

#### 4.3.4 播放头拖拽 + 标尺刮擦（P0，从零实现）

```
- 播放头容器宽度：12px（比竖线宽，方便命中），移除 pointer-events: none
- 顶部手柄：标尺上方突出一个 12x12 的半圆/三角形，填充 #ff6b6b（红色）
- pointerdown 在播放头区域时：进入拖拽模式，竖线加粗到 2px + 红色
- 标尺 pointerdown + 移动：连续刮擦（scrub），不只单击跳转
  （现有 seek() 只响应 onPointerDown 单击，扩展为 down 后立即 seek + move 持续 seek）
- 拖拽/刮擦过程中实时更新 playhead 位置
- 拖拽开始时如果正在播放：自动暂停（H9）
```

#### 4.3.5 吸附视觉提示线（P1）

```
在 move/trim 拖拽过程中：
1. 收集所有吸附参考点（抽取为纯函数 collectSnapPoints，可单测）：
   - 所有片段的起点和终点
   - 播放头位置
   - 0 点和总时长末尾
   - 当前拖拽片段自己的起点/终点（排除）
2. 拖拽过程中，计算当前最近的参考点距离
3. 如果距离 < 8px（像素阈值，与缩放无关），自动吸附到该点
4. 吸附时在该参考点位置绘制一条 2px 粗的竖线（#25d7b8），贯穿所有轨道高度
5. 同时显示一个小时间码 tooltip 在参考点上方
6. Alt 键按住时临时禁用（沿用现有 snapFrame 的 altKey 逻辑）
```

#### 4.3.6 J/K/L 播放控制（P1，v1.1 重分级）

```
- K: 暂停（同空格）→ P1
- L: 正向播放，按一次 1x，再按 2x，再按 4x，再按 8x，再按回 1x → P1
  实现分两条预览路径：
  a) <video> 回退路径：直接设置 playbackRate，浏览器原生支持
  b) iframe（HyperFrames）路径：扩展预览桥协议新增 KANVIS_PREVIEW_SET_RATE 消息
     + UI 侧 rAF 播放头 tick 乘以速率系数（ArtifactCanvas.tsx L179-194）
- J: 倒放 → 降级 P2。原因：HTML <video> 忽略负 playbackRate，只能 setInterval
  逐帧回退 currentFrame（音频须静音）；iframe 路径倒放=每帧一条 SEEK postMessage，
  平滑度差。P2 先实现"J = 按住逐帧后退"（等价 K+← 连打）
- K+L / K+J: 慢放 0.2x → 跟随 L 的桥协议，P2
- 倍速状态在时间线工具栏显示（如 "2x ▶"），空格或 K 复位 1x
```

#### 4.3.7 时间线高度拖拽（P1）

```
- 时间线顶部边框 4px 区域是拖拽条
- 鼠标 hover 时显示 ↕ 光标
- 拖拽时实时更新时间线高度（改 grid-template-rows，当前固定 260px）
- 松开后高度持久化到 localStorage（key: visualhyper-timeline-height）
- 轨道头宽度拖拽同理，分隔线 4px 区域，↔ 光标
  （key: visualhyper-track-header-width；展开/紧凑模式各自记忆）
```

#### 4.3.8 平移工具（Hand Tool）（P1）

```
- 按住空格键或 H 键时，光标变成 ✋（grab）
  注意：空格在输入焦点守卫下不冲突（守卫只在 input/textarea 聚焦时禁用单键）
- 此时在时间线上拖拽 = 滚动时间线（scrollBy 跟随鼠标移动）
- 松开空格/H 恢复正常模式
- 鼠标中键按下也触发平移（剪映、PR、AE 都是这个逻辑）
- 与框选的冲突判定优先级：中键 / 空格按住 / H 按住 → 平移；否则 → 框选
```

#### 4.3.9 时间码输入（P1）

```
- 顶部时间码区域 hover 时显示边框提示"可编辑"
- 点击后变成输入框，选中所有内容
- 解析器抽取为纯函数 parseTimecodeInput(input, fps)，可单测。支持格式：
  - "30" → 跳转到 30 秒
  - "1:30" → 1分30秒
  - "120f" → 120帧（按当前 canvas.fps 换算）
  - "00:01:05:10" → 时:分:秒:帧
  - "1:05:12" → 分:秒:帧（与现有 m:ss:FF 显示格式对齐）
- 按 Enter 跳转，Esc 取消（Esc 优先级链第一层，H18）
- 输入过程中不实时跳转，确认后才跳
```

#### 4.3.10 拖拽性能地基（P0，v1.1 新增）

当前 pointermove 每次事件直接 `setDraft`/`setCaptionTimingDraft`（L245-260），全量重渲染整个轨道区。本阶段所有新交互（框选/幽灵预览/吸附线/自动滚动）都建立在拖拽之上，必须先打地基：

1. pointermove → 数据写入 ref，rAF 回调里统一 setState（每帧最多 1 次渲染）
2. 拖拽中的片段用 CSS transform 位移，结束才写回 startFrame（避免整行重排）
3. 帧刻度改为 CSS repeating-linear-gradient 背景绘制（当前 2.8x 缩放下 60s@30fps
   生成约 1770 个 DOM 节点，缩放时全量重建是 Phase 6 性能验收的最大风险）
4. 框选矩形、吸附提示线、幽灵副本均为 transform/opacity 动画，不触发 layout

### 4.4 快捷键体系（剪映默认映射，v1.1 修正版）

> 全部走 4.3.0 的单轨架构。单字母键受输入焦点守卫约束。

| 快捷键 | 功能 | 备注 |
|--------|------|------|
| `Space` | 播放/暂停 | ✅ 已有（H5：停在哪就在哪） |
| `←` / `→` | 逐帧后退/前进 | ✅ 已有（双轨统一后只触发一次） |
| `Shift + ←/→` | 逐秒前进/后退 | ✅ 已有 |
| `J` | 倒放 | **P2**（v1.1 降级，先做按住逐帧后退） |
| `K` | 暂停 | 新增（P1） |
| `L` | 正放多点加速（1x/2x/4x/8x 循环） | 新增（P1，iframe 桥协议需扩展） |
| `Ctrl/Cmd + B` | 在播放头处分割选中片段 | ✅ 已有，**修双触发** |
| `Delete` / `Backspace` | 删除选中片段（支持多选批量） | ✅ 已有，**修双触发** |
| `Shift + Delete` | 波纹删除 | ✅ 已绑定（stub → 真实现） |
| `Ctrl/Cmd + Z` | 撤销 | ✅ **已接线**（v1.0 误判） |
| `Ctrl/Cmd + Shift + Z` / `Ctrl/Cmd + Y` | 重做 | ✅ **已接线**（v1.0 误判） |
| `+` / `=` | 放大时间轴 | 新增（以播放头为中心） |
| `-` | 缩小时间轴 | 新增 |
| `Ctrl/Cmd + 0` | 适配整个时间轴（显示全部） | 新增（同现有适配按钮） |
| `M` | ~~添加标记点~~ | **P2 且键位冲突**：M 当前是 toggle-mute，标记点键位待决策（备选：Shift+M 标记 / M 改标记、静音改 Ctrl+M） |
| `Ctrl/Cmd + A` | 全选所有片段 | 新增（P1，接到多选 Set） |
| `Ctrl/Cmd + D` | 取消全选 | 新增（P1） |
| `S` | 切换吸附开关 | 新增（状态在工具栏显示） |
| `H` | 临时切换平移工具（按住） | 新增（P1） |
| `Ctrl/Cmd + C` / `V` | 复制/粘贴片段 | P2 阶段（注意 V/C 单键当前已有映射，组合键不冲突） |

### 4.5 状态管理变更（store.ts，v1.1 修正版）

```typescript
// 新增状态
interface EditorState {
  // ... 现有状态
  timelineZoom: number;                // 新增（默认 1，范围 0.35-5）
                                       // ⚠ 不复用现有 zoom 字段——那是预览画布的
                                       // 0.6-2 缩放，语义不同（store.ts L102/L180）
  selectedLayerIds: Set<string>;      // 替代 selectedLayerId
  selectedCaptionIds: Set<string>;    // 新增
  snapEnabled: boolean;                // 新增（默认 true）
  timelineHeight: number;              // 新增（默认 280，持久化）
  trackHeaderWidth: number;            // 新增（展开模式默认 180）
  isHandToolActive: boolean;           // 新增（平移工具）
  playbackSpeed: number;               // 新增（L 倍速 1/2/4/8；J 倒放 P2 预留负值）

  // 新增 actions
  setTimelineZoom: (z: number, anchor?: { timeSec: number; viewportX: number }) => void;
  setSelectedLayers: (ids: string[], additive?: boolean) => void;
  setSelectedCaptions: (ids: string[], additive?: boolean) => void;
  clearSelection: () => void;
  toggleSnap: () => void;
  setTimelineHeight: (h: number) => void;
  setTrackHeaderWidth: (w: number) => void;
  setPlaybackSpeed: (speed: number) => void;
  rippleDeleteLayers: (ids: string[]) => Promise<{ moved: number; skipped: number }>;
}
```

**选择状态迁移路径**（v1.1 新增，明确改动点）：

- `selectedLayerId` 当前定义在 `EditorShell.tsx` L102（组件 useState，不在 store），
  经 L779 `find` 解析后传给 `ArtifactInspector`（收到单个 layer 对象）
- 迁移方案：EditorShell 改存 `selectedLayerIds: string[]`；
  `selectedLayer` computed = 数组最后一个（最近选中，剪映语义）
- **向后兼容**：`selectedLayerIds.length === 1` 时 Inspector 行为完全不变；
  `> 1` 时 Inspector 显示"已选中 N 个片段"多选状态条（不显示属性编辑）
- 字幕选择 `selectedCaptionId`（EditorShell L106）同理迁移

---

## Phase 5: 分阶段开发计划

### 里程碑 1：核心操作对齐（P0，2 天）

**目标**：让最常用的 5 个操作（缩放、选择、裁切、删除、移动）达到剪映的手感，并修掉双触发 bug、打好拖拽性能地基。

任务清单：
1. **快捷键单轨化重构**：删除时间线本地 keydown，统一进 editorShortcutAction + kanvis:shortcut 事件；修 Ctrl+B/Delete 双触发；接通死快捷键 select-all；加输入焦点守卫（~3h）
2. **拖拽性能地基**：pointermove 数据入 ref + rAF 统一渲染；拖拽中 transform 位移；帧刻度改 CSS 渐变背景（~2h）
3. **滚轮缩放**：ctrl+wheel 以鼠标为中心缩放 + Shift+wheel 横向滚动 + wheel rAF 合并（~2.5h）
4. **多选+框选**：EditorShell 选择状态迁移（selectedLayerId → selectedLayerIds），marquee 框选，Ctrl/Shift 点选，Inspector 多选占位（~4h）
5. **播放头拖拽 + 标尺刮擦**：从零实现（12px 命中区、顶部红色手柄、标尺按下连续 seek）（~2h）
6. **真正的波纹删除**：图层全局前移 + allowedEdits 校验 + 锁定跳过 + toast 汇报（~2.5h）
7. **点击空白取消选 + Esc 优先级链（H18）**（~1h）
8. **trim 手柄判定区域加大到 8px + hover 可视把手**（~0.5h）

**验证点**：
- 按一次 Ctrl+B 只分割一次（双触发回归）
- 滚轮缩放时鼠标下的时间点不漂移
- 框选能选到多个片段和字幕，Delete 能批量删除
- 波纹删除后没有空隙，权限不足的图层有 toast 说明
- 字幕编辑中按空格/J/K/L 正常输入字符（焦点守卫）
- 10 图层 50 字幕拖拽 ≥ 30fps（性能地基生效）

### 里程碑 2：视觉与布局升级（P0/P1，1 天）

**目标**：时间线看起来像一个成熟的剪辑软件。

任务清单：
1. **视频缩略图条带**：CSS 模拟缩略图渐变（~1h）
2. **音频波形优化**：随机高度竖线替代等距条纹（~0.5h）
3. **轨道头宽度可拖拽**：80px~240px + localStorage（~1.5h）
4. **时间线整体高度可拖拽**：180px~500px + localStorage 持久化（~1h）
5. **吸附视觉提示线**：collectSnapPoints 纯函数 + 对齐竖线 + tooltip（~2h）
6. **拖拽幽灵预览**：半透明副本跟随鼠标 + 原位置占位（~1.5h）
7. **时间码点击输入**：parseTimecodeInput 纯函数 + 单测（~1.5h）
8. **锁定片段斜纹视觉**（~0.5h）
9. **选中时轨道头高亮**（~0.5h）
10. **字幕联动前移**：波纹删除时 project.captions 批量 updateTiming（单 HistoryEntry，project 侧天然单步 undo）（~1.5h）

**验证点**：
- 时间线视觉不再是"开发者工具"感
- 所有拖拽操作有清晰的视觉反馈
- 高度/宽度调整后布局不抖动、刷新后保留
- 波纹删除后字幕不错位

### 里程碑 3：交互完善（P1，0.5-1 天）

**目标**：补全所有核心交互，肌肉记忆完全对齐。

任务清单：
1. **L 正放多点倍速 + K 暂停**：video 路径 playbackRate；iframe 路径新增 KANVIS_PREVIEW_SET_RATE 桥消息 + UI tick 系数；工具栏倍速指示（~2.5h）
2. **中键/空格/H 键平移工具**（~1.5h）
3. **右键菜单扩充**：添加 复制（占位禁用态）、全选、取消全选、吸附开关（~1h）
4. **时间轴刻度智能切换**：根据 zoom 级别调整刻度标签大小和密度（~1h）
5. **背景网格动态密度**（~0.5h）
6. **Ctrl+A 全选 / Ctrl+D 取消全选**（~0.5h）
7. **右键菜单边缘翻转**（~0.5h）
8. **播放中拖拽自动暂停（H9）**（~0.5h）
9. **拖拽/框选边缘自动滚动（H15）**（~1h）
10. **播放中手动滚动暂停跟随（H17）**（~0.5h）

**验证点**：
- L 连按 1x→2x→4x→8x→1x，工具栏有倍速指示
- 空格/中键拖拽能平移时间线
- 所有右键操作可用，边缘不截断
- 拖片段到右边缘时间线自动滚动

### 里程碑 4：打磨与快捷键（P2，0.5 天）

**目标**：细节到位，发布准备。

任务清单：
1. **+/- 快捷键缩放**（~0.5h）
2. **S 键切换吸附开关 + 工具栏状态指示**（~0.5h）
3. **拖拽时时间码 tooltip**（~1h）
4. **hover 预览帧（已接通完整链路）**（~1h）：ArtifactTimeline 标尺 hover → onHoverPreview(frame) → EditorShell rAF 节流 setHoverPreviewFrame + 强制暂停 → ArtifactCanvas effectiveFrame = hoverPreviewFrame ?? currentFrame → iframe/video SEEK。离开标尺 onHoverPreview(null) 恢复 currentFrame。播放头位置不受影响（剪映语义）。
5. **更新底部快捷键帮助栏**（SHORTCUT_HELP_GROUPS 同步新映射）（~0.5h）
6. **更新 jianying-ux-gap-audit.md 标记已完成项**（~0.5h）
7. **纯函数单测补齐**：parseTimecodeInput / collectSnapPoints / marqueeHitTest / 焦点守卫（~1.5h）
8. **Bug bash：测试所有边界情况 + 快捷键单触发回归**（~2h）

---

## Phase 6: 验收标准（Acceptance Criteria）

### 功能验收

- [ ] **按一次 Ctrl+B 只分割一次，按一次 Delete 只删除一次（双触发回归）**
- [ ] **字幕编辑/时间码输入聚焦时，单字母键与空格正常输入，不触发快捷键**
- [ ] Ctrl+滚轮以鼠标位置为中心缩放，缩放范围 0.35x ~ 5x
- [ ] Shift+滚轮横向滚动
- [ ] 空白处拖拽可框选多个片段和字幕
- [ ] Ctrl/Cmd+点击可切换单个选中，Shift+点击连续选
- [ ] Delete 删除选中的多个片段
- [ ] Shift+Delete 波纹删除后后面片段自动前移，无空隙；权限不足/锁定图层跳过且有 toast 说明
- [ ] 播放头可通过顶部红色手柄拖拽；标尺按住可连续刮擦
- [ ] 视频片段显示缩略图条带样式，音频显示波形
- [ ] 时间线高度可拖拽调整（180-500px），刷新后保留
- [ ] 轨道头宽度可拖拽调整（80-240px）
- [ ] 拖拽片段时显示吸附提示竖线
- [ ] 拖拽时半透明副本跟随鼠标
- [ ] L 支持多点倍速（1x/2x/4x/8x 循环），K 暂停，工具栏有倍速指示
- [ ] 中键/空格/H 可拖拽平移时间线
- [ ] 点击时间码可输入跳转（支持 4 种格式）
- [ ] Ctrl+Z/Y 撤销重做（已有，回归验证）
- [ ] 右键菜单在边缘时自动翻转
- [ ] 播放中拖拽片段自动暂停后可正常编辑
- [ ] 拖拽/框选到视口边缘自动滚动
- [ ] 播放中手动滚动后自动跟随让位，重新播放后恢复
- [ ] 锁定片段显示斜纹且不可编辑
- [ ] 已知妥协明示：波纹删除的多层前移为多步 undo（契约扩展后升级单步）

### 性能验收

- [ ] 时间线 10 个图层、50 段字幕时，拖拽帧率 ≥ 30fps（rAF 节流 + transform 位移）
- [ ] 缩放操作无明显延迟（< 16ms；帧刻度为 CSS 背景而非 DOM 节点）
- [ ] 框选 10+ 片段无卡顿
- [ ] 内存无明显泄漏（反复缩放/拖拽 50 次后内存不翻倍）

### 兼容性验收

- [ ] Windows Chrome/Edge（最新 2 版）正常
- [ ] Mac Safari/Chrome 正常（含 Cmd 修饰键、触控板 pinch → ctrlKey 缩放）
- [ ] 1280x720 最低分辨率下布局不溢出
- [ ] 1920x1080 和 2560x1440 显示正常

---

## 架构验证结论（v1.1，基于逐行代码审计）

### ✅ 可行性确认

1. **波纹删除纯前端可实现**：EditableLayer 软删除（`artifact.ts:92` deleted 标记），move/trim 经 `onCommit(layerId, patch)` props → EditorShell `commitQueue` 串行化 → `POST /api/artifact/layer`。波纹删除 = 删除 + 循环 onCommit 前移后续图层 startFrame。**不涉及 operations.ts**（v1.0 架构错位已修正）。
2. **多选改造向后兼容**：选择状态在 EditorShell（L102/L106），Inspector 消费已解析的单个 layer 对象；迁移为数组 + computed 后 Inspector 单选行为不变。
3. **P0 交互全部是纯前端 React + CSS 改动**，无需后端或 core 包修改。
4. **undo/redo 已全局接线**（keyboard-shortcuts.ts L48-49 → EditorShell L199-247，先试 artifact 级 undo 再回退 store.undo），无需新增绑定（v1.0 误判已修正）。
5. **轨道高度模式已有**：compact/standard/comfortable 三档（28/36/48px），新增自由拖拽高度即可。
6. **trackControls 结构可扩展**：TrackControlsMap 模式可复用新增 UI 状态。
7. **字幕走 project 级 operations**：`applyProjectOperations` 支持 operations 数组合并单个 HistoryEntry——字幕批量前移天然单步 undo，里程碑 2 联动成本低。

### 风险与注意事项（v1.1 更新）

| 风险 | 影响 | 缓解方案 |
|------|------|---------|
| 快捷键双轨制（现行 bug） | Ctrl+B/Delete 双触发；duplicate-clip/select-all 是死快捷键 | 里程碑 1 头号任务，单轨化重构（4.3.0），验收含单触发回归 |
| 批量 onCommit 多步 undo | 波纹删除前移 N 层 = N+1 步 undo，与剪映单步体验有差距 | 本阶段明示接受（写进验收标准）；单步 undo 列入契约扩展（artifact 批量 edit kind） |
| allowedEdits 门槛 | `artifact.ts:353-355` 拒绝未声明可编辑的 patch key，前移可能中途失败 | 提交前校验，跳过并 toast 汇总；不静默失败 |
| L 倍速依赖预览桥协议 | 主预览路径是 iframe（HyperFrames），桥消息无 rate 类 | 扩展 KANVIS_PREVIEW_SET_RATE；video 回退路径直接 playbackRate；倍速失败时降级 1x 并提示 |
| J 倒放成本被低估 | video 不支持负 playbackRate；iframe 倒放=逐帧 SEEK | 降级 P2，先实现按住逐帧后退 |
| 框选 vs 拖拽平移冲突 | 空白区域 mousedown 到底是框选还是平移？ | 判定优先级：中键/空格/H → 平移；否则 → 框选（与剪映一致） |
| CSS 模拟缩略图/波形与真实差距 | 用户可能期待真实视频帧缩略图 | 本阶段 CSS 方案达 80% 视觉效果；真实缩略图需渲染端帧缓存，后续再加 |
| zoom 状态双套 | store.zoom（0.6-2 预览画布）与时间线 useState zoom（0.35-5）同名不同义 | 新增 timelineZoom 字段入 store，迁移组件 useState；不动现有 zoom |
| 时间线高度/轨道头宽度持久化 | 用户调整后刷新丢失 | localStorage（`visualhyper-timeline-height`、`visualhyper-track-header-width`），初始化读取 |
| 单字母快捷键误触 | J/K/L/S/H 在字幕编辑/时间码输入时打字会触发 | 输入焦点守卫（4.3.0 规则 3），验收含回归用例 |
| 轨道排序/加轨 | 契约无 track 实体、无 reorder edit kind，ADR 0005 决策 5 禁止 | 移出本期，见"契约扩展后续工作" |

---

## 契约扩展后续工作（v1.1 新增章节）

以下需求真实存在但受 Artifact 契约限制，**不属于本 spec 范围**，在契约扩展后单独立项：

| 需求 | 需要的契约变更 | 解锁的内容 |
|------|--------------|-----------|
| 波纹删除单步 undo | `artifact.ts` 新增批量 edit kind（如 `layers.batch-patch`），链路：artifact schema + applyArtifactEdit + artifact-store + panel-server + mcp-server + ui/api | 删除+前移合并单步 undo；图层+字幕复合 undo |
| 轨道拖拽排序 | 同上 reorder kind + 轨道顺序表达 | G8 |
| 轨道增删、拖入空白加轨 | ADR 0005 决策 5 的前置条件：契约引入真正 track 实体 | 原 H14 |
| 片段间转场实体 | 独立 transition 对象（当前仅有图层 transitionIn/Out） | G20 过渡图标 |
| 标记点 Marker | 数据模型新增 marker 字段 + M 键位决策 | G16 |
| J 倒放 | 逐帧步进管线（video 路径 setInterval 回退 + 静音；iframe 路径批量 SEEK） | G9 完整版 |
| hover 预览帧 | 预览桥新增节流 SEEK 消息 | G21 |

---

## Open-source review（仓库 AGENTS.md 强制章节）

| 能力 | 候选方案 | 结论 | 理由 |
|------|---------|------|------|
| 拖拽/框选/缩放行库 | interact.js、dnd-kit、原生 Pointer Events | **沿用现有原生 Pointer Events 自研** | 现有拖拽已是 pointer capture 实现且与 commit 链路深度耦合；引入 dnd-kit 等于重写交互层，收益不抵成本；interact.js 维护活跃度低 |
| 时间线刻度/标尺 | react-rnd、自研 CSS | **自研 CSS（repeating-linear-gradient）** | 刻度是纯展示，CSS 背景零依赖零节点数优势 |
| 快捷键管理 | hotkeys-js、mousetrap、现有 editorShortcutAction | **扩展现有 editorShortcutAction 纯函数** | 已有单测覆盖（keyboard-shortcuts.test.ts），问题在双轨绑定而非映射能力 |
| 参考实现（行为对标） | OpenCut（开源 CapCut 替代品） | **仅作行为参考，不复制代码** | 许可证边界与代码风格差异；对标交互语义即可 |
| 波形渲染 | wavesurfer.js peaks 方案 | **本期 CSS 模拟，后续评估真实波形时参考其 peaks 解码思路** | 真实波形需音频解码（Web Audio API decodeAudioData），属后续工作 |

本里程碑**不新增任何 npm 依赖**。若里程碑实施中发现必须引入，按 AGENTS.md 流程补充许可证评估并登记 THIRD_PARTY_NOTICES.md。

---

## Kanvis 差异化保留（不盲目对齐剪映）

以下是**不做**或**做得不一样**的地方，保持 Kanvis 的 AI-first 特色：

| 功能 | 剪映做法 | Kanvis 做法 | 原因 |
|------|---------|------------|------|
| 主轨道磁力吸附 | 主轨道上片段自动吸附到前一个末尾，不能留空隙 | 允许空隙，但波纹删除合拢 | Kanvis 面向 AI 生成的分段场景，空隙代表场景切换，有意义 |
| 转场库 | 大量内置转场特效下拉选择 | 只保留最常用的 2-3 个转场（硬切/交叉溶解），其余由 AI 推荐 | Kanvis 不做特效商店，保持精简 |
| 时间线左侧工具栏 | 有选择/切割/文本/贴纸/特效/转场/滤镜/调节一排工具 | 保持现有的 AI 命令入口 + 精简工具栏 | Kanvis 是 AI 驱动，不是手动工具堆 |
| 轨道数量 | 支持无限多轨道 | 紧凑模式 4 条轨道分组（视频/字幕/特效/音频），展开模式按图层 | 口播视频很少超过 2-3 条视频轨，不需要无限轨道（且受契约限制） |
| 背景音乐库入口 | 时间线旁边就是音乐库 | 音乐通过 AI 面板或素材面板添加，不放到时间线工具栏 | 保持时间线专注于编辑 |

---

## 实施顺序建议

**不要按文件顺序做，按里程碑做，每个里程碑结束时是一个可用状态。**

1. 先做里程碑 1（P0 核心操作 + bug 修复 + 性能地基），完成后时间线就有剪映的"手感"了
2. 再做里程碑 2（视觉），完成后时间线"看起来像"剪映
3. 再做里程碑 3（交互完善），完成后肌肉记忆完全对齐
4. 最后做里程碑 4（打磨），准备发布

环境准备（v1.1 修正，仓库是 pnpm workspace 且 node_modules 未安装）：

```bash
pnpm install
```

每个里程碑完成后跑测试（v1.1 修正：ui 包用 vitest，无 `--grep` 参数）：

```bash
# 全量 ui 测试
pnpm --filter @visualhyper/ui test

# 只跑时间线相关（按文件名过滤）
pnpm --filter @visualhyper/ui exec vitest run ArtifactTimeline

# 只跑某测试名
pnpm --filter @visualhyper/ui exec vitest run -t "timeline"
```

确保 ArtifactTimeline.test.ts、keyboard-shortcuts.test.ts 中的现有测试不被破坏；新纯函数（parseTimecodeInput、collectSnapPoints、marqueeHitTest、焦点守卫）随里程碑同步补测试。

---

## 附录：现有代码引用

主要修改文件：
- `packages/ui/src/components/ArtifactTimeline.tsx` — 时间线主组件（主要改动）
- `packages/ui/src/components/EditorShell.tsx` — 快捷键派发、选择状态迁移、commitLayer 链路
- `packages/ui/src/components/keyboard-shortcuts.ts` — 快捷键唯一映射表（扩充）
- `packages/ui/src/styles.css` — 样式（~400-600 行新增/修改）
- `packages/ui/src/store.ts` — 状态管理（timelineZoom、多选、持久化）
- `packages/ui/src/components/ArtifactInspector.tsx` — 适配多选状态
- ~~`packages/core/src/operations.ts`~~ — **v1.1 移除**：图层编辑不走 operations.ts，本 spec 不改 core 包

参考文件：
- `docs/jianying-ux-gap-audit.md` — 之前的差距审计（已被本 spec 覆盖和扩展）
- `visualhyper-codex-panel/docs/adr/0005-local-import-and-capcut-editing-baseline.md` — 本地导入与剪映编辑基线 ADR（v1.1 修正路径：不在根 docs/adr/ 下）
