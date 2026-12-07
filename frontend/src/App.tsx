import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { fixtureMeta, fixtureProject, templateCards } from './fixture'
import { createEditorState, editorReducer, type EditorAction, type EditorState } from './model'
import './styles.css'

const initialTimelineState = createEditorState({
  durationUs: BigInt(fixtureMeta.duration_us),
  currentTimeUs: 1_050_000n,
  items: [
    { id: 'o1', lane: 'overlay', label: '章节标题', startUs: 100_000n, endUs: 1_600_000n },
    { id: 'o2', lane: 'captions', label: '关键点卡片', startUs: 3_400_000n, endUs: 5_200_000n },
    { id: 'sfx-1', lane: 'sfx', label: 'whoosh.wav', startUs: 3_800_000n, endUs: 5_000_000n },
  ],
})

type Step = 'import' | 'transcript' | 'scenes' | 'preview' | 'export'
type Lane = 'main' | 'overlay' | 'captions' | 'sfx' | 'bgm'
type Notice = { tone: 'success' | 'error' | 'info'; text: string }

const steps: { id: Step; label: string; eyebrow: string }[] = [
  { id: 'import', label: '导入', eyebrow: '01' },
  { id: 'transcript', label: '转写', eyebrow: '02' },
  { id: 'scenes', label: '场景', eyebrow: '03' },
  { id: 'preview', label: '预览', eyebrow: '04' },
  { id: 'export', label: '导出', eyebrow: '05' },
]

const laneLabels: Record<Lane, string> = {
  main: '主画面',
  overlay: '叠加',
  captions: '字幕',
  sfx: '音效',
  bgm: '背景音乐',
}

function formatTime(us: number) {
  const totalSeconds = Math.floor(us / 1_000_000)
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`
}

function App() {
  const [step, setStep] = useState<Step>('import')
  const [activeTab, setActiveTab] = useState<'transcript' | 'scenes'>('transcript')
  const [timelineState, setTimelineState] = useState<EditorState>(initialTimelineState)
  const [selectedWordId, setSelectedWordId] = useState('w_00001')
  const [selectedOverlayId, setSelectedOverlayId] = useState('o1')
  const [selectedTemplate, setSelectedTemplate] = useState(templateCards[0].id)
  const [templateFilter, setTemplateFilter] = useState('全部')
  const [quality, setQuality] = useState('流畅 · 720p')
  const [showImport, setShowImport] = useState(true)
  const [isExporting, setIsExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)
  const [isBusy, setIsBusy] = useState(false)
  const [cleanupResolved, setCleanupResolved] = useState(false)
  const [notice, setNotice] = useState<Notice>({ tone: 'info', text: '本地 fixture 已加载，Wails transport 尚未连接。' })
  const [history, setHistory] = useState<string[]>([])
  const [future, setFuture] = useState<string[]>([])
  const exportTimers = useRef<number[]>([])
  const importTriggerRef = useRef<HTMLButtonElement>(null)

  const currentUs = Number(timelineState.currentTimeUs)
  const selectedOverlay = fixtureProject.overlays.find((overlay) => overlay.id === selectedOverlayId) ?? fixtureProject.overlays[0]
  const filteredTemplates = templateCards.filter((template) => templateFilter === '全部' || template.category === templateFilter)

  const pushHistory = (label: string) => {
    setHistory((items) => [...items, label])
    setFuture([])
  }

  const dispatchTimeline = (action: EditorAction, historyLabel?: string) => {
    const next = editorReducer(timelineState, action)
    if (next === timelineState) return
    setTimelineState(next)
    if (historyLabel) pushHistory(historyLabel)
  }

  const moveTimelineItem = (id: 'o1' | 'o2', deltaUs: bigint) => {
    dispatchTimeline({ type: 'drag', id, deltaUs }, `${id === 'o1' ? '章节标题' : '关键点卡片'}移动`)
    setSelectedOverlayId(id)
  }
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"], [role="tab"]')) return
      if (event.key === ' ') {
        event.preventDefault()
        busyAction('预览播放将在媒体 transport 接入后运行。')
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        seek(currentUs - (event.shiftKey ? 250_000 : 33_333))
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        seek(currentUs + (event.shiftKey ? 250_000 : 33_333))
      } else if (event.key === 'Home') {
        event.preventDefault()
        seek(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        seek(fixtureMeta.duration_us)
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey && future.length) redo()
        else if (!event.shiftKey && history.length) undo()
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y' && future.length) {
        event.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [currentUs, future, history])

  const seek = (us: number) => {
    const clampedUs = Math.max(0, Math.min(fixtureMeta.duration_us, Math.round(us)))
    const matchingWord = fixtureProject.words.find((word) => word.start_us <= clampedUs && clampedUs < word.end_us)
    if (matchingWord) setSelectedWordId(matchingWord.id)
    dispatchTimeline({ type: 'seek', timeUs: BigInt(clampedUs) })
  }

  const undo = () => {
    dispatchTimeline({ type: 'undo' })
    setHistory((items) => items.slice(0, -1))
    setFuture((items) => [...items, history[history.length - 1] ?? '编辑'])
    setNotice({ tone: 'info', text: `已撤销：${history[history.length - 1] ?? '最近编辑'}` })
  }

  const redo = () => {
    dispatchTimeline({ type: 'redo' })
    const next = future[future.length - 1] ?? '编辑'
    setFuture((items) => items.slice(0, -1))
    setHistory((items) => [...items, next])
    setNotice({ tone: 'info', text: `已重做：${next}` })
  }

  const clearExportTimers = () => {
    exportTimers.current.forEach((timer) => window.clearTimeout(timer))
    exportTimers.current = []
  }

  const simulateExport = () => {
    clearExportTimers()
    setIsExporting(true)
    setExportProgress(12)
    setNotice({ tone: 'info', text: '导出任务已排队。当前为本地预览流程，未调用渲染 worker。' })
    exportTimers.current = [
      window.setTimeout(() => setExportProgress(44), 350),
      window.setTimeout(() => setExportProgress(76), 700),
      window.setTimeout(() => {
        setExportProgress(100)
        setIsExporting(false)
        setNotice({ tone: 'success', text: '预览导出完成。文件写入需要接入未来的 Go job transport。' })
        exportTimers.current = []
      }, 1100),
    ]
  }

  const cancelExport = () => {
    clearExportTimers()
    setIsExporting(false)
    setExportProgress(0)
    setNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' })
  }

  const addTemplate = () => {
    const template = templateCards.find((item) => item.id === selectedTemplate)
    if (!template) return
    pushHistory(`加入模板：${template.title}`)
    setNotice({ tone: 'success', text: `已将「${template.title}」加入待确认场景。` })
    setStep('scenes')
  }

  useEffect(() => () => clearExportTimers(), [])

  const busyAction = (message: string) => {
    setIsBusy(true)
    setNotice({ tone: 'info', text: message })
    window.setTimeout(() => setIsBusy(false), 650)
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
          <div><strong>CutPilot</strong><span className="brand-subtitle">本地视频工作室</span></div>
        </div>
        <nav className="stepper" aria-label="编辑流程">
          {steps.map((item, index) => (
            <button className={`step ${step === item.id ? 'is-active' : ''} ${index < steps.findIndex((s) => s.id === step) ? 'is-done' : ''}`} key={item.id} onClick={() => setStep(item.id)}>
              <span className="step-number">{item.eyebrow}</span>{item.label}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          <span className="offline-pill"><span className="status-dot" />离线可用</span>
          <button className="icon-button" aria-label="打开帮助">?</button>
          <button className="avatar" aria-label="打开用户菜单">D</button>
        </div>
      </header>

      <div className="notice-bar" role="status">
        <span className={`notice-icon ${notice.tone}`} aria-hidden="true">{notice.tone === 'error' ? '!' : notice.tone === 'success' ? '✓' : 'i'}</span>
        <span>{notice.text}</span>
        <span className="fixture-tag">FIXTURE / MOCK</span>
      </div>

      <main className="workspace">
        <aside className="left-panel panel">
          <div className="panel-header">
            <div><p className="overline">项目素材</p><h1>讲清楚复杂问题</h1></div>
            <button className="more-button" aria-label="项目更多操作">•••</button>
          </div>
          <div className="tab-list" role="tablist" aria-label="素材面板">
            <button role="tab" aria-selected={activeTab === 'transcript'} className={activeTab === 'transcript' ? 'tab is-active' : 'tab'} onClick={() => setActiveTab('transcript')}>转写 <span>32</span></button>
            <button role="tab" aria-selected={activeTab === 'scenes'} className={activeTab === 'scenes' ? 'tab is-active' : 'tab'} onClick={() => setActiveTab('scenes')}>场景 <span>3</span></button>
          </div>
          {activeTab === 'transcript' ? (
            <TranscriptPanel
              selectedWordId={selectedWordId}
              onSelect={(id, start) => { setSelectedWordId(id); seek(start); }}
              cleanupResolved={cleanupResolved}
              onResolve={() => { setCleanupResolved(true); pushHistory('确认清理建议'); setNotice({ tone: 'success', text: '清理建议已确认，原始转写仍保留在版本记录中。' }) }}
              onRestore={() => { setCleanupResolved(false); pushHistory('恢复清理建议'); setNotice({ tone: 'info', text: '清理建议已恢复为待确认状态。' }) }}
            />
          ) : <ScenesPanel onSelectOverlay={(id, start) => { setSelectedOverlayId(id); seek(start) }} />}
          <div className="left-footer"><span className="audio-icon">◉</span><div><strong>talking-head.mp4</strong><small>10:00 · 1080 × 1920</small></div><button className="more-button" aria-label="媒体更多操作">•••</button></div>
        </aside>

        <section className="center-stage">
          <div className="stage-toolbar">
            <div className="stage-location"><span className="breadcrumb-muted">项目 / </span>讲清楚复杂问题 <span className="save-state">· 已保存</span></div>
            <div className="stage-tools"><button className="tool-button" onClick={() => busyAction('已切换安全区参考线。')}>▧ <span>安全区</span></button><button className="tool-button" onClick={() => busyAction('画布设置将在正式 transport 接入后保存。')}>⚙</button></div>
          </div>
          <div className="preview-card">
            <div className="preview-canvas" role="img" aria-label={`预览画面，当前时间 ${formatTime(currentUs)}`}>
              <div className="preview-grid" />
              <div className="preview-person"><div className="person-head" /><div className="person-body" /></div>
              <div className="preview-copy"><span className="preview-kicker">CHAPTER 01</span><strong>{selectedOverlay?.title ?? '讲清楚复杂问题'}</strong><span className="preview-caption">把复杂内容讲得更简单</span></div>
              <div className="preview-fallback">FIXTURE FRAME</div>
            </div>
            <div className="preview-controls">
              <button className="round-control" aria-label="上一帧" onClick={() => seek(currentUs - 33_333)}>‹</button><button className="play-button" aria-label="播放预览" onClick={() => busyAction('预览播放将在媒体 transport 接入后运行。')}>▶</button><button className="round-control" aria-label="下一帧" onClick={() => seek(currentUs + 33_333)}>›</button>
              <span className="preview-time">{formatTime(currentUs)} <i>/</i> {formatTime(fixtureMeta.duration_us)}</span>
              <select aria-label="预览质量" value={quality} onChange={(event) => setQuality(event.target.value)}><option>流畅 · 720p</option><option>清晰 · 1080p</option><option>草稿 · 360p</option></select>
              <button className="fullscreen-button" aria-label="全屏预览" onClick={() => busyAction('全屏预览需要宿主窗口支持。')}>⛶</button>
            </div>
          </div>
          <div className="stage-helper"><span className="keyboard-key">Space</span> 播放 / 暂停 <span className="keyboard-key">←</span><span className="keyboard-key">→</span> 逐帧 <span className="stage-helper-divider" /> 当前定位会同步高亮转写词与时间线</div>
        </section>

        <aside className="right-panel panel">
          <div className="inspector-header"><div><p className="overline">检查器</p><h2>{step === 'scenes' ? '场景与模板' : 'AI 助手'}</h2></div><span className="ai-badge">离线</span></div>
          <div className="assistant-card"><div className="assistant-icon">✦</div><div><strong>保持你的编辑主动权</strong><p>建议会先进入待确认区，不会自动修改原始内容。</p></div></div>
          <section className="inspector-section"><div className="section-heading"><h3>待处理建议 <span className="count-badge">{cleanupResolved ? 0 : 2}</span></h3><button className="text-button" onClick={() => busyAction('建议列表将在正式 agent transport 接入后更新。')}>查看全部</button></div>{cleanupResolved ? <EmptyState icon="✓" title="没有待处理建议" text="原始转写和版本记录仍然可恢复。" action="查看版本" onAction={() => busyAction('版本历史已打开。')} /> : <><Proposal label="可能的停顿" time="00:02.4 — 00:03.1" confidence="高置信度" /><Proposal label="语气词「嗯」" time="00:05.8 — 00:06.2" confidence="中置信度" /></>}</section>
          <section className="inspector-section"><div className="section-heading"><h3>模板库</h3><button className="text-button" onClick={() => setTemplateFilter('全部')}>管理</button></div><div className="filter-row">{['全部', '标题', '重点', '结构'].map((filter) => <button key={filter} className={templateFilter === filter ? 'filter-chip is-active' : 'filter-chip'} onClick={() => setTemplateFilter(filter)}>{filter}</button>)}</div><div className="template-list">{filteredTemplates.slice(0, 3).map((template) => <button key={template.id} className={`template-card ${selectedTemplate === template.id ? 'is-selected' : ''}`} onClick={() => setSelectedTemplate(template.id)}><span className={`template-thumb ${template.accent}`}><span>{template.category}</span></span><span className="template-info"><strong>{template.title}</strong><small>{template.description}</small><em>离线可用 · {template.slots.length} 个槽位</em></span></button>)}</div><button className="primary-button full-width" onClick={addTemplate}>＋ 添加到场景</button></section>
          <section className="inspector-section compact-section"><div className="section-heading"><h3>媒体槽位</h3><span className="muted-label">1 / 2 已填</span></div><div className="media-slot filled"><span className="media-preview">A</span><span><strong>talking-head.mp4</strong><small>主视频 · 本地</small></span><button aria-label="替换主视频" onClick={() => busyAction('替换媒体会在接入导入 transport 后启用。')}>↗</button></div><div className="media-slot empty"><span className="plus-icon">＋</span><span><strong>添加参考图片</strong><small>可选 · 拖入或浏览</small></span><button aria-label="添加参考图片" onClick={() => busyAction('文件选择会由未来宿主 transport 提供。')}>添加</button></div></section>
        </aside>
      </main>

      <Timeline timelineState={timelineState} currentUs={currentUs} selectedWordId={selectedWordId} selectedOverlayId={selectedOverlayId} onSeek={seek} onEdit={dispatchTimeline} onMoveItem={moveTimelineItem} onSelectOverlay={(id) => { setSelectedOverlayId(id); setStep('scenes') }} />

      <footer className="bottom-bar"><div className="history-actions"><button className="history-button" disabled={history.length === 0} aria-label="撤销" onClick={undo}>↶ <span>撤销</span></button><button className="history-button" disabled={future.length === 0} aria-label="重做" onClick={redo}>↷ <span>重做</span></button><span className="history-count">{history.length ? `${history.length} 个编辑` : '无未保存操作'}</span></div><div className="bottom-context"><span className="version-dot" />版本 1.0 · 本地保存</div><div className="bottom-actions"><button ref={importTriggerRef} className="secondary-button" onClick={() => { setShowImport(true); setStep('import') }}>＋ 导入素材</button><button className="primary-button export-button" onClick={() => { setStep('export'); simulateExport() }} disabled={isExporting}>{isExporting ? <><span>导出中 {exportProgress}%</span><span className="sr-only" role="progressbar" aria-label="导出进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={exportProgress}>{exportProgress}%</span></> : '导出视频 ↗'}</button>{isExporting && <button className="cancel-button" onClick={cancelExport}>取消</button>}</div></footer>

      {showImport && <ImportDialog triggerRef={importTriggerRef} onClose={() => { setShowImport(false); setStep('transcript') }} onCancel={() => { setShowImport(false); setNotice({ tone: 'info', text: '已退出导入向导，当前项目仍可继续编辑。' }) }} />}
      {isBusy && <div className="busy-indicator" role="status"><span className="spinner" />正在准备本地预览…</div>}
    </div>
  )
}

function TranscriptPanel({ selectedWordId, onSelect, cleanupResolved, onResolve, onRestore }: { selectedWordId: string; onSelect: (id: string, start: number) => void; cleanupResolved: boolean; onResolve: () => void; onRestore: () => void }) {
  return <div className="transcript-panel"><div className="transcript-meta"><span>普通话 · 识别完成</span><button className="tiny-button" aria-label="搜索转写">⌕</button></div><div className="transcript-scroll">{fixtureProject.words.map((word, index) => <button key={word.id} className={`word ${selectedWordId === word.id ? 'is-current' : ''} ${word.confidence < 0.9 ? 'low-confidence' : ''}`} onClick={() => onSelect(word.id, word.start_us)} aria-label={`选择转写词 ${word.text}`}>{word.text}{index % 16 === 15 && <span className="line-break" />}</button>)}</div>{!cleanupResolved ? <div className="cleanup-card"><div className="cleanup-title"><span className="sparkle">✦</span><strong>清理建议</strong><span className="count-badge">2</span></div><p>发现 2 处可能的停顿或语气词。原文不会被删除。</p><div className="diff-row"><span className="diff-label">原文</span><span>大家好，欢迎回到今天的课程</span></div><div className="diff-row suggested"><span className="diff-label">建议</span><span>大家好，欢迎回到今天的课程</span><em>保留停顿</em></div><div className="cleanup-actions"><button className="primary-button small" onClick={onResolve}>确认 2 项</button><button className="text-button" onClick={onRestore}>稍后处理</button></div></div> : <div className="resolved-card"><span>✓</span><div><strong>建议已处理</strong><small>可从撤销或版本记录恢复</small></div><button className="text-button" onClick={onRestore}>恢复</button></div>}</div>
}

function ScenesPanel({ onSelectOverlay }: { onSelectOverlay: (id: string, start: number) => void }) {
  return <div className="scenes-panel"><div className="chapter-card"><span className="chapter-number">01</span><div><strong>开场与问题</strong><small>00:00 — 00:03</small></div><button aria-label="编辑章节" className="more-button">•••</button></div><div className="chapter-card"><span className="chapter-number muted">02</span><div><strong>拆分步骤</strong><small>00:03 — 00:07</small></div><button aria-label="编辑章节" className="more-button">•••</button></div><div className="scene-list-label">时间线场景</div>{fixtureProject.overlays.map((overlay) => <button className="scene-row" key={overlay.id} onClick={() => onSelectOverlay(overlay.id, overlay.start_us)}><span className="scene-thumbnail">✦</span><span><strong>{overlay.title ?? overlay.template_id}</strong><small>{formatTime(overlay.start_us)} · {formatTime(overlay.start_us + overlay.duration_us)}</small></span><span className="scene-chevron">›</span></button>)}</div>
}

function Proposal({ label, time, confidence }: { label: string; time: string; confidence: string }) { return <div className="proposal"><span className="proposal-mark">⌁</span><span><strong>{label}</strong><small>{time}</small></span><span className="confidence">{confidence}</span><button aria-label={`查看${label}`} className="more-button">•••</button></div> }
function EmptyState({ icon, title, text, action, onAction }: { icon: string; title: string; text: string; action: string; onAction: () => void }) { return <div className="empty-state"><span className="empty-icon">{icon}</span><strong>{title}</strong><p>{text}</p><button className="text-button" onClick={onAction}>{action} →</button></div> }

function Timeline({ timelineState, currentUs, selectedWordId, selectedOverlayId, onSeek, onEdit, onMoveItem, onSelectOverlay }: { timelineState: EditorState; currentUs: number; selectedWordId: string; selectedOverlayId: string; onSeek: (us: number) => void; onEdit: (action: EditorAction, historyLabel?: string) => void; onMoveItem: (id: 'o1' | 'o2', deltaUs: bigint) => void; onSelectOverlay: (id: string) => void }) {
  const duration = fixtureMeta.duration_us
  const ticks = useMemo(() => Array.from({ length: 11 }, (_, index) => index), [])
  const [drag, setDrag] = useState<{ id: 'o1' | 'o2'; mode: 'move' | 'start' | 'end'; startX: number; layout: { left: number; width: number }; baseStartUs: bigint; baseEndUs: bigint } | null>(null)
  const updateHandleFromKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, id: 'o1' | 'o2', edge: 'start' | 'end') => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const step = event.shiftKey ? 250_000n : 33_333n
    const delta = event.key === 'ArrowLeft' ? -step : step
    onEdit({ type: 'resize', id, edge, deltaUs: delta }, `${id === 'o1' ? '章节标题' : '关键点卡片'}调整范围`)
    onSelectOverlay(id)
  }
  const itemLayout = (id: 'o1' | 'o2') => {
    const item = timelineState.items.find((candidate) => candidate.id === id)
    if (!item) return { left: 0, width: 0 }
    return { left: Number(item.startUs) / Number(timelineState.durationUs) * 100, width: Number(item.endUs - item.startUs) / Number(timelineState.durationUs) * 100 }
  }
  const clipLayout = (id: 'o1' | 'o2') => drag?.id === id ? drag.layout : itemLayout(id)
  const startClipEdit = (event: ReactPointerEvent<HTMLElement>, id: 'o1' | 'o2', mode: 'move' | 'start' | 'end') => {
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const item = timelineState.items.find((candidate) => candidate.id === id)
    if (!item) return
    setDrag({ id, mode, startX: event.clientX, layout: itemLayout(id), baseStartUs: item.startUs, baseEndUs: item.endUs })
  }
  const updateClipEdit = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return
    const track = event.currentTarget.closest('.lane-track')?.getBoundingClientRect()
    if (!track || track.width <= 0) return
    const delta = ((event.clientX - drag.startX) / track.width) * 100
    const minWidth = 4
    let next = { ...drag.layout }
    if (drag.mode === 'move') next.left = Math.max(0, Math.min(100 - next.width, drag.layout.left + delta))
    if (drag.mode === 'start') { const right = drag.layout.left + drag.layout.width; next.left = Math.max(0, Math.min(right - minWidth, drag.layout.left + delta)); next.width = right - next.left }
    if (drag.mode === 'end') next.width = Math.max(minWidth, Math.min(100 - drag.layout.left, drag.layout.width + delta))
    setDrag((current) => current ? { ...current, layout: next } : current)
  }
  const finishClipEdit = () => {
    if (!drag) return
    const durationUs = timelineState.durationUs
    const trackWidth = 100
    const baseLeft = Number(drag.baseStartUs) / Number(durationUs) * trackWidth
    const baseRight = Number(drag.baseEndUs) / Number(durationUs) * trackWidth
    const nextRight = drag.layout.left + drag.layout.width
    const deltaUs = BigInt(Math.round((drag.layout.left - baseLeft) / trackWidth * Number(durationUs)))
    const resizeDeltaUs = BigInt(Math.round(((drag.mode === 'start' ? drag.layout.left : nextRight) - (drag.mode === 'start' ? baseLeft : baseRight)) / trackWidth * Number(durationUs)))
    const action: EditorAction = drag.mode === 'move'
      ? { type: 'drag', id: drag.id, deltaUs }
      : { type: 'resize', id: drag.id, edge: drag.mode === 'start' ? 'start' : 'end', deltaUs: resizeDeltaUs }
    onEdit(action, `${drag.id === 'o1' ? '章节标题' : '关键点卡片'}${drag.mode === 'move' ? '移动' : '调整范围'}`)
    onSelectOverlay(drag.id)
    setDrag(null)
  }
  return <section className="timeline-panel" aria-label="五轨时间线"><div className="timeline-header"><div><p className="overline">时间线</p><strong>轻量编辑</strong><span className="timeline-hint">拖动片段或手柄调整范围</span></div><div className="timeline-controls"><button aria-label="缩小时间线">−</button><span>100%</span><button aria-label="放大时间线">＋</button><button aria-label="时间线设置">⚙</button></div></div><div className="timeline-body"><div className="ruler-label" aria-hidden="true" /><div className="ruler" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onSeek(((event.clientX - rect.left) / rect.width) * duration) }}>{ticks.map((tick) => <span key={tick} style={{ left: `${tick * 10}%` }}>{formatTime(tick * duration / 10)}</span>)}</div>{(Object.keys(laneLabels) as Lane[]).map((lane) => <div className="timeline-row" key={lane}><div className="lane-label">{laneLabels[lane]}</div><div className="lane-track" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onSeek(((event.clientX - rect.left) / rect.width) * duration) }}>{lane === 'main' && <div className="timeline-clip main-clip" style={{ left: '0%', width: '100%' }}><span>talking-head.mp4</span><i /><i /><i /><i /></div>}{lane === 'overlay' && <div className={`timeline-clip overlay-clip ${selectedOverlayId === 'o1' ? 'is-selected' : ''}`} style={{ left: `${clipLayout('o1').left}%`, width: `${clipLayout('o1').width}%` }} onPointerDown={(event) => startClipEdit(event, 'o1', 'move')} onPointerMove={updateClipEdit} onPointerUp={finishClipEdit} onClick={(event) => { event.stopPropagation(); onSelectOverlay('o1') }} onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); onMoveItem('o1', event.shiftKey ? -250_000n : -33_333n) } if (event.key === 'ArrowRight') { event.preventDefault(); onMoveItem('o1', event.shiftKey ? 250_000n : 33_333n) } }} role="button" tabIndex={0} aria-label="章节标题片段，可拖动调整时间"><span>章节标题</span><button type="button" className="resize-handle left" aria-label="章节标题开始手柄" onPointerDown={(event) => startClipEdit(event, 'o1', 'start')} onKeyDown={(event) => updateHandleFromKeyboard(event, 'o1', 'start')} /><button type="button" className="resize-handle right" aria-label="章节标题结束手柄" onPointerDown={(event) => startClipEdit(event, 'o1', 'end')} onKeyDown={(event) => updateHandleFromKeyboard(event, 'o1', 'end')} /></div>}{lane === 'captions' && <><div className="timeline-clip caption-clip" style={{ left: `${clipLayout('o2').left}%`, width: `${clipLayout('o2').width}%` }} onPointerDown={(event) => startClipEdit(event, 'o2', 'move')} onPointerMove={updateClipEdit} onPointerUp={finishClipEdit} onClick={(event) => { event.stopPropagation(); onSelectOverlay('o2') }} onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); onMoveItem('o2', event.shiftKey ? -250_000n : -33_333n) } if (event.key === 'ArrowRight') { event.preventDefault(); onMoveItem('o2', event.shiftKey ? 250_000n : 33_333n) } }} role="button" tabIndex={0} aria-label="关键点卡片片段，可拖动调整时间"><span>关键点卡片</span><button type="button" className="resize-handle left" aria-label="关键点卡片开始手柄" onPointerDown={(event) => startClipEdit(event, 'o2', 'start')} onKeyDown={(event) => updateHandleFromKeyboard(event, 'o2', 'start')} /><button type="button" className="resize-handle right" aria-label="关键点卡片结束手柄" onPointerDown={(event) => startClipEdit(event, 'o2', 'end')} onKeyDown={(event) => updateHandleFromKeyboard(event, 'o2', 'end')} /></div><div className="caption-dots">••••••••••</div></>}{lane === 'sfx' && <div className="timeline-clip sfx-clip" style={{ left: '38%', width: '12%' }}><span>whoosh.wav</span></div>}{lane === 'bgm' && <div className="timeline-clip bgm-clip" style={{ left: '0%', width: '100%' }}><span>轻快课堂 · BGM</span></div>}</div></div>)}<div className="playhead" style={{ left: `calc(92px + (100% - 92px) * ${currentUs / duration})` }}><span>{formatTime(currentUs)}</span><b /></div><div className="selected-range" style={{ left: `calc(92px + (100% - 92px) * ${(selectedWordId === 'w_00001' ? 0.01 : 0.12)})`, width: '7%' }} /></div><div className="timeline-footer"><span><span className="legend-dot purple" />已选范围</span><span><span className="legend-dot blue" />可编辑片段</span><span>⌘ + Z 撤销</span><span className="timeline-duration">10:00 总时长</span></div></section>
}

function ImportDialog({ triggerRef, onClose, onCancel }: { triggerRef: RefObject<HTMLButtonElement | null>; onClose: () => void; onCancel: () => void }) {
  const [progress, setProgress] = useState(0)
  const [started, setStarted] = useState(false)
  const [failed, setFailed] = useState(false)
  const closeDialog = () => { onCancel(); window.setTimeout(() => triggerRef.current?.focus(), 0) }
  const dialogRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>('[data-dialog-initial]')?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeDialog() }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button, select, [tabindex="0"]')].filter((element) => !element.hasAttribute('disabled'))
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])
  return <div className="modal-backdrop"><div ref={dialogRef} className="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title"><div className="dialog-header"><div><p className="overline">新建项目 · 第 1 步 / 3</p><h2 id="import-title" tabIndex={-1} data-dialog-initial>导入你的第一段素材</h2><p>本地优先，原始媒体不会自动上传。</p></div><button className="close-button" aria-label="关闭导入向导" onClick={closeDialog}>×</button></div><div className="import-dropzone"><span className="upload-icon">↑</span><strong>拖入视频或音频文件</strong><small>支持 MP4、MOV、WAV · 最大 2GB</small><button className="secondary-button" onClick={() => { setFailed(false); setStarted(true); setProgress(35); window.setTimeout(() => setProgress(100), 600) }}>浏览文件</button><button className="text-button fixture-failure-button" onClick={() => { setStarted(true); setFailed(true); setProgress(0) }}>演示错误恢复</button></div>{started && <div className={`import-progress ${failed ? 'has-error' : ''}`}><div className="progress-label"><span>talking-head.mp4</span><strong>{failed ? '失败' : `${progress}%`}</strong></div>{failed ? <><p className="error-copy">FIXTURE_IO_ERROR：无法读取示例媒体。</p><button className="text-button" onClick={() => { setFailed(false); setProgress(35); window.setTimeout(() => setProgress(100), 600) }}>重试读取 →</button></> : <><div className="progress-track" role="progressbar" aria-label="读取本地媒体进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div><small>{progress === 100 ? '已准备好，可以开始编辑' : '正在读取本地媒体…'}</small></>}</div>}<div className="form-grid"><label>语言<select defaultValue="zh-CN"><option value="zh-CN">普通话（简体中文）</option><option>English</option><option>自动识别</option></select></label><label>识别模式<select defaultValue="offline"><option value="offline">本地快速转写</option><option>高准确度（需确认上传）</option></select></label><label>画幅<select defaultValue="vertical"><option value="vertical">9:16 · 竖屏</option><option>16:9 · 横屏</option><option>1:1 · 方形</option></select></label><div className="cost-note"><span className="status-dot" />离线模式 · 无云端费用</div></div><div className="dialog-footer"><button className="text-button" onClick={closeDialog}>稍后设置</button><button className="primary-button" disabled={failed || (started && progress < 100)} onClick={() => { onClose(); window.setTimeout(() => triggerRef.current?.focus(), 0) }}>{started && progress < 100 ? '继续准备…' : '开始编辑 →'}</button></div></div></div>
}

export default App
