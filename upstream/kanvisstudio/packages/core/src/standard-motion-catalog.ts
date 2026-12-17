// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import type { MotionCatalogItem, MotionPropSchema } from "./motion-protocol.js";

type Seed = readonly [id: string, name: string, description: string];

const GROUPS: ReadonlyArray<readonly [category: string, seeds: readonly Seed[]]> = [
  ["metric", [
    ["MetricFocus", "核心数字", "核心数字与解释标签"], ["SpeedGauge", "动态码表", "速度和完成率仪表"], ["CounterTicker", "滚动计数器", "快速滚动的累计数字"],
    ["StatGrid", "指标矩阵", "多指标信息矩阵"], ["ProgressRing", "环形进度", "环形完成率和阶段反馈"], ["DeltaBadge", "涨跌标签", "环比、同比和涨跌提示"],
    ["Countdown", "倒计时", "倒计时和阶段切换"], ["MetricBar", "条形指标图", "紧凑型条形指标和目标刻度"], ["SegmentedMeter", "分段能量条", "分段式容量和性能指示"],
    ["DualMetricBar", "双向对比条", "双向指标差异和竞争关系"], ["FlipCounter", "翻牌数字", "机械翻牌式核心数字"], ["WaveformMetric", "波形指标", "连续波形和实时读数"],
    ["LiquidGauge", "液态仪表", "液态填充式完成率"], ["RadialTicks", "HUD刻度环", "科技HUD刻度与中心读数"], ["PulseMetric", "实时脉冲", "心电式实时状态脉冲"],
  ]],
  ["chart", [
    ["CompareSplit", "左右对比", "两种方案左右对照"], ["BarChart", "柱状图", "横向或纵向柱状图"], ["LineTrend", "折线趋势", "数据趋势与拐点"],
    ["AreaTrend", "面积趋势", "带面积填充的趋势图"], ["DonutShare", "占比环图", "类别占比与构成"], ["RadarProfile", "能力雷达", "多维能力雷达图"],
    ["Leaderboard", "排行榜", "排行和名次变化"], ["BeforeAfter", "前后对照", "优化前后效果对照"], ["MatrixQuadrant", "二维象限", "二维坐标和象限定位"],
  ]],
  ["text", [
    ["TitleReveal", "章节标题", "章节标题揭示"], ["LowerThird", "人物信息条", "人物或术语下三分之一"], ["QuoteLockup", "金句卡", "金句定格与观点强调"],
    ["KeywordBurst", "关键词爆发", "高冲击关键词动画"], ["BulletStack", "逐条要点", "逐条出现的内容要点"], ["CaptionHighlight", "字幕高亮", "字幕关键词高亮"],
    ["DefinitionCard", "概念定义", "概念和术语解释"], ["QuestionCard", "问题卡", "问题抛出和悬念建立"], ["ChapterMarker", "章节标记", "章节编号与阅读进度"],
  ]],
  ["media", [
    ["ImageFrame", "图片框", "图片框、角标和扫描线"], ["EvidenceCard", "证据卡", "截图、论文和官网证据"], ["DeviceMockup", "设备模型", "手机或电脑设备框"],
    ["GalleryStrip", "多图画廊", "多图胶片带展示"], ["MagnifierCallout", "局部放大", "局部细节放大标注"], ["SourceCitation", "信源脚注", "来源与引用脚注卡"], ["VideoInset", "画中画", "画中画视频窗口"],
  ]],
  ["structure", [
    ["StepFlow", "步骤流", "顺序步骤与执行流程"], ["TimelineRail", "事件时间线", "事件节点与时间推进"], ["ArchitectureMap", "架构图", "系统模块和连接关系"],
    ["FunnelChart", "漏斗图", "漏斗转化与筛选过程"], ["DecisionTree", "决策树", "判断条件和分支"], ["CauseEffect", "因果链", "原因、机制和结果"],
    ["Roadmap", "路线图", "阶段路线和里程碑"], ["Checklist", "检查清单", "任务和完成状态"],
  ]],
  ["interface", [
    ["TerminalWindow", "终端窗口", "终端命令演示"], ["CodeSnippet", "代码片段", "代码片段聚焦"], ["DashboardPanel", "仪表盘面板", "仪表盘信息面板"], ["StatusMonitor", "状态监控", "系统状态监控"],
    ["NotificationToast", "通知浮层", "消息通知与状态变化"], ["SearchBarDemo", "搜索演示", "搜索输入与结果交互"], ["AIAgentFlow", "AI Agent调用链", "智能体与工具调用链"], ["DataPacket", "数据流", "数据流与节点传输"],
  ]],
  ["spatial", [
    ["SpatialCamera", "无限画布大运镜", "多节点大画布虚拟摄像机平滑推进串联"],
    ["DollyZoom", "推镜拉镜", "镜头向主体推进放大或拉远露出全局"],
    ["PunchZoomHighlight", "急推高亮聚焦", "金句瞬间急推放大 + 荧光笔高亮踩点"],
    ["KenBurnsBreath", "呼吸感推拉", "实拍画面或静态图持续缓慢推拉消除僵死感"],
    ["CameraTrackPan", "跟随平移运镜", "镜头水平或沿路径平移顺着步骤节点推进"],
    ["WhipPanBlur", "甩镜动态模糊", "带动态模糊的高速横移切换转场"],
    ["ParallaxScroll", "视差滚动景深", "前景中景背景按不同速度移动拉出空间纵深"],
    ["OverviewToDetail", "全景到单点聚焦", "先给全局鸟瞰再推近看细节或拉远收全景"],
    ["MapPin", "地图点位", "地图点位与路线"], ["OrbitDiagram", "轨道关系", "轨道式层级关系"], ["CoordinateGrid", "坐标网格", "科技坐标网格"], ["SafeAreaGuide", "安全区提示", "视频安全区域提示"], ["FocusReticle", "扫描锁定", "目标框与扫描锁定"],
  ]],
  ["scene", [
    ["KeywordTunnel", "关键词隧道", "3D 景深词云径向隧道，近实远虚"],
    ["PhotoWallPan", "照片墙推轨", "三张实拍白框照片沿透视墙横向推轨"],
    ["DataFocusTable", "财报聚焦表", "白底经营数据表，单行聚光其余压暗"],
    ["PaperNoteCircled", "纸面手绘圈", "白底大字 + 橙色手绘圈 + 人像卡"],
    ["ReportHighlighter", "报告荧光笔", "白纸报告整页 + 荧光笔横扫重点句"],
    ["ProductArrowCard", "商品圈注卡", "商品卡价格 + 手绘箭头圈注"],
    ["CodeWalkGlass", "玻璃代码走读", "暗色代码逐行 + 玻璃带高亮走读"],
    ["WorkbenchScreen", "工作台真机画面", "真实 UI 截图 + 推拉运镜"],
    ["SiteGalleryScreen", "官网模板库画面", "官网页面纵向滚动"],
    ["ChartRankCard", "区间对比图卡", "大数字区间 + 灰色柱状对比"],
    ["BlackHold", "黑场过渡", "纯黑压场，只留字幕呼吸段"],
  ]],
  ["brand", [
    ["TextBehindSubject", "人物身后大字", "巨型景深标题，形成人在字前的立体层次"],
    ["MattingAlpha", "人像抠像透明层", "去掉实拍背景只留人物融入动效画布"],
    ["DynamicReflow", "动态让位弹性重排", "新元素出场前已有内容平滑位移腾出空间"],
    ["FadeUpEntrance", "上浮渐显入场", "元素从下方小幅上移同时淡入克制百搭"],
    ["PopInBounce", "弹性弹出回弹", "从小尺寸放大略超目标再弹回适合标签胶囊"],
    ["BlurFocusIn", "模糊落定对焦", "从放大高模糊迅速清晰落定适合巨型数字"],
    ["TiltIn3D", "3D透视转正入场", "带透视景深沿X/Y轴从侧面转正进入"],
    ["IdleFloatDrift", "悬浮漂浮微动", "元素停留时缓慢上下轻浮保持画面鲜活"],
    ["MagicMoveMorph", "形态渐变魔术移动", "同一元素在不同尺寸位置形态间连续演变"],
    ["LiquidGlassCard", "液态玻璃指标卡", "高饱和透底磨砂 + 镜面高边 + 斜向扫光"],
    ["ShallowDoF", "景深背景虚化", "前景锐利背景均匀虚化镜头推近同步加深"],
    ["VignetteFrame", "暗角晕影聚焦", "画面四周压暗自然把注意力收拢到中心"],
    ["WordCloudCycle", "词云矩阵轮播", "铺满同类概念词墙或对多格矩阵轮流点亮"],
    ["CardFlip3D", "3D双面翻牌", "卡片绕中轴 180° 翻转揭晓旧观念到新结论"],
    ["StampSlamShake", "印章砸下微震", "印章高速砸落目标位 + 镜头高频冲击余震"],
    ["SpotlightDim", "聚光压暗聚焦", "高亮当前主角，周围元素压暗退居次位"],
    ["PaperContrastCard", "白纸反差材质卡", "暗底中穿插白纸文档拟物材质制造记忆点"],
    ["HighlighterSwipe", "荧光笔划过高亮", "关键词瞬间拉出荧光色块高亮强调"],
    ["StaggerWaveList", "波浪错峰列表", "多张卡片按固定时差错峰梯次弹入"],
    ["TrimPathFlow", "路径描绘数据流", "SVG 修剪路径实时绘线 + 流动虚线数据流"],
    ["ScreenZoomCallout", "截图局部框选放大", "推近放大局部功能区 + 高亮框与标注引线"],
    ["SfxBeatTrack", "UI拟音踩点轨", "Pop/Whoosh/Click/Impact 动效音效踩点可视化"],
    ["LogoReveal", "品牌揭示", "品牌标识揭示"], ["GlassPanel", "玻璃面板", "玻璃质感信息卡"], ["NeonDivider", "霓虹分隔", "霓虹章节分隔"], ["WipeTransition", "方向擦除", "方向擦除转场"],
    ["MaskReveal", "遮罩揭示", "遮罩动画揭示"], ["ParticleField", "粒子背景", "粒子动态背景"], ["ScanTransition", "扫描转场", "扫描线转场"], ["EndLockup", "结尾锁定", "结尾锁定与行动提示"],
  ]],
];

const commonSchema: Record<string, MotionPropSchema> = {
  title: { type: "text", label: "标题" }, subtitle: { type: "text", label: "说明" }, value: { type: "text", label: "数值" },
  item1: { type: "text", label: "内容1" }, item2: { type: "text", label: "内容2" }, item3: { type: "text", label: "内容3" },
  accentColor: { type: "color", label: "主色" }, backgroundOpacity: { type: "number", label: "背景透明度", min: 0, max: 1, step: 0.05 },
};

const COMPONENT_PROP_SCHEMAS: Record<string, Record<string, MotionPropSchema>> = {
  TextBehindSubject: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    title: { type: "text", label: "人后大字" },
    subtitle: { type: "text", label: "顶部副标" },
    accentColor: { type: "color", label: "主色" },
    backgroundOpacity: { type: "number", label: "底板透明度", min: 0, max: 1, step: 0.05 },
  },
  KeywordTunnel: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    words: { type: "text", label: "关键词（| 分隔）" },
    accentColor: { type: "color", label: "光晕主色" },
    backgroundOpacity: { type: "number", label: "底板透明度", min: 0, max: 1, step: 0.05 },
  },
  PhotoWallPan: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    img1: { type: "image", label: "照片1路径" },
    item1: { type: "text", label: "标签1" },
    img2: { type: "image", label: "照片2路径" },
    item2: { type: "text", label: "标签2" },
    img3: { type: "image", label: "照片3路径" },
    item3: { type: "text", label: "标签3" },
    accentColor: { type: "color", label: "主色" },
  },
  DataFocusTable: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    title: { type: "text", label: "表头标题" },
    hint: { type: "text", label: "右上说明" },
    columns: { type: "text", label: "列名（| 分隔）" },
    rows: { type: "text", label: "数据行（;分行 |分列）" },
    footer: { type: "text", label: "底部来源" },
    accentColor: { type: "color", label: "聚焦描边色" },
  },
  PaperNoteCircled: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    line1: { type: "text", label: "第一行文字" },
    line2: { type: "text", label: "圈出重点词" },
    accentColor: { type: "color", label: "手绘圈颜色" },
  },
  ReportHighlighter: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    title: { type: "text", label: "报告页眉" },
    body: { type: "text", label: "正文（| 分行）" },
    highlightIndex: { type: "number", label: "高亮行号(0起)", min: 0, max: 8, step: 1 },
    accentColor: { type: "color", label: "荧光笔颜色" },
  },
  ProductArrowCard: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    title: { type: "text", label: "商品名" },
    value: { type: "text", label: "现价" },
    oldValue: { type: "text", label: "划线原价" },
    item1: { type: "text", label: "卖点参数" },
    subtitle: { type: "text", label: "脚注说明" },
    accentColor: { type: "color", label: "手绘箭头色" },
  },
  ChartRankCard: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    mode: { type: "text", label: "模式(card/badge-only)" },
    title: { type: "text", label: "指标名称" },
    value: { type: "text", label: "核心区间" },
    subtitle: { type: "text", label: "结论说明" },
    years: { type: "text", label: "年份（| 分隔）" },
    ratios: { type: "text", label: "柱高比例（| 分隔）" },
    accentColor: { type: "color", label: "柱状颜色" },
  },
  BarChart: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    title: { type: "text", label: "大标题" },
    value: { type: "text", label: "涨幅胶囊文案" },
    labels: { type: "text", label: "X轴标签（| 分隔）" },
    barCount: { type: "number", label: "柱子数量", min: 3, max: 12, step: 1 },
    theme: { type: "text", label: "主题(light/dark)" },
    accentColor: { type: "color", label: "柱状主色" },
  },
  CodeWalkGlass: {
    badge: { type: "text", label: "角标（编号|名|分类）" },
    code: { type: "text", label: "代码内容" },
    accentColor: { type: "color", label: "高亮主色" },
  },
  WorkbenchScreen: {
    image: { type: "image", label: "界面画面路径" },
    mode: { type: "text", label: "模式(studio/autocut)" },
    cropBottom: { type: "number", label: "底部裁切比例", min: 0, max: 0.4, step: 0.02 },
    accentColor: { type: "color", label: "光束/播放头主色" },
  },
  SiteGalleryScreen: {
    mode: { type: "text", label: "预览镜头(behind-text/keyword-tunnel/photo-wall)" },
    counter: { type: "text", label: "页码(如 1 / 50)" },
    title: { type: "text", label: "模板标题" },
    slug: { type: "text", label: "英文标识" },
    tags: { type: "text", label: "标签（| 分隔）" },
    description: { type: "text", label: "核心说明" },
    useCase: { type: "text", label: "适用口播场景" },
    pacing: { type: "text", label: "节拍与时长规范" },
    accentColor: { type: "color", label: "主色" },
  },
};

export const STANDARD_MOTION_CATALOG: MotionCatalogItem[] = GROUPS.flatMap(([category, seeds]) => seeds.map(([id, name, description]) => ({
  id, name, category, description, source: "built-in" as const, durationFrames: category === "brand" ? 60 : 90,
  defaultProps: { title: name, subtitle: description, value: category === "metric" ? "87%" : "", item1: "要点一", item2: "要点二", item3: "要点三", accentColor: "#35e6c4", backgroundOpacity: 0.82 },
  propsSchema: COMPONENT_PROP_SCHEMAS[id] ?? commonSchema,
})));

export interface FlagshipLensSpec {
  num: number;
  category: string;
  id: string;
  name: string;
  en: string;
  desc: string;
  props: Record<string, string>;
}

export interface FlagshipCategoryGroup {
  key: string;
  label: string;
  lenses: FlagshipLensSpec[];
}

export const FLAGSHIP_50_MOTION_GROUPS: FlagshipCategoryGroup[] = [
  {
    key: "flagship-1",
    label: "一、运镜与空间转场",
    lenses: [
      { num: 1, category: "一、运镜与空间转场", id: "DollyZoom", name: "希区柯克变焦", en: "DollyZoom", desc: "主体定格、背景透视拉远，制造强烈情绪冲击", props: { title: "希区柯克变焦", subtitle: "Dolly Zoom 空间张力" } },
      { num: 2, category: "一、运镜与空间转场", id: "KenBurnsBreath", name: "呼吸感微推 / 微拉", en: "KenBurnsBreath", desc: "长口播段落 1.0→1.06 缓慢推进，消除静态呆板", props: { title: "呼吸感微推", subtitle: "Ken Burns 1.0→1.06" } },
      { num: 3, category: "一、运镜与空间转场", id: "PunchZoomHighlight", name: "强力推进强调", en: "PunchZoomHighlight", desc: "金句瞬间快速推进+暗角聚焦，强抓注意力", props: { title: "金句瞬间强推", subtitle: "Punch Zoom + 聚焦" } },
      { num: 4, category: "一、运镜与空间转场", id: "SpatialCamera", name: "3D 空间运镜", en: "SpatialCamera", desc: "3D 透视镜头推拉摇移，打造电影级空间纵深", props: { title: "3D 空间镜头", subtitle: "透视推拉摇移" } },
      { num: 5, category: "一、运镜与空间转场", id: "CameraTrackPan", name: "镜头平移追踪", en: "CameraTrackPan", desc: "跟随多步流程横向平移，自然衔接上下观点", props: { title: "镜头横向平移", subtitle: "Camera Track Pan" } },
      { num: 6, category: "一、运镜与空间转场", id: "WhipPanBlur", name: "甩镜动态模糊", en: "WhipPanBlur", desc: "高速横向甩镜带运动模糊，利落切换章节", props: { title: "甩镜转场", subtitle: "Whip Pan Motion Blur" } },
      { num: 7, category: "一、运镜与空间转场", id: "ParallaxScroll", name: "视差滚动", en: "ParallaxScroll", desc: "前景、中景、背景差速移动，增强画面层次", props: { title: "多维视差滚动", subtitle: "前中后三层景深" } },
      { num: 8, category: "一、运镜与空间转场", id: "OverviewToDetail", name: "全局总览到局部聚焦", en: "OverviewToDetail", desc: "先看全景架构，再一镜拉近到核心模块", props: { title: "全景 → 局部聚焦", subtitle: "架构拆解专属运镜" } },
      { num: 9, category: "一、运镜与空间转场", id: "ScreenZoomCallout", name: "屏幕缩放与高亮框选", en: "ScreenZoomCallout", desc: "录屏教程放大关键区域并配红框/光标指引", props: { title: "关键按钮放大框选", subtitle: "教程演示必备" } },
    ],
  },
  {
    key: "flagship-2",
    label: "二、人物与画面合成",
    lenses: [
      { num: 10, category: "二、人物与画面合成", id: "TextBehindSubject", name: "人物背后文字", en: "TextBehindSubject", desc: "巨型标题置于人物身后，瞬间拉满高级感", props: { title: "KANVIS", subtitle: "人物背后巨幕标题" } },
      { num: 11, category: "二、人物与画面合成", id: "MattingAlpha", name: "人像抠像与透明叠加", en: "MattingAlpha", desc: "实时 Alpha 通道抠像，人像自然融入信息图", props: { title: "人像 Alpha 抠像", subtitle: "无缝合成前景层" } },
      { num: 12, category: "二、人物与画面合成", id: "DynamicReflow", name: "左右分屏与动态避让", en: "DynamicReflow", desc: "图文弹入时人物平滑侧移避让，零遮挡排版", props: { title: "人物动态避让", subtitle: "100% 文字零遮挡" } },
      { num: 13, category: "二、人物与画面合成", id: "VideoInset", name: "画中画与人物角标", en: "VideoInset", desc: "教程期人像缩小至角标，主画面完整露出", props: { title: "画中画角标", subtitle: "讲师同步陪讲" } },
      { num: 14, category: "二、人物与画面合成", id: "SpotlightDim", name: "人物居中压暗聚焦", en: "SpotlightDim", desc: "背景压暗聚光灯打亮重点卡片，视线瞬间锁定", props: { title: "聚光灯压暗聚焦", subtitle: "核心结论强突出" } },
      { num: 15, category: "二、人物与画面合成", id: "CompareSplit", name: "对比分屏", en: "CompareSplit", desc: "左右双栏方案对比，优劣一目了然", props: { title: "传统剪辑 vs AI 动效", item1: "手动 3 小时", item2: "一键 30 秒" } },
      { num: 16, category: "二、人物与画面合成", id: "BeforeAfter", name: "前后对比", en: "BeforeAfter", desc: "滑杆式改造前后对照，直击效果提升", props: { title: "包装前后对比", item1: "素颜纯口播", item2: "电影级高级感" } },
      { num: 17, category: "二、人物与画面合成", id: "EvidenceCard", name: "证据卡片浮层", en: "EvidenceCard", desc: "带来源角标的权威证据浮卡，提升信任背书", props: { title: "实测数据背书", subtitle: "完播率提升 2.4 倍" } },
      { num: 18, category: "二、人物与画面合成", id: "DeviceMockup", name: "设备样机嵌套", en: "DeviceMockup", desc: "手机/电脑样机展示产品界面，质感拉满", props: { title: "产品真机演示", subtitle: "Kanvis Studio 工作台" } },
    ],
  },
  {
    key: "flagship-3",
    label: "三、元素出入场与退场",
    lenses: [
      { num: 19, category: "三、元素出入场与退场", id: "FadeUpEntrance", name: "上浮渐显", en: "FadeUpEntrance", desc: "克制优雅的 24px 上浮淡入，百搭知识口播", props: { title: "上浮渐显入场", subtitle: "丝滑阻尼缓出" } },
      { num: 20, category: "三、元素出入场与退场", id: "PopInBounce", name: "弹性缩放弹出", en: "PopInBounce", desc: "带轻微过冲回弹的果冻弹出，活力吸睛", props: { title: "弹性缩放弹出", subtitle: "Spring Overshoot" } },
      { num: 21, category: "三、元素出入场与退场", id: "BlurFocusIn", name: "模糊对焦显现", en: "BlurFocusIn", desc: "从高斯虚化逐渐清晰对焦，科技质感极强", props: { title: "虚化对焦显现", subtitle: "Blur → Sharp Focus" } },
      { num: 22, category: "三、元素出入场与退场", id: "TiltIn3D", name: "3D 倾斜翻入", en: "TiltIn3D", desc: "沿 X/Y 轴带透视翻转落位，立体感十足", props: { title: "3D 透视翻入", subtitle: "RotateX / RotateY" } },
      { num: 23, category: "三、元素出入场与退场", id: "IdleFloatDrift", name: "悬浮呼吸微漂移", en: "IdleFloatDrift", desc: "停留期轻微上下浮动，让静态卡片拥有生命力", props: { title: "悬浮呼吸微漂移", subtitle: "Idle Float Loop" } },
      { num: 24, category: "三、元素出入场与退场", id: "MagicMoveMorph", name: "神奇移动形变", en: "MagicMoveMorph", desc: "类似 Keynote 神奇移动，元素丝滑变形重组", props: { title: "神奇移动形变", subtitle: "Magic Move Morph" } },
      { num: 25, category: "三、元素出入场与退场", id: "CardFlip3D", name: "3D 卡片翻转反转", en: "CardFlip3D", desc: "正面抛误区、180° 翻转揭晓真相，反转利器", props: { title: "误区 → 真相", subtitle: "3D 翻转揭晓" } },
      { num: 26, category: "三、元素出入场与退场", id: "StaggerWaveList", name: "错峰波浪逐条入场", en: "StaggerWaveList", desc: "清单要点按 0.12s 错峰依次弹入，节奏明快", props: { title: "三步落地清单", item1: "选定镜头", item2: "一键套用", item3: "直接导出" } },
      { num: 27, category: "三、元素出入场与退场", id: "StampSlamShake", name: "印章重击震动", en: "StampSlamShake", desc: "核心结论重锤盖章+微震动，情绪爆发力强", props: { title: "核心真相", subtitle: "重锤盖章强调" } },
      { num: 28, category: "三、元素出入场与退场", id: "MaskReveal", name: "遮罩揭示展开", en: "MaskReveal", desc: "通过几何遮罩擦除展开内容，干净利落", props: { title: "遮罩揭示展开", subtitle: "Clean Mask Reveal" } },
      { num: 29, category: "三、元素出入场与退场", id: "WipeTransition", name: "划像擦除转场", en: "WipeTransition", desc: "斜向光带扫屏切场，自然过渡两大观点", props: { title: "光带划像切场", subtitle: "Wipe Transition" } },
      { num: 30, category: "三、元素出入场与退场", id: "ScanTransition", name: "扫描线切场", en: "ScanTransition", desc: "AI 激光扫描线过屏，科技评测类专属转场", props: { title: "AI 激光扫描", subtitle: "Scanline Transition" } },
    ],
  },
  {
    key: "flagship-4",
    label: "四、文字数据与信息图",
    lenses: [
      { num: 31, category: "四、文字数据与信息图", id: "TitleReveal", name: "标题动态揭示", en: "TitleReveal", desc: "开场黄金 3 秒大字标题，快速定调主题", props: { title: "50 个口播高级镜头", subtitle: "可视化全自动剪辑" } },
      { num: 32, category: "四、文字数据与信息图", id: "HighlighterSwipe", name: "荧光笔划线划重点", en: "HighlighterSwipe", desc: "彩色荧光笔动态划过金句，一眼抓核心", props: { title: "这才是高完播的秘密", subtitle: "荧光笔动态划重点" } },
      { num: 33, category: "四、文字数据与信息图", id: "KeywordBurst", name: "关键词爆发强调", en: "KeywordBurst", desc: "核心词居中爆发弹出配放射线，强视觉锚点", props: { title: "效率提升 10X", subtitle: "关键词爆发" } },
      { num: 34, category: "四、文字数据与信息图", id: "WordCloudCycle", name: "词云轮播切换", en: "WordCloudCycle", desc: "多标签/多行业关键词轮播高亮，适合列举场景", props: { title: "全场景覆盖", item1: "知识口播", item2: "商业IP", item3: "教程拆解" } },
      { num: 35, category: "四、文字数据与信息图", id: "CounterTicker", name: "数字滚动计数", en: "CounterTicker", desc: "关键业绩/增长数字动态跳动定格，极具说服力", props: { title: "内置动效模板", value: "146+", subtitle: "持续更新中" } },
      { num: 36, category: "四、文字数据与信息图", id: "MetricFocus", name: "核心指标焦点大字", en: "MetricFocus", desc: "单一大数字配简短说明，商业汇报高级感", props: { title: "平均完播率", value: "68.5%", subtitle: "较素颜口播 +140%" } },
      { num: 37, category: "四、文字数据与信息图", id: "LineTrend", name: "动态折线趋势图", en: "LineTrend", desc: "折线随口播生长描边，直观展示增长曲线", props: { title: "月度播放增长曲线", value: "+320%" } },
      { num: 38, category: "四、文字数据与信息图", id: "BarChart", name: "动态柱状对比图", en: "BarChart", desc: "多维柱状图依次拔高，适合竞品/方案量化对比", props: { title: "各渠道转化对比", item1: "视频号", item2: "抖音", item3: "小红书" } },
      { num: 39, category: "四、文字数据与信息图", id: "TrimPathFlow", name: "路径绘制流程图", en: "TrimPathFlow", desc: "SVG 箭头连线实时绘制，一步步讲透复杂链路", props: { title: "AI 自动成片链路", item1: "导入视频", item2: "AI 匹配", item3: "极速导出" } },
    ],
  },
  {
    key: "flagship-5",
    label: "五、材质与光影质感",
    lenses: [
      { num: 40, category: "五、材质与光影质感", id: "LiquidGlassCard", name: "液态玻璃卡片", en: "LiquidGlassCard", desc: "Apple 级流光高光液态玻璃，现代审美天花板", props: { title: "液态玻璃质感", subtitle: "Liquid Glass 2026" } },
      { num: 41, category: "五、材质与光影质感", id: "GlassPanel", name: "磨砂玻璃面板", en: "GlassPanel", desc: "半透明毛玻璃浮层，信息清晰且不遮挡人像氛围", props: { title: "磨砂毛玻璃浮层", subtitle: "Frosted Glass Panel" } },
      { num: 42, category: "五、材质与光影质感", id: "PaperContrastCard", name: "纸张手绘高对比卡", en: "PaperContrastCard", desc: "复古纸张肌理配高对比排版，人文/商业口播爆款", props: { title: "认知重构笔记", subtitle: "纸质高级感卡片" } },
      { num: 43, category: "五、材质与光影质感", id: "ShallowDoF", name: "浅景深虚化层次", en: "ShallowDoF", desc: "前景焦外光斑虚化，瞬间提升电影级镜头感", props: { title: "浅景深焦外光斑", subtitle: "f/1.4 Cinematic DoF" } },
      { num: 44, category: "五、材质与光影质感", id: "VignetteFrame", name: "电影感暗角画框", en: "VignetteFrame", desc: "四周柔和压暗+宽银幕画框，收束视线焦点", props: { title: "电影感暗角画框", subtitle: "Cinematic Vignette" } },
      { num: 45, category: "五、材质与光影质感", id: "ParticleField", name: "粒子氛围光场", en: "ParticleField", desc: "微尘光点缓慢漂浮，给暗色背景注入空间呼吸感", props: { title: "微尘光粒子氛围", subtitle: "Ambient Particle Field" } },
    ],
  },
  {
    key: "flagship-6",
    label: "六、运动曲线与节奏",
    lenses: [
      { num: 46, category: "六、运动曲线与节奏", id: "WaveformMetric", name: "节奏节拍与卡点波形", en: "WaveformMetric", desc: "声波律动跟随口播节奏跳动，强化语流推进感", props: { title: "口播语流卡点", value: "120 BPM", subtitle: "节奏曲线同步" } },
      { num: 47, category: "六、运动曲线与节奏", id: "ProgressRing", name: "进度环与倒计时节奏", en: "ProgressRing", desc: "环形进度条精准把控要点时长，制造紧迫期待感", props: { title: "核心步骤进度", value: "85%", subtitle: "缓动节奏控制" } },
    ],
  },
  {
    key: "flagship-7",
    label: "七、口播包装与声音",
    lenses: [
      { num: 48, category: "七、口播包装与声音", id: "LowerThird", name: "下三分之一人名条", en: "LowerThird", desc: "左下角精致人名/头衔条，专业访谈与 IP 标配", props: { title: "Kanvis Studio", subtitle: "AI 可视化动效工作台" } },
      { num: 49, category: "七、口播包装与声音", id: "ChapterMarker", name: "章节进度标记条", en: "ChapterMarker", desc: "顶部/侧边章节导航胶囊，长视频留存神器", props: { title: "03 / 实战调用演示", subtitle: "共 5 章 · 当前第 3 章" } },
      { num: 50, category: "七、口播包装与声音", id: "SfxBeatTrack", name: "音效卡点与节拍轨道", en: "SfxBeatTrack", desc: "Whoosh/Pop/Ding 音效波形可视化卡点，声画合一", props: { title: "SFX 音效卡点轨", subtitle: "Whoosh · Pop · Ding" } },
    ],
  },
];

export const FLAGSHIP_50_LENSES: FlagshipLensSpec[] = FLAGSHIP_50_MOTION_GROUPS.flatMap((group) => group.lenses);
export const FLAGSHIP_50_BY_ID = new Map<string, FlagshipLensSpec>(FLAGSHIP_50_LENSES.map((lens) => [lens.id, lens]));

