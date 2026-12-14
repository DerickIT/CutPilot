import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { editorReducer, type EditorAction, type EditorState } from './model'
import { createEmptyProjection, createFixtureProjection, type ProjectProjection } from './project'
import { createTransport, type Transport, type WireTurn } from './transport'
import { ImportDialog } from './components/ImportDialog'
import { ImportWelcome } from './components/ImportWelcome'
import { PreviewPanel } from './components/PreviewPanel'
import { ProjectGuide } from './components/ProjectGuide'
import { ProjectStatusPanel } from './components/ProjectStatusPanel'
import { Timeline } from './components/Timeline'
import { TranscriptPanel } from './components/TranscriptPanel'
import { useProjectSession } from './hooks/useProjectSession'
import { usePreviewPlayback } from './hooks/usePreviewPlayback'
import { useExportJob } from './hooks/useExportJob'
import './styles.css'

type Step = 'import' | 'edit' | 'preview' | 'export'
type Notice = { tone: 'success' | 'error' | 'info'; text: string }

const steps: { id: Step; label: string; eyebrow: string }[] = [
  { id: 'import', label: '导入', eyebrow: '01' },
  { id: 'edit', label: '编辑', eyebrow: '02' },
  { id: 'preview', label: '预览', eyebrow: '03' },
  { id: 'export', label: '导出', eyebrow: '04' },
]

function formatTime(us: number) {
  const totalSeconds = Math.floor(us / 1_000_000)
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`
}

function formatTransportError(error: { readonly code?: string; readonly message?: string; readonly path?: string; readonly hint?: string } | undefined, fallback: string) {
  if (!error) return fallback
  return [error.code, error.message, error.path, error.hint].filter(Boolean).join(' · ') || fallback
}

export interface AppProps {
  readonly transport?: Transport
}

function App({ transport }: AppProps) {
  const fixtureProjection = useMemo(() => createFixtureProjection(), [])
  const emptyProjection = useMemo(() => createEmptyProjection(), [])
  const activeTransport = useMemo(() => transport ?? createTransport(), [transport])
  const [notice, setNotice] = useState<Notice>({ tone: 'info', text: transport === undefined ? '本地 fixture 已加载，Wails transport 尚未连接。' : '正在从 transport 加载项目 projection…' })
  const sessionNotice = useCallback((nextNotice: Notice) => setNotice(nextNotice), [])
  const { projection, loadState, setLoadState, recoveryStatus, timelineState, setTimelineState, refreshProject, loadHistoryForProject } = useProjectSession({ transport, activeTransport, fixtureProjection, emptyProjection, onNotice: sessionNotice })
  const hasMainMedia = projection.items.some((item) => item.lane === 'main')
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem('cutpilot.theme') === 'light' ? 'light' : 'dark')
  const [projectGuideStarted, setProjectGuideStarted] = useState(false)
  const canExport = transport === undefined || (loadState === 'ready' && hasMainMedia && recoveryStatus?.status !== 'missing_media')
  const [step, setStep] = useState<Step>('import')
  const [selectedWordId, setSelectedWordId] = useState(timelineState.words[0]?.id ?? '')
  const [wordDraft, setWordDraft] = useState(timelineState.words[0]?.text ?? '')
  const [isSavingWord, setIsSavingWord] = useState(false)
  const [isCuttingWord, setIsCuttingWord] = useState(false)
  const [sourceRangeStart, setSourceRangeStart] = useState('')
  const [sourceRangeEnd, setSourceRangeEnd] = useState('')
  const [showImport, setShowImport] = useState(transport === undefined)
  const isProjectGuide = transport !== undefined && loadState === 'ready' && !hasMainMedia && !projectGuideStarted
  const isImportWelcome = transport !== undefined && loadState === 'ready' && !hasMainMedia && projectGuideStarted
  const [isBusy, setIsBusy] = useState(false)
  const [history, setHistory] = useState<string[]>([])
  const [future, setFuture] = useState<string[]>([])
	const [historyBusy, setHistoryBusy] = useState(false)
  const busyTimer = useRef<number | null>(null)
  const importTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    window.localStorage.setItem('cutpilot.theme', theme)
  }, [theme])


  useEffect(() => {
    setSelectedWordId((current) => projection.words.some((word) => word.id === current) ? current : projection.words[0]?.id ?? '')
    setWordDraft((current) => projection.words.some((word) => word.id === selectedWordId) ? current : projection.words[0]?.text ?? '')
  }, [projection, selectedWordId])

  useEffect(() => {
    if (transport === undefined || loadState !== 'ready') return
    void loadHistoryForProject(projection.projectId)
      .then((historyResponse) => {
        if (!historyResponse) return
        setHistory(historyResponse.undo.map((entry) => entry.id))
        setFuture(historyResponse.redo.map((entry) => entry.id))
      })
      .catch((error: unknown) => setNotice({ tone: 'error', text: error instanceof Error ? `项目历史读取失败：${error.message}` : '项目历史读取失败。' }))
  }, [loadHistoryForProject, loadState, projection.projectId, setNotice, transport])

  const currentUs = Number(timelineState.currentTimeUs)
  const durationUs = Number(projection.durationUs)

  const pushHistory = (label: string) => {
    setHistory((items) => [...items, label])
    setFuture([])
  }

  const dispatchTimeline = (action: EditorAction, historyLabel?: string) => {
    const next = editorReducer(timelineState, action)
    if (next === timelineState) return false
    setTimelineState(next)
    if (historyLabel) pushHistory(historyLabel)
    return true
  }

  const previewPlayback = usePreviewPlayback({
    transport,
    activeTransport,
    loadState,
    projection,
    timelineState,
    currentUs,
    durationUs,
    selectedWordId,
    onSelectWord: (id, text) => { setSelectedWordId(id); setWordDraft(text) },
    onTimelineSeek: (timeUs) => dispatchTimeline({ type: 'seek', timeUs }),
    onNotice: sessionNotice,
  })
  const { previewFrame, previewFrameError, playbackUrl, playbackPreparing, isPlaying, setIsPlaying, playbackError, setPlaybackError, isFullscreen, previewVideoRef, previewContainerRef, seek, startPlayback, pausePlayback, onVideoTimeUpdate, onVideoLoaded, onVideoEnded, toggleFullscreen } = previewPlayback

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"], [role="group"], [role="tab"]')) return
      if (event.key === ' ') {
        event.preventDefault()
		if (isPlaying) pausePlayback()
		else void startPlayback()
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
        seek(durationUs)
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
  }, [currentUs, future, history, isPlaying, playbackPreparing, playbackUrl, transport])

  const selectWord = (id: string, start: number) => {
    const word = timelineState.words.find((candidate) => candidate.id === id)
    setSelectedWordId(id)
    setWordDraft(word?.text ?? '')
    seek(start)
  }

  const saveWord = async () => {
    const word = timelineState.words.find((candidate) => candidate.id === selectedWordId)
    const text = wordDraft.trim()
    if (!word || text.length === 0 || word.text === text || isSavingWord) return
    if (transport === undefined) {
      if (dispatchTimeline({ type: 'editWord', id: word.id, text }, `修改转写：${word.text} → ${text}`)) {
        setWordDraft(text)
        setNotice({ tone: 'success', text: '已修改本地 fixture 转写。' })
      }
      return
    }
    setIsSavingWord(true)
    try {
      const turn: WireTurn = {
        id: `${projection.projectId}:transcript.edit_word:${word.id}:${projection.revision + 1n}`,
        project_id: projection.projectId,
        base_revision: projection.revision.toString(),
        actor: 'user',
        ops: [{ kind: 'transcript.edit_word', word_id: word.id, text }],
      }
      const response = await activeTransport.dispatchTurn({ turn })
      if (!response.ok) {
        setNotice({ tone: 'error', text: formatTransportError(response.error, '转写修改提交失败。') })
        return
      }
      const refreshed = await refreshProjectAndHistory()
      setWordDraft(refreshed.words.find((candidate) => candidate.id === word.id)?.text ?? text)
      setNotice({ tone: 'success', text: '转写修改已保存。' })
    } catch (error: unknown) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '转写刷新失败。' })
    } finally {
      setIsSavingWord(false)
    }
  }
  const rippleDeleteSelectedWord = async () => {
    const word = timelineState.words.find((candidate) => candidate.id === selectedWordId)
    const sourceRange = word ? projection.sourceRanges.get(word.id) : undefined
    if (!transport || !word || !sourceRange || isCuttingWord) return
    setIsCuttingWord(true)
    try {
      const response = await activeTransport.dispatchTurn({
        turn: {
          id: `${projection.projectId}:clip.ripple_delete_range:${word.id}:${projection.revision + 1n}`,
          project_id: projection.projectId,
          base_revision: projection.revision.toString(),
          actor: 'user',
			ops: [{ kind: 'clip.ripple_delete_range', source: { start_us: sourceRange.startUs.toString(), end_us: sourceRange.endUs.toString() } }],
        },
      })
      if (!response.ok) {
        setNotice({ tone: 'error', text: formatTransportError(response.error, '删除并拼接失败。') })
        return
      }
      const refreshed = await refreshProjectAndHistory()
      const nextWord = refreshed.words[0]
      setSelectedWordId(nextWord?.id ?? '')
      setWordDraft(nextWord?.text ?? '')
      setNotice({ tone: 'success', text: `已删除所选词对应的源区间并 ripple 拼接，revision ${refreshed.revision}。` })
    } catch (error: unknown) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '删除并拼接失败。' })
    } finally {
      setIsCuttingWord(false)
    }
  }
  const rippleDeleteSourceRange = async () => {
    if (!transport || isCuttingWord) return
    const startText = sourceRangeStart.trim()
    const endText = sourceRangeEnd.trim()
    if (!/^[0-9]+$/.test(startText) || !/^[0-9]+$/.test(endText)) {
      setNotice({ tone: 'error', text: '源时间必须填写非负十进制微秒。' })
      return
    }
    const startUs = BigInt(startText)
    const endUs = BigInt(endText)
    if (endUs <= startUs) {
      setNotice({ tone: 'error', text: '源时间结束必须大于起始时间。' })
      return
    }
    setIsCuttingWord(true)
    try {
      const response = await activeTransport.dispatchTurn({ turn: { id: `${projection.projectId}:clip.ripple_delete_range:${startUs}:${endUs}:${projection.revision + 1n}`, project_id: projection.projectId, base_revision: projection.revision.toString(), actor: 'user', ops: [{ kind: 'clip.ripple_delete_range', source: { start_us: startUs.toString(), end_us: endUs.toString() } }] } })
      if (!response.ok) throw new Error(formatTransportError(response.error, '删除并拼接失败。'))
      const refreshed = await refreshProjectAndHistory()
      setSelectedWordId(refreshed.words[0]?.id ?? '')
      setWordDraft(refreshed.words[0]?.text ?? '')
      setSourceRangeStart('')
      setSourceRangeEnd('')
      setNotice({ tone: 'success', text: `已删除源时间 ${startUs}–${endUs} 并 ripple 拼接，revision ${refreshed.revision}。` })
    } catch (error: unknown) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '删除并拼接失败。' })
    } finally {
      setIsCuttingWord(false)
    }
  }


  const refreshProjectAndHistory = async () => {
    const previousRevision = projection.revision
    const refreshed = await refreshProject()
    if (refreshed.revision !== previousRevision) exportJob.invalidateArtifact()
    const historyResponse = await loadHistoryForProject(refreshed.projectId)
    if (historyResponse) {
      setHistory(historyResponse.undo.map((entry) => entry.id))
      setFuture(historyResponse.redo.map((entry) => entry.id))
    }
    return refreshed
  }

  const loadHistory = async () => {
    const historyResponse = await loadHistoryForProject(projection.projectId)
    if (historyResponse) {
      setHistory(historyResponse.undo.map((entry) => entry.id))
      setFuture(historyResponse.redo.map((entry) => entry.id))
    }
  }

  const undo = async () => {
    if (historyBusy || history.length === 0) return
    if (transport === undefined) {
      const label = history[history.length - 1] ?? '最近编辑'
      if (timelineState.past.length === 0) return
      dispatchTimeline({ type: 'undo' })
      setHistory((items) => items.slice(0, -1))
      setFuture((items) => [label, ...items])
      setNotice({ tone: 'info', text: `已撤销：${label}` })
      return
    }
    setHistoryBusy(true)
    try {
      if (!activeTransport.applyHistory) throw new Error('当前 transport 未提供撤销能力。')
      const response = await activeTransport.applyHistory({ projectId: projection.projectId, direction: 'undo' })
      if (!response.ok) throw new Error(formatTransportError(response.error, '撤销失败。'))
      const refreshed = await refreshProjectAndHistory()
      setWordDraft(refreshed.words.find((word) => word.id === selectedWordId)?.text ?? '')
      setNotice({ tone: 'success', text: '已提交撤销 Turn。' })
    } catch (error: unknown) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '撤销失败。' }) }
    finally { setHistoryBusy(false) }
  }

  const redo = async () => {
    if (historyBusy || future.length === 0) return
    if (transport === undefined) {
      const label = future[0] ?? '编辑'
      if (timelineState.future.length === 0) return
      dispatchTimeline({ type: 'redo' })
      setFuture((items) => items.slice(1))
      setHistory((items) => [...items, label])
      setNotice({ tone: 'info', text: `已重做：${label}` })
      return
    }
    setHistoryBusy(true)
    try {
      if (!activeTransport.applyHistory) throw new Error('当前 transport 未提供重做能力。')
      const response = await activeTransport.applyHistory({ projectId: projection.projectId, direction: 'redo' })
      if (!response.ok) throw new Error(formatTransportError(response.error, '重做失败。'))
      const refreshed = await refreshProjectAndHistory()
      setWordDraft(refreshed.words.find((word) => word.id === selectedWordId)?.text ?? '')
      setNotice({ tone: 'success', text: '已提交重做 Turn。' })
    } catch (error: unknown) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '重做失败。' }) }
    finally { setHistoryBusy(false) }
  }

  const exportJob = useExportJob({
    transport,
    activeTransport,
    projectId: projection.projectId,
    revision: projection.revision,
    canExport,
    onNotice: sessionNotice,
  })
  const { isExporting, exportProgress, exportStatus, exportRetryAvailable, exportOutputPath, exportProject, retryExport, cancelExport } = exportJob

  const busyAction = (message: string) => {
    if (busyTimer.current !== null) window.clearTimeout(busyTimer.current)
    setIsBusy(true)
    setNotice({ tone: 'info', text: message })
    busyTimer.current = window.setTimeout(() => {
      busyTimer.current = null
      setIsBusy(false)
    }, 650)
  }

  const handleStepChange = (nextStep: Step) => {
    if ((nextStep === 'preview' || nextStep === 'export') && !canExport) {
      setShowImport(true)
      setStep('import')
      setNotice({ tone: 'info', text: loadState === 'ready' ? '请先导入视频，再继续预览或导出。' : '项目尚未加载完成，暂时不能预览或导出。' })
      return
    }
    setStep(nextStep)
    if (nextStep === 'import') setShowImport(true)
  }

  if (isProjectGuide) {
    return <ProjectGuide theme={theme} onToggleTheme={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} onStart={() => setProjectGuideStarted(true)} />
  }
  if (isImportWelcome) {
    return <ImportWelcome theme={theme} onToggleTheme={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} transport={activeTransport} projectId={projection.projectId} onImported={async () => {
      const refreshed = await refreshProjectAndHistory()
      setSelectedWordId(refreshed.words[0]?.id ?? '')
      setWordDraft(refreshed.words[0]?.text ?? '')
      setLoadState('ready')
    }} />
  }

  return (
    <div className="app-shell" data-theme={theme}>
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
          <div><strong>CutPilot</strong><span className="brand-subtitle">本地视频工作室</span></div>
        </div>
        <nav className="stepper" aria-label="编辑流程">
          {steps.map((item, index) => (
            <button className={`step ${step === item.id ? 'is-active' : ''} ${index < steps.findIndex((s) => s.id === step) ? 'is-done' : ''}`} key={item.id} onClick={() => handleStepChange(item.id)}>
              <span className="step-number">{item.eyebrow}</span>{item.label}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          <button className="theme-toggle" type="button" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} aria-label={`切换到${theme === 'dark' ? '日间' : '夜间'}模式`} aria-pressed={theme === 'light'}>{theme === 'dark' ? '☀ 日间' : '☾ 夜间'}</button>
          <span className="offline-pill"><span className="status-dot" />离线可用</span>
        </div>
      </header>

      <div className="notice-bar" role="status">
        <span className={`notice-icon ${notice.tone}`} aria-hidden="true">{notice.tone === 'error' ? '!' : notice.tone === 'success' ? '✓' : 'i'}</span>
        <span>{notice.text}</span>
		<span className="fixture-tag">{transport === undefined ? 'FIXTURE / PREVIEW ONLY' : loadState === 'ready' ? 'TRANSPORT / PROJECTION' : loadState === 'loading' ? 'TRANSPORT / LOADING' : 'TRANSPORT / ERROR'}</span>
      </div>

      <main className="workspace">
        <aside className="left-panel panel">
          <div className="panel-header">
            <div><p className="overline">项目素材</p><h1>{projection.title}</h1></div>
          </div>
          <div className="tab-list" role="tablist" aria-label="素材面板">
            <button role="tab" aria-selected="true" className="tab is-active">转写 <span>{timelineState.words.length}</span></button>
          </div>
          <TranscriptPanel
            words={timelineState.words}
            selectedWordId={selectedWordId}
            onSelect={selectWord}
            wordDraft={wordDraft}
            onWordDraftChange={setWordDraft}
            onSaveWord={saveWord}
            isSavingWord={isSavingWord}
            onRippleDelete={transport === undefined ? undefined : rippleDeleteSelectedWord}
            onSourceRangeDelete={transport === undefined ? undefined : rippleDeleteSourceRange}
            sourceRangeStart={sourceRangeStart}
            sourceRangeEnd={sourceRangeEnd}
            onSourceRangeStartChange={setSourceRangeStart}
            onSourceRangeEndChange={setSourceRangeEnd}
            isCuttingWord={isCuttingWord}
          />
          <div className="left-footer"><span className="audio-icon">◉</span><div><strong>{projection.assetName}</strong><small>{formatTime(durationUs)} · 本地视频</small></div></div>
        </aside>

        <section className="center-stage">
          <div className="stage-toolbar">
            <div className="stage-location"><span className="breadcrumb-muted">项目 / </span>{projection.title} <span className="save-state">· {loadState === 'error' ? '加载失败' : loadState === 'loading' ? '加载中' : loadState === 'ready' ? '已保存' : '本地演示'}</span></div>
          </div>
          <PreviewPanel
            containerRef={previewContainerRef}
            videoRef={previewVideoRef}
            transportConnected={transport !== undefined}
            playbackUrl={playbackUrl}
            previewFrame={previewFrame}
            previewFrameError={previewFrameError}
            playbackError={playbackError}
            playbackPreparing={playbackPreparing}
            isPlaying={isPlaying}
            isFullscreen={isFullscreen}
            loadState={loadState}
            currentUs={currentUs}
            durationUs={durationUs}
            revision={projection.revision}
            onSeek={seek}
            onStartPlayback={() => void startPlayback()}
            onPausePlayback={pausePlayback}
            onToggleFullscreen={() => void toggleFullscreen()}
            onVideoLoaded={onVideoLoaded}
            onVideoTimeUpdate={onVideoTimeUpdate}
            onVideoEnded={onVideoEnded}
            onVideoPlay={() => setIsPlaying(true)}
            onVideoPause={() => setIsPlaying(false)}
            onVideoError={() => setPlaybackError('真实播放媒体加载失败。')}
          />
          <div className="stage-helper"><span className="keyboard-key">Space</span> 播放 / 暂停 <span className="keyboard-key">←</span><span className="keyboard-key">→</span> 逐帧 <span className="stage-helper-divider" /> 当前定位会同步高亮转写词与时间线</div>
        </section>

        <aside className="right-panel panel">
          <div className="inspector-header"><div><p className="overline">项目状态</p><h2>粗剪工作区</h2></div></div>
          <ProjectStatusPanel projection={projection} loadState={loadState} recoveryStatus={recoveryStatus} />
          <section className="inspector-section"><div className="section-heading"><h3>当前操作</h3></div><p className="inline-empty">修改转写或删除源区间后，项目会通过 Go 保存并生成新的 revision。预览与导出始终使用当前 revision。</p></section>
        </aside>
      </main>

      <Timeline timelineState={timelineState} currentUs={currentUs} selectedWordId={selectedWordId} onSeek={seek} />

      <footer className="bottom-bar"><div className="history-actions"><button className="history-button" disabled={history.length === 0} aria-label="撤销" onClick={undo}>↶ <span>撤销</span></button><button className="history-button" disabled={future.length === 0} aria-label="重做" onClick={redo}>↷ <span>重做</span></button><span className="history-count">{history.length ? `${history.length} 个编辑` : '无未保存操作'}</span></div><div className="bottom-context"><span className="version-dot" />版本 1.0 · 本地保存</div><div className="bottom-actions"><button ref={importTriggerRef} className="secondary-button" onClick={() => { setShowImport(true); setStep('import') }}>＋ 导入素材</button><button className="primary-button export-button" onClick={() => void (exportRetryAvailable && transport !== undefined ? retryExport() : exportProject())} disabled={isExporting}>{isExporting ? <><span>导出中 {exportProgress}%</span><span className="sr-only" role="progressbar" aria-label="导出进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={exportProgress}>{exportProgress}%</span></> : exportRetryAvailable && transport !== undefined ? '重试导出 ↻' : '导出视频 ↗'}</button>{isExporting && <button className="cancel-button" onClick={() => void cancelExport()}>取消</button>}{exportOutputPath && exportStatus === 'completed' && !isExporting && <span className="export-output" role="status">输出：{exportOutputPath}</span>}</div></footer>

      {(showImport || transport === undefined) && <ImportDialog
        triggerRef={importTriggerRef}
        transport={transport}
        projectId={projection.projectId}
        onImported={async () => {
          const refreshed = await refreshProjectAndHistory()
          setSelectedWordId(refreshed.words[0]?.id ?? '')
          setWordDraft(refreshed.words[0]?.text ?? '')
            setLoadState('ready')
          setNotice({ tone: 'success', text: '项目已导入，projection 已刷新。' })
        }}
        onClose={() => { setShowImport(false); setStep('edit') }}
        onCancel={() => { setShowImport(false); setNotice({ tone: 'info', text: '已退出导入向导，当前项目仍可继续编辑。' }) }}
      />}
      {isBusy && <div className="busy-indicator" role="status"><span className="spinner" />正在准备本地预览…</div>}
    </div>
  )
}
export default App
