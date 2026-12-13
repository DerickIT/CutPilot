import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import CleanupReview, { type CleanupDecision } from './CleanupReview'
import { editorReducer, type EditorAction, type EditorState } from './model'
import { createEmptyProjection, createFixtureProjection, loadProjectProjection, type CitationItem, type KnowledgeItem, type ProjectProjection, type VisualProposal } from './project'
import { createTransport, type ProjectRecovery, type Transport, type WireTurn } from './transport'
import './styles.css'

type Step = 'import' | 'transcript' | 'scenes' | 'preview' | 'export'
type Lane = 'main' | 'overlay' | 'captions' | 'sfx' | 'bgm'
type Notice = { tone: 'success' | 'error' | 'info'; text: string }
type InspectorTab = 'assistant' | 'knowledge' | 'citations'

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
  const [projection, setProjection] = useState<ProjectProjection>(transport === undefined ? fixtureProjection : emptyProjection)
  const [loadState, setLoadState] = useState<'fixture' | 'loading' | 'ready' | 'error'>(transport === undefined ? 'fixture' : 'loading')
  const hasMainMedia = projection.items.some((item) => item.lane === 'main')
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem('cutpilot.theme') === 'light' ? 'light' : 'dark')
  const [exportOutputPath, setExportOutputPath] = useState('')
  const [projectGuideStarted, setProjectGuideStarted] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const [recoveryStatus, setRecoveryStatus] = useState<ProjectRecovery | null>(null)
  const canExport = transport === undefined || (loadState === 'ready' && hasMainMedia && recoveryStatus?.status !== 'missing_media')
  const [step, setStep] = useState<Step>('import')
  const [activeTab, setActiveTab] = useState<'transcript' | 'scenes'>('transcript')
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('assistant')
  const initialProjection = transport === undefined ? fixtureProjection : emptyProjection
  const [timelineState, setTimelineState] = useState<EditorState>(initialProjection.editorState)
  const [selectedWordId, setSelectedWordId] = useState(initialProjection.words[0]?.id ?? '')
  const [selectedOverlayId, setSelectedOverlayId] = useState(initialProjection.items.find((item) => item.lane === 'overlay')?.id ?? '')
  const [wordDraft, setWordDraft] = useState(initialProjection.words[0]?.text ?? '')
  const [isSavingWord, setIsSavingWord] = useState(false)
  const [isCuttingWord, setIsCuttingWord] = useState(false)
  const [dismissedCleanupProposalIds, setDismissedCleanupProposalIds] = useState<ReadonlySet<string>>(new Set())
  const [sourceRangeStart, setSourceRangeStart] = useState('')
  const [sourceRangeEnd, setSourceRangeEnd] = useState('')
  const [selectedTemplate, setSelectedTemplate] = useState(initialProjection.templates[0]?.id ?? '')
  const [templateFilter, setTemplateFilter] = useState('全部')
  const [showImport, setShowImport] = useState(transport === undefined)
  const isProjectGuide = transport !== undefined && loadState === 'ready' && !hasMainMedia && !projectGuideStarted
  const isImportWelcome = transport !== undefined && loadState === 'ready' && !hasMainMedia && projectGuideStarted
  const [exportProgress, setExportProgress] = useState(0)
  const [exportStatus, setExportStatus] = useState<'idle' | 'running' | 'completed' | 'failed' | 'cancelled'>('idle')
  const [exportRetryAvailable, setExportRetryAvailable] = useState(false)
  const [previewFrame, setPreviewFrame] = useState<string | null>(null)
  const [previewFrameError, setPreviewFrameError] = useState('')
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null)
  const [playbackPreparing, setPlaybackPreparing] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackError, setPlaybackError] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>({ tone: 'info', text: transport === undefined ? '本地 fixture 已加载，Wails transport 尚未连接。' : '正在从 transport 加载项目 projection…' })
  const [history, setHistory] = useState<string[]>([])
  const [future, setFuture] = useState<string[]>([])
	const [historyBusy, setHistoryBusy] = useState(false)
  const exportTimers = useRef<number[]>([])
  const exportJobId = useRef<string | null>(null)
  const exportPollGeneration = useRef(0)
  const exportCancelRequested = useRef(false)
  const exportSourceRevision = useRef<bigint | null>(null)
  const previewRequest = useRef(0)
  const playbackRequestGeneration = useRef(0)
  const playbackAutoplay = useRef(false)
  const previewVideoRef = useRef<HTMLVideoElement>(null)
  const previewContainerRef = useRef<HTMLDivElement>(null)
  const busyTimer = useRef<number | null>(null)
  const importTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === previewContainerRef.current)
    document.addEventListener('fullscreenchange', updateFullscreen)
    return () => document.removeEventListener('fullscreenchange', updateFullscreen)
  }, [])
  useEffect(() => {
    window.localStorage.setItem('cutpilot.theme', theme)
  }, [theme])


  useEffect(() => {
    let cancelled = false
    if (transport === undefined || !activeTransport.projectRecovery) return undefined
    activeTransport.projectRecovery().then((response) => {
      if (cancelled || !response.ok || !response.data) return
      setRecoveryStatus(response.data)
      if (response.data.status === 'missing_media') setNotice({ tone: 'error', text: '项目已恢复，但原始视频路径不可用。请重新关联媒体后再预览或导出。' })
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [activeTransport, transport])
  useEffect(() => {
    let cancelled = false
    if (transport === undefined) return undefined
    setLoadState('loading')
    loadProjectProjection(activeTransport)
      .then((nextProjection) => {
        if (cancelled) return
        setProjection(nextProjection)
        setTimelineState(nextProjection.editorState)
        setSelectedWordId(nextProjection.words[0]?.id ?? '')
        setWordDraft(nextProjection.words[0]?.text ?? '')
        setSelectedOverlayId(nextProjection.items.find((item) => item.lane === 'overlay')?.id ?? '')
        setSelectedTemplate(nextProjection.templates[0]?.id ?? '')
        setLoadState('ready')
        if (activeTransport.history) {
          void activeTransport.history({ projectId: nextProjection.projectId }).then((response) => {
            if (cancelled) return
            if (!response.ok || !response.data) throw new Error(formatTransportError(response.error, '项目历史读取失败。'))
            setHistory(response.data.undo.map((entry) => entry.id))
            setFuture(response.data.redo.map((entry) => entry.id))
          }).catch((error: unknown) => {
            if (!cancelled) setNotice({ tone: 'error', text: error instanceof Error ? `项目历史读取失败：${error.message}` : '项目历史读取失败。' })
          })
        }
        setNotice({ tone: 'success', text: '项目 projection 已从 transport 加载。' })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setLoadState('error')
        setNotice({ tone: 'error', text: error instanceof Error ? error.message : '项目加载失败，请重试。' })
      })
    return () => { cancelled = true }
  }, [activeTransport, transport])

  const currentUs = Number(timelineState.currentTimeUs)
  useEffect(() => {
    playbackRequestGeneration.current += 1
    playbackAutoplay.current = false
    setIsPlaying(false)
    setPlaybackPreparing(false)
    setPlaybackUrl(null)
    setPlaybackError('')
    previewVideoRef.current?.pause()
    return () => {
      playbackRequestGeneration.current += 1
      playbackAutoplay.current = false
      previewVideoRef.current?.pause()
    }
  }, [activeTransport, projection.projectId, projection.revision, transport])
  useEffect(() => {
    if (transport === undefined || loadState !== 'ready' || typeof activeTransport.inspectPreviewFrame !== 'function' || isPlaying || playbackUrl !== null) {
      if (transport === undefined || loadState === 'fixture') setPreviewFrameError('')
      if (isPlaying || playbackUrl !== null) setPreviewFrame(null)
      return undefined
    }
    const requestId = ++previewRequest.current
    const timer = window.setTimeout(() => {
      void activeTransport.inspectPreviewFrame({ projectId: projection.projectId, revision: projection.revision, timeUs: BigInt(currentUs) }).then((response) => {
        if (requestId !== previewRequest.current) return
        if (response.ok && response.data) {
          setPreviewFrame(`data:${response.data.mimeType};base64,${response.data.image}`)
          setPreviewFrameError('')
        } else {
          setPreviewFrame(null)
          setPreviewFrameError(formatTransportError(response.error, '当前 revision 暂无可用预览帧。'))
        }
      }).catch((error: unknown) => {
        if (requestId !== previewRequest.current) return
        setPreviewFrame(null)
        setPreviewFrameError(error instanceof Error ? error.message : '预览帧加载失败。')
      })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [activeTransport, currentUs, isPlaying, loadState, playbackUrl, projection.projectId, projection.revision, transport])
  useEffect(() => {
    const video = previewVideoRef.current
    if (!video || isPlaying) return
    const target = currentUs / 1_000_000
    if (Math.abs(video.currentTime - target) > 0.05) video.currentTime = target
  }, [currentUs, isPlaying, playbackUrl])
  const startPlayback = async () => {
    const video = previewVideoRef.current
    if (transport === undefined) {
      setPlaybackError('当前为 fixture 演示模式，没有真实视频可播放。请连接 Wails transport。')
      setNotice({ tone: 'info', text: 'fixture 模式仅展示预览画面；真实播放需要 Wails transport。' })
      return
    }
    if (isPlaying || playbackPreparing) return
    if (playbackUrl && video) {
      if (video.ended) {
        video.currentTime = 0
        seek(0)
      }
      try { await video.play() } catch (error: unknown) { setPlaybackError(error instanceof Error ? error.message : '视频播放失败。') }
      return
    }
    if (!activeTransport.preparePlayback || !activeTransport.getJob) {
      setPlaybackError('当前 transport 未提供真实播放能力。')
      return
    }
    previewRequest.current += 1
    const generation = ++playbackRequestGeneration.current
    playbackAutoplay.current = true
    setPlaybackPreparing(true)
    setPlaybackError('')
    setNotice({ tone: 'info', text: '正在准备真实播放媒体…' })
    try {
      const response = await activeTransport.preparePlayback({ projectId: projection.projectId, sourceRevision: projection.revision })
      if (generation !== playbackRequestGeneration.current) return
      if (!response.ok || !response.data) throw new Error(formatTransportError(response.error, '播放任务创建失败。'))
      let snapshot = response.data.job
      while (snapshot.status === 'pending' || snapshot.status === 'running') {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 250))
        if (generation !== playbackRequestGeneration.current) return
        const next = await activeTransport.getJob({ projectId: projection.projectId, id: snapshot.id })
        if (generation !== playbackRequestGeneration.current) return
        if (!next.ok || !next.data) throw new Error(formatTransportError(next.error, '播放任务状态读取失败。'))
        snapshot = next.data
      }
      if (generation !== playbackRequestGeneration.current) return
      if (snapshot.status !== 'completed') throw new Error(formatTransportError(snapshot.failure, snapshot.status === 'cancelled' ? '播放任务已取消。' : '播放任务失败。'))
      setPlaybackUrl(response.data.url)
      setPreviewFrame(null)
      setNotice({ tone: 'success', text: '真实播放媒体已准备完成。' })
    } catch (error: unknown) {
      if (generation !== playbackRequestGeneration.current) return
      playbackAutoplay.current = false
      setPlaybackError(error instanceof Error ? error.message : '播放任务失败。')
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '播放任务失败。' })
    } finally {
      if (generation === playbackRequestGeneration.current) setPlaybackPreparing(false)
    }
  }
  const pausePlayback = () => {
    playbackAutoplay.current = false
    previewVideoRef.current?.pause()
    setIsPlaying(false)
  }
  const onVideoTimeUpdate = () => {
    const video = previewVideoRef.current
    if (!video) return
    const timeUs = BigInt(Math.max(0, Math.min(durationUs, Math.round(video.currentTime * 1_000_000))))
    const word = timelineState.words.find((candidate) => candidate.startUs <= timeUs && timeUs < candidate.endUs)
    if (word && word.id !== selectedWordId) {
      setSelectedWordId(word.id)
      setWordDraft(word.text)
    }
    dispatchTimeline({ type: 'seek', timeUs })
  }
  const onVideoLoaded = () => {
    const video = previewVideoRef.current
    if (!video || !playbackAutoplay.current) return
    playbackAutoplay.current = false
    void video.play().catch((error: unknown) => setPlaybackError(error instanceof Error ? error.message : '视频播放失败。'))
  }
  const onVideoEnded = () => {
    setIsPlaying(false)
    seek(durationUs)
  }
  const toggleFullscreen = async () => {
    const container = previewContainerRef.current
    if (!container) return
    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen()
        return
      }
      if (typeof container.requestFullscreen !== 'function') {
        setNotice({ tone: 'error', text: '当前宿主不支持全屏预览。' })
        return
      }
      await container.requestFullscreen()
    } catch (error: unknown) {
      setNotice({ tone: 'error', text: error instanceof Error ? `全屏预览失败：${error.message}` : '全屏预览失败。' })
    }
  }
  const durationUs = Number(projection.durationUs)
  const visibleCleanupProposals = timelineState.proposals.filter((proposal) => !dismissedCleanupProposalIds.has(proposal.id))
  const cleanupResolved = visibleCleanupProposals.length > 0 && visibleCleanupProposals.every((proposal) => proposal.status !== 'pending')
  const suggestedTextByProposal: Readonly<Record<string, string>> = {
    'cleanup-pause': '大家好，欢迎回到今天的课程。',
    'cleanup-filler': '这一节我们用一个清晰的例子，理解如何把复杂内容讲得更简单。',
  }
  const selectedTimelineOverlay = timelineState.items.find((item) => item.id === selectedOverlayId)
  const selectedOverlayTitle = selectedTimelineOverlay?.label ?? '讲清楚复杂问题'
  const filteredTemplates = projection.templates.filter((template) => templateFilter === '全部' || template.category === templateFilter)
  const pendingProposalCount = visibleCleanupProposals.filter((proposal) => proposal.status === 'pending').length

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

  const dispatchProjectTimeline = async (action: EditorAction, historyLabel?: string) => {
    if (transport === undefined) { dispatchTimeline(action, historyLabel); return }
    const itemId = action.type === 'drag' || action.type === 'resize' ? action.id : ''
    const item = timelineState.items.find((candidate) => candidate.id === itemId)
    if (!item || item.lane === 'main') { setNotice({ tone: 'info', text: '主画面片段的剪切需要通过有效的 ripple delete 操作提交。' }); return }
    if (item.wordAnchorId) {
      setNotice({ tone: 'info', text: '锚定叠加层会随转写和 ripple 删除自动移动，当前不能独立拖动。' })
      return
    }
    const next = editorReducer(timelineState, action)
    const updated = next.items.find((candidate) => candidate.id === item.id)
    if (!updated || (updated.startUs === item.startUs && updated.endUs === item.endUs)) return
    const response = await activeTransport.dispatchTurn({ turn: { id: `${projection.projectId}:overlay.update:${item.id}:${projection.revision + 1n}`, project_id: projection.projectId, base_revision: projection.revision.toString(), actor: 'user', ops: [{ kind: 'overlay.update', overlay: { id: item.id, template_id: item.sourceId ?? item.id, lane: item.lane, start_us: updated.startUs.toString(), duration_us: (updated.endUs - updated.startUs).toString(), ...(updated.wordAnchorId ? { anchor: { word_id: updated.wordAnchorId, offset_us: '0' } } : {}) } }] } })
    if (!response.ok) { setNotice({ tone: 'error', text: formatTransportError(response.error, '时间线修改提交失败。') }); return }
    try { const refreshed = await refreshProjectAndHistory(); setNotice({ tone: 'success', text: `${historyLabel ?? '时间线修改'}已保存。` }) } catch (error: unknown) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '项目刷新失败。' }) }
  }

  const moveTimelineItem = (id: string, deltaUs: bigint) => {
    const label = timelineState.items.find((item) => item.id === id)?.label ?? '场景片段'
    void dispatchProjectTimeline({ type: 'drag', id, deltaUs }, `${label}移动`)
    setSelectedOverlayId(id)
  }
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

  const seek = (us: number) => {
    const clampedUs = Math.max(0, Math.min(durationUs, Math.round(us)))
    const video = previewVideoRef.current
    if (playbackUrl && video) video.currentTime = clampedUs / 1_000_000
    const matchingWord = timelineState.words.find((word) => word.startUs <= BigInt(clampedUs) && BigInt(clampedUs) < word.endUs)
    if (matchingWord) {
      setSelectedWordId(matchingWord.id)
      setWordDraft(matchingWord.text)
    }
    dispatchTimeline({ type: 'seek', timeUs: BigInt(clampedUs) })
  }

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


  const refreshProject = async () => {
    const refreshed = await loadProjectProjection(activeTransport)
    if (refreshed.revision !== projection.revision && exportSourceRevision.current !== null && refreshed.revision !== exportSourceRevision.current) {
      exportJobId.current = null
      exportSourceRevision.current = null
      setExportRetryAvailable(false)
    }
    setProjection(refreshed)
    setTimelineState(refreshed.editorState)
    return refreshed
  }

  const refreshProjectAndHistory = async () => {
    const refreshed = await refreshProject()
    await loadHistoryForProject(refreshed.projectId)
    return refreshed
  }

  const loadHistoryForProject = async (projectId: string) => {
    if (transport === undefined || !activeTransport.history) return
    const response = await activeTransport.history({ projectId })
    if (!response.ok || !response.data) throw new Error(formatTransportError(response.error, '历史读取失败。'))
    setHistory(response.data.undo.map((entry) => entry.id))
    setFuture(response.data.redo.map((entry) => entry.id))
  }

  const loadHistory = async () => {
    await loadHistoryForProject(projection.projectId)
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

  const clearExportTimers = () => {
    exportTimers.current.forEach((timer) => window.clearTimeout(timer))
    exportTimers.current = []
  }

  const completeRealExport = async (jobId: string, sourceRevision: bigint, outputPath: string) => {
    if (activeTransport.artifactCurrent) {
      try {
        const current = await activeTransport.artifactCurrent({ projectId: projection.projectId, id: jobId, sourceRevision })
        if (!current.ok || !current.data?.current) {
          setExportStatus('failed')
          setExportRetryAvailable(false)
          setNotice({ tone: 'error', text: current.ok ? '导出完成，但输出 artifact 未通过 current 校验。' : `导出完成，但 artifact current 校验失败：${formatTransportError(current.error, '输出未通过 current 校验。')}` })
          return false
        }
      } catch (error: unknown) {
        setExportStatus('failed')
        setExportRetryAvailable(false)
        setNotice({ tone: 'error', text: `导出完成，但 artifact current 校验失败：${error instanceof Error ? error.message : '输出未通过 current 校验。'}` })
        return false
      }
    }
    setExportStatus('completed')
    setExportRetryAvailable(false)
    setNotice({ tone: 'success', text: `导出完成：${outputPath}` })
    return true
  }

  const simulateExport = () => {
    clearExportTimers()
    setExportStatus('running')
    setIsExporting(true)
    setExportProgress(12)
    setNotice({ tone: 'info', text: '当前为演示项目，正在模拟导出流程；真实项目会调用 Go 渲染任务。' })
    exportTimers.current = [
      window.setTimeout(() => setExportProgress(44), 350),
      window.setTimeout(() => setExportProgress(76), 700),
      window.setTimeout(() => {
        setExportProgress(100)
        setIsExporting(false)
        setExportStatus('completed')
        setNotice({ tone: 'success', text: '本地预览导出已完成。' })
        exportTimers.current = []
      }, 1100),
    ]
  }

  const cancelRealExportJob = async (jobId: string) => {
    if (!activeTransport.cancelJob) throw new Error('当前 transport 不支持取消导出。')
    const response = await activeTransport.cancelJob({ projectId: projection.projectId, id: jobId })
    if (!response.ok || !response.data) throw new Error(formatTransportError(response.error, '取消导出失败，任务仍在运行。'))
    setExportProgress(response.data.progress)
    if (response.data.status === 'cancelled') {
      exportPollGeneration.current += 1
      setExportStatus('cancelled')
      setExportRetryAvailable(true)
      setIsExporting(false)
      setNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' })
      exportJobId.current = response.data.id
    } else {
      exportCancelRequested.current = false
      setNotice({ tone: 'info', text: `任务当前状态为 ${response.data.status}，继续等待结束。` })
    }
  }

  const exportProject = async () => {
    if (isExporting) return
    if (!canExport) {
      setShowImport(true)
      setStep('import')
      setNotice({ tone: 'info', text: loadState === 'ready' ? '请先导入视频，再开始导出。' : '项目尚未加载完成，暂时不能导出。' })
      return
    }
    setStep('export')
    if (transport === undefined || !activeTransport.exportProject || !activeTransport.getJob) {
      simulateExport()
      return
    }
    clearExportTimers()
    const generation = ++exportPollGeneration.current
    exportCancelRequested.current = false
    const sourceRevision = projection.revision
    exportSourceRevision.current = sourceRevision
    exportJobId.current = null
    setExportStatus('running')
    setExportRetryAvailable(false)
    setIsExporting(true)
    setExportOutputPath('')
    setExportProgress(0)
    try {
      const response = await activeTransport.exportProject({ projectId: projection.projectId, sourceRevision })
      if (!response.ok || !response.data) {
        setExportStatus('failed')
        setExportRetryAvailable(false)
        setNotice({ tone: 'error', text: formatTransportError(response.error, '导出任务创建失败。') })
        return
      }
      const { job, outputPath } = response.data
      if (generation !== exportPollGeneration.current) return
      exportJobId.current = job.id
      if (exportCancelRequested.current) {
        await cancelRealExportJob(job.id)
        return
      }
      setExportOutputPath(outputPath)
      setExportProgress(job.progress)
      setNotice({ tone: 'info', text: '导出任务已排队。' })
      let snapshot = job
      while (snapshot.status !== 'completed' && snapshot.status !== 'failed' && snapshot.status !== 'cancelled') {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 250))
        if (generation !== exportPollGeneration.current) return
        const next = await activeTransport.getJob({ projectId: projection.projectId, id: job.id })
        if (!next.ok || !next.data) throw new Error(formatTransportError(next.error, '导出任务状态读取失败。'))
        snapshot = next.data
        setExportProgress(snapshot.progress)
      }
      if (snapshot.status === 'completed') {
        if (await completeRealExport(snapshot.id, sourceRevision, outputPath)) exportJobId.current = null
      } else if (snapshot.status === 'cancelled') {
        setExportStatus('cancelled')
        setExportRetryAvailable(true)
        setNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' })
      } else {
        setExportStatus('failed')
        setExportRetryAvailable(Boolean(snapshot.failure?.retryable))
        setNotice({ tone: 'error', text: formatTransportError(snapshot.failure, '导出任务失败。') })
      }
    } catch (error: unknown) {
      setExportStatus('failed')
      setExportRetryAvailable(Boolean(exportJobId.current))
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '导出任务失败。可以重试。' })
    } finally {
      setIsExporting(false)
    }
  }

  const retryExport = async () => {
    if (transport === undefined || !activeTransport.retryJob || !exportRetryAvailable || !exportJobId.current || isExporting) return
    const jobId = exportJobId.current
    const generation = ++exportPollGeneration.current
    const sourceRevision = exportSourceRevision.current ?? projection.revision
    setExportStatus('running')
    setExportRetryAvailable(false)
    setIsExporting(true)
    setExportProgress(0)
    try {
      const response = await activeTransport.retryJob({ projectId: projection.projectId, id: jobId, baseRevision: projection.revision })
      if (!response.ok || !response.data) {
        setExportStatus('failed')
        setExportRetryAvailable(true)
        setNotice({ tone: 'error', text: formatTransportError(response.error, '导出重试失败。') })
        return
      }
      setNotice({ tone: 'info', text: '导出任务已重新排队。' })
      let snapshot = response.data
      exportJobId.current = snapshot.id
      setExportProgress(snapshot.progress)
      while (snapshot.status !== 'completed' && snapshot.status !== 'failed' && snapshot.status !== 'cancelled') {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 250))
        if (generation !== exportPollGeneration.current) return
        const next = await activeTransport.getJob?.({ projectId: projection.projectId, id: jobId })
        if (!next?.ok || !next.data) throw new Error(next?.error?.message ?? '导出任务状态读取失败。')
        snapshot = next.data
        setExportProgress(snapshot.progress)
      }
      if (snapshot.status === 'completed') {
        if (await completeRealExport(snapshot.id, sourceRevision, exportOutputPath)) exportJobId.current = null
      } else if (snapshot.status === 'cancelled') {
        setExportStatus('cancelled')
        setExportRetryAvailable(true)
        setNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' })
      } else {
        setExportStatus('failed')
        setExportRetryAvailable(Boolean(snapshot.failure?.retryable))
        setNotice({ tone: 'error', text: formatTransportError(snapshot.failure, '导出任务失败。') })
      }
    } catch (error: unknown) {
      setExportStatus('failed')
      setExportRetryAvailable(Boolean(exportJobId.current))
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '导出重试失败。可以重试。' })
    } finally {
      setIsExporting(false)
    }
  }

  const cancelExport = async () => {
    clearExportTimers()
    const jobId = exportJobId.current
    if (!jobId && isExporting && transport !== undefined) {
      exportCancelRequested.current = true
      setNotice({ tone: 'info', text: '正在创建导出任务，创建完成后会立即取消…' })
      return
    }
    if (!jobId || transport === undefined || !activeTransport.cancelJob) {
      exportPollGeneration.current += 1
      exportJobId.current = null
      setIsExporting(false)
      setExportProgress(0)
      setExportStatus('cancelled')
      setExportRetryAvailable(false)
      setNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' })
      return
    }
    setNotice({ tone: 'info', text: '正在取消导出任务…' })
    try {
      await cancelRealExportJob(jobId)
    } catch (error: unknown) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '取消导出失败，任务仍在运行。' })
    }
  }

  const addTemplate = async () => {
    const template = projection.templates.find((item) => item.id === selectedTemplate)
    if (!template) return
    const lane = template.category === '标题' ? 'overlay' : 'captions'
    const durationUs = 1_500_000n
    const startAt = BigInt(currentUs)
    const laneItems = timelineState.items.filter((item) => item.lane === lane)
    const sortedItems = [...laneItems].sort((left, right) => left.startUs < right.startUs ? -1 : left.startUs > right.startUs ? 1 : 0)
    let startUs = startAt
    for (const item of sortedItems) {
      if (startUs + durationUs <= item.startUs) break
      if (startUs < item.endUs) startUs = item.endUs
    }
    if (startUs + durationUs > timelineState.durationUs) {
      setNotice({ tone: 'error', text: '当前时间线没有足够的空段放置该模板。请先移动播放头或调整片段。' })
      return
    }
    let suffix = 1
    while (timelineState.items.some((item) => item.id === `fixture-template-${suffix}`)) suffix += 1
    const itemId = `fixture-template-${suffix}`
    if (transport !== undefined) {
      const response = await activeTransport.dispatchTurn({
        turn: {
          id: `turn-overlay-${itemId}`,
          project_id: projection.projectId,
          base_revision: projection.revision.toString(),
          actor: 'user',
          ops: [{
            kind: 'overlay.add',
            overlay: {
              id: itemId,
              template_id: template.id,
              lane,
              start_us: startUs.toString(),
              duration_us: durationUs.toString(),
            },
          }],
        },
      })
      if (!response.ok) {
        setNotice({ tone: 'error', text: formatTransportError(response.error, '模板提交失败。') })
        return
      }
      try {
        const refreshed = await refreshProjectAndHistory()
        setSelectedOverlayId(itemId)
        setSelectedTemplate(refreshed.templates[0]?.id ?? selectedTemplate)
        setNotice({ tone: 'success', text: `已将「${template.title}」提交到项目。` })
      } catch (error: unknown) {
        setNotice({ tone: 'error', text: error instanceof Error ? error.message : '项目刷新失败。' })
      }
    } else {
      const added = dispatchTimeline({ type: 'addTimelineItem', item: { id: itemId, lane, label: template.title, startUs, endUs: startUs + durationUs, sourceId: template.id } }, `加入模板：${template.title}`)
      if (!added) return
      setSelectedOverlayId(itemId)
      setNotice({ tone: 'success', text: `已将「${template.title}」加入本地 fixture 场景；尚未提交到 Go project。` })
    }
    setStep('scenes')
    setActiveTab('scenes')
  }
  const rejectVisualProposal = async (proposalId: string) => {
    const item = timelineState.items.find((candidate) => candidate.id === proposalId)
    if (!item) return
    if (transport === undefined) {
      setTimelineState((current) => ({ ...current, items: current.items.filter((candidate) => candidate.id !== proposalId) }))
      setNotice({ tone: 'info', text: `已拒绝「${item.label}」视觉建议。` })
      return
    }
    const response = await activeTransport.dispatchTurn({ turn: { id: `${projection.projectId}:overlay.remove:${proposalId}:${projection.revision + 1n}`, project_id: projection.projectId, base_revision: projection.revision.toString(), actor: 'user', ops: [{ kind: 'overlay.remove', id: proposalId }] } })
    if (!response.ok) {
      setNotice({ tone: 'error', text: formatTransportError(response.error, '拒绝视觉建议失败。') })
      return
    }
    await refreshProjectAndHistory()
    setNotice({ tone: 'success', text: `已拒绝「${item.label}」视觉建议。` })
  }

  const resolveCleanup = async (proposalIds: readonly string[], decision: CleanupDecision) => {
    if (transport !== undefined) {
      if (decision === 'reject') {
        setDismissedCleanupProposalIds((current) => new Set([...current, ...proposalIds]))
        setNotice({ tone: 'info', text: '已暂时隐藏所选自动清理建议；项目内容未改变。' })
        return
      }
      if (decision === 'restore') {
        setNotice({ tone: 'info', text: '真实项目的已应用建议通过撤销恢复。' })
        return
      }
      const proposals = visibleCleanupProposals.filter((proposal) => proposalIds.includes(proposal.id))
      const ranges = proposals.map((proposal) => proposal.sourceRange).filter((range): range is { readonly startUs: bigint; readonly endUs: bigint } => range !== undefined)
      if (ranges.length !== proposals.length || ranges.length === 0) {
        setNotice({ tone: 'error', text: '该建议缺少有效源时间范围，无法安全应用。' })
        return
      }
      const ordered = [...ranges].sort((left, right) => left.startUs < right.startUs ? -1 : left.startUs > right.startUs ? 1 : 0)
      if (ordered.some((range, index) => index > 0 && range.startUs < ordered[index - 1].endUs)) {
        setNotice({ tone: 'error', text: '所选建议的源时间范围重叠，请逐条应用。' })
        return
      }
      setIsCuttingWord(true)
      try {
        const response = await activeTransport.dispatchTurn({ turn: {
          id: `${projection.projectId}:auto-clean:${projection.revision + 1n}`,
          project_id: projection.projectId,
          base_revision: projection.revision.toString(),
          actor: 'automation.reviewed',
          ops: ordered.map((range) => ({ kind: 'clip.ripple_delete_range', source: { start_us: range.startUs.toString(), end_us: range.endUs.toString() } })),
        } })
        if (!response.ok) throw new Error(formatTransportError(response.error, '自动清理建议应用失败。'))
        await refreshProjectAndHistory()
        setNotice({ tone: 'success', text: `已应用 ${proposals.length} 条自动清理建议，可通过撤销恢复。` })
      } catch (error: unknown) {
        setNotice({ tone: 'error', text: error instanceof Error ? error.message : '自动清理建议应用失败。' })
      } finally {
        setIsCuttingWord(false)
      }
      return
    }
    const label = decision === 'accept' ? '确认清理建议' : decision === 'reject' ? '拒绝清理建议' : '恢复清理建议'
    const changed = dispatchTimeline({ type: 'resolveCleanupProposals', proposalIds, decision }, `${label}${proposalIds.length === 1 ? `：${proposalIds[0]}` : `（${proposalIds.length} 项）`}`)
    if (!changed) return
    setNotice({ tone: decision === 'accept' ? 'success' : 'info', text: decision === 'accept' ? '清理建议已确认，原始转写仍保留在版本记录中。' : decision === 'reject' ? '已拒绝清理建议，原始转写保持不变。' : '清理建议已恢复为待确认状态。' })
  }

  const resolveSingleCleanup = (proposalId: string, decision: CleanupDecision) => {
    void resolveCleanup([proposalId], decision)
  }

  useEffect(() => () => {
    clearExportTimers()
    if (busyTimer.current !== null) window.clearTimeout(busyTimer.current)
  }, [])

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
    if (nextStep === 'import') {
      setShowImport(true)
      return
    }
    if (nextStep === 'transcript') setActiveTab('transcript')
    if (nextStep === 'scenes') setActiveTab('scenes')
  }

  if (isProjectGuide) {
    return <ProjectGuide theme={theme} onToggleTheme={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} onStart={() => setProjectGuideStarted(true)} />
  }
  if (isImportWelcome) {
    return <ImportWelcome theme={theme} onToggleTheme={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} transport={activeTransport} projectId={projection.projectId} onImported={async () => {
      const refreshed = await refreshProjectAndHistory()
      setSelectedWordId(refreshed.words[0]?.id ?? '')
      setWordDraft(refreshed.words[0]?.text ?? '')
      setSelectedOverlayId(refreshed.items.find((item) => item.lane === 'overlay')?.id ?? '')
      setSelectedTemplate(refreshed.templates[0]?.id ?? '')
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
            <button role="tab" aria-selected={activeTab === 'transcript'} className={activeTab === 'transcript' ? 'tab is-active' : 'tab'} onClick={() => setActiveTab('transcript')}>转写 <span>{timelineState.words.length}</span></button>
            <button role="tab" aria-selected={activeTab === 'scenes'} className={activeTab === 'scenes' ? 'tab is-active' : 'tab'} onClick={() => setActiveTab('scenes')}>场景 <span>{timelineState.items.filter((item) => item.lane === 'overlay' || item.lane === 'captions').length}</span></button>
          </div>
          {activeTab === 'transcript' ? (
            <TranscriptPanel
              words={timelineState.words}
              selectedWordId={selectedWordId}
              onSelect={selectWord}
              wordDraft={wordDraft}
              onWordDraftChange={setWordDraft}
              onSaveWord={saveWord}
              isSavingWord={isSavingWord}
              cleanupResolved={cleanupResolved}
              pendingCleanupCount={pendingProposalCount}
              onResolve={() => void resolveCleanup(timelineState.proposals.filter((proposal) => proposal.status === 'pending').map((proposal) => proposal.id), 'accept')}
              onRestore={() => void resolveCleanup(timelineState.proposals.filter((proposal) => proposal.status !== 'pending').map((proposal) => proposal.id), 'restore')}
              onRippleDelete={transport === undefined ? undefined : rippleDeleteSelectedWord}
              onSourceRangeDelete={transport === undefined ? undefined : rippleDeleteSourceRange}
              sourceRangeStart={sourceRangeStart}
              sourceRangeEnd={sourceRangeEnd}
              onSourceRangeStartChange={setSourceRangeStart}
              onSourceRangeEndChange={setSourceRangeEnd}
              isCuttingWord={isCuttingWord}
              showFixtureCleanup={transport === undefined}
            />
          ) : <ScenesPanel timelineItems={timelineState.items} onSelectOverlay={(id, start) => { setSelectedOverlayId(id); seek(start) }} />}
          <div className="left-footer"><span className="audio-icon">◉</span><div><strong>{projection.assetName}</strong><small>{formatTime(durationUs)} · {projection.aspectRatio}</small></div></div>
        </aside>

        <section className="center-stage">
          <div className="stage-toolbar">
            <div className="stage-location"><span className="breadcrumb-muted">项目 / </span>{projection.title} <span className="save-state">· {loadState === 'error' ? '加载失败' : loadState === 'loading' ? '加载中' : loadState === 'ready' ? '已保存' : '本地演示'}</span></div>
          </div>
          <div ref={previewContainerRef} className="preview-card">
            <div className="preview-canvas" role="img" aria-label={`预览画面，当前时间 ${formatTime(currentUs)}`}>
              {playbackUrl ? <video ref={previewVideoRef} src={playbackUrl} aria-label="真实播放预览" onLoadedMetadata={onVideoLoaded} onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)} onTimeUpdate={onVideoTimeUpdate} onEnded={onVideoEnded} onError={() => setPlaybackError('真实播放媒体加载失败。')} /> : previewFrame ? <img src={previewFrame} alt={`项目 revision ${projection.revision.toString()} 的预览帧`} /> : transport === undefined ? <><div className="preview-grid" /><div className="preview-person"><div className="person-head" /><div className="person-body" /></div><div className="preview-copy"><span className="preview-kicker">CHAPTER 01</span><strong>{selectedOverlayTitle}</strong><span className="preview-caption">把复杂内容讲得更简单</span></div><div className="preview-fallback">FIXTURE FRAME</div></> : <div className="preview-fallback" role="status">{loadState === 'loading' ? '正在加载项目…' : loadState === 'error' ? '项目加载失败' : playbackError || previewFrameError || (playbackPreparing ? '正在准备真实播放媒体…' : '正在加载预览帧…')}</div>}
            </div>
            {playbackError && <p role="alert">{playbackError}</p>}
            <div className="preview-controls">
			  <button className="round-control" aria-label="上一帧" onClick={() => seek(currentUs - 33_333)}>‹</button><button className="play-button" aria-label={isPlaying ? '暂停预览' : '播放预览'} onClick={() => isPlaying ? pausePlayback() : void startPlayback()} disabled={playbackPreparing}>{isPlaying ? 'Ⅱ' : '▶'}</button><button className="round-control" aria-label="下一帧" onClick={() => seek(currentUs + 33_333)}>›</button>
              <span className="preview-time">{formatTime(currentUs)} <i>/</i> {formatTime(durationUs)}</span>
              <button className="fullscreen-button" aria-label={isFullscreen ? '退出全屏预览' : '全屏预览'} onClick={() => void toggleFullscreen()}>{isFullscreen ? '⛶' : '⛶'}</button>
            </div>
          </div>
          <div className="stage-helper"><span className="keyboard-key">Space</span> 播放 / 暂停 <span className="keyboard-key">←</span><span className="keyboard-key">→</span> 逐帧 <span className="stage-helper-divider" /> 当前定位会同步高亮转写词与时间线</div>
        </section>

        <aside className="right-panel panel">
          <div className="inspector-header"><div><p className="overline">检查器</p><h2>{inspectorTab === 'knowledge' ? '知识点' : inspectorTab === 'citations' ? '引用状态' : step === 'scenes' ? '场景与模板' : 'AI 助手'}</h2></div></div>
          {transport === undefined && <div className="inspector-tabs" role="tablist" aria-label="检查器视图">
            {([['assistant', '助手'], ['knowledge', '知识点'], ['citations', '引用']] as const).map(([tab, label]) => <button key={tab} role="tab" aria-selected={inspectorTab === tab} className={inspectorTab === tab ? 'inspector-tab is-active' : 'inspector-tab'} onClick={() => setInspectorTab(tab)}>{label}</button>)}
          </div>}
          {transport !== undefined ? <>
            <ProjectStatusPanel projection={projection} loadState={loadState} recoveryStatus={recoveryStatus} />
            {loadState === 'ready' && <section className="inspector-section"><div className="section-heading"><h3>自动剪辑效果 <span className="count-badge">{projection.visualProposals.length}</span></h3></div><VisualProposalList proposals={projection.visualProposals} onReject={rejectVisualProposal} /></section>}
            {loadState === 'ready' && <section className="inspector-section"><div className="section-heading"><h3>自动清理建议 <span className="count-badge">{pendingProposalCount}</span></h3>{pendingProposalCount > 1 && <button className="primary-button small" onClick={() => void resolveCleanup(visibleCleanupProposals.filter((proposal) => proposal.status === 'pending').map((proposal) => proposal.id), 'accept')} disabled={isCuttingWord}>接受全部</button>}</div><CleanupReview proposals={visibleCleanupProposals} words={timelineState.words} suggestedTextByProposal={suggestedTextByProposal} onDecision={resolveSingleCleanup} /></section>}
          </> : inspectorTab === 'assistant' ? <>
            <div className="assistant-card"><div className="assistant-icon">✦</div><div><strong>保持你的编辑主动权</strong><p>建议会先进入待确认区，不会自动修改原始内容。</p></div></div>
            <section className="inspector-section"><div className="section-heading"><h3>待处理建议 <span className="count-badge">{pendingProposalCount}</span></h3></div><CleanupReview proposals={visibleCleanupProposals} words={timelineState.words} suggestedTextByProposal={suggestedTextByProposal} onDecision={resolveSingleCleanup} /></section>
            <VisualProposalList proposals={projection.visualProposals} />
            <section className="inspector-section"><div className="section-heading"><h3>模板库</h3><button className="text-button" onClick={() => setTemplateFilter('全部')}>管理</button></div><div className="filter-row">{['全部', '标题', '重点', '结构'].map((filter) => <button key={filter} className={templateFilter === filter ? 'filter-chip is-active' : 'filter-chip'} onClick={() => setTemplateFilter(filter)}>{filter}</button>)}</div><div className="template-list">{filteredTemplates.slice(0, 3).map((template) => <button key={template.id} className={`template-card ${selectedTemplate === template.id ? 'is-selected' : ''}`} onClick={() => setSelectedTemplate(template.id)}><span className={`template-thumb ${template.accent}`}><span>{template.category}</span></span><span className="template-info"><strong>{template.title}</strong><small>{template.description}</small><em>{template.offline ? '离线可用' : '需 transport'} · {template.slots.length} 个槽位</em></span></button>)}{filteredTemplates.length === 0 && <div className="inline-empty">当前筛选没有可用模板。<button className="text-button" onClick={() => setTemplateFilter('全部')}>显示全部</button></div>}</div><button className="primary-button full-width" onClick={addTemplate} disabled={!selectedTemplate || filteredTemplates.length === 0}>＋ 添加到场景</button></section>
          </> : inspectorTab === 'knowledge' ? <KnowledgePanel items={projection.knowledge} /> : <CitationPanel items={projection.citations} />}
        </aside>
      </main>

      <Timeline timelineState={timelineState} currentUs={currentUs} selectedWordId={selectedWordId} selectedOverlayId={selectedOverlayId} onSeek={seek} onEdit={dispatchProjectTimeline} onMoveItem={moveTimelineItem} onSelectOverlay={(id) => { setSelectedOverlayId(id); setStep('scenes') }} />

      <footer className="bottom-bar"><div className="history-actions"><button className="history-button" disabled={history.length === 0} aria-label="撤销" onClick={undo}>↶ <span>撤销</span></button><button className="history-button" disabled={future.length === 0} aria-label="重做" onClick={redo}>↷ <span>重做</span></button><span className="history-count">{history.length ? `${history.length} 个编辑` : '无未保存操作'}</span></div><div className="bottom-context"><span className="version-dot" />版本 1.0 · 本地保存</div><div className="bottom-actions"><button ref={importTriggerRef} className="secondary-button" onClick={() => { setShowImport(true); setStep('import') }}>＋ 导入素材</button><button className="primary-button export-button" onClick={() => void (exportRetryAvailable && transport !== undefined ? retryExport() : exportProject())} disabled={isExporting}>{isExporting ? <><span>导出中 {exportProgress}%</span><span className="sr-only" role="progressbar" aria-label="导出进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={exportProgress}>{exportProgress}%</span></> : exportRetryAvailable && transport !== undefined ? '重试导出 ↻' : '导出视频 ↗'}</button>{isExporting && <button className="cancel-button" onClick={() => void cancelExport()}>取消</button>}{exportOutputPath && exportStatus === 'completed' && !isExporting && <span className="export-output" role="status">输出：{exportOutputPath}</span>}</div></footer>

      {(showImport || transport === undefined) && <ImportDialog
        triggerRef={importTriggerRef}
        transport={transport}
        projectId={projection.projectId}
        onImported={async () => {
          const refreshed = await refreshProjectAndHistory()
          setSelectedWordId(refreshed.words[0]?.id ?? '')
          setWordDraft(refreshed.words[0]?.text ?? '')
          setSelectedOverlayId(refreshed.items.find((item) => item.lane === 'overlay')?.id ?? '')
          setSelectedTemplate(refreshed.templates[0]?.id ?? '')
          setLoadState('ready')
          setNotice({ tone: 'success', text: '项目已导入，projection 已刷新。' })
        }}
        onClose={() => { setShowImport(false); setStep('transcript') }}
        onCancel={() => { setShowImport(false); setNotice({ tone: 'info', text: '已退出导入向导，当前项目仍可继续编辑。' }) }}
      />}
      {isBusy && <div className="busy-indicator" role="status"><span className="spinner" />正在准备本地预览…</div>}
    </div>
  )
}

function ProjectStatusPanel({ projection, loadState, recoveryStatus }: { projection: ProjectProjection; loadState: 'fixture' | 'loading' | 'ready' | 'error'; recoveryStatus: ProjectRecovery | null }) {
  const hasMedia = projection.items.some((item) => item.lane === 'main')
  const recoveryText = recoveryStatus?.status === 'missing_media' ? '原始视频不可用，请重新关联媒体。' : hasMedia ? '当前项目已恢复，可以继续编辑文稿、调整效果、预览和导出。' : '当前项目还没有媒体，请先导入视频和普通文稿。'
  return <div className="project-status-panel">
    <div className="panel-intro"><span className="fixture-tag">{loadState === 'loading' ? 'TRANSPORT / LOADING' : loadState === 'error' ? 'TRANSPORT / ERROR' : hasMedia ? 'PROJECT / READY' : 'PROJECT / EMPTY'}</span><p>{loadState === 'loading' ? '正在读取本地项目…' : loadState === 'error' ? '项目读取失败，请先查看顶部错误信息。' : recoveryText}</p></div>
    <dl className="project-stats"><div><dt>项目</dt><dd>{recoveryStatus?.projectId ?? projection.projectId}</dd></div><div><dt>版本</dt><dd>{projection.revision.toString()}</dd></div><div><dt>转写词</dt><dd>{projection.words.length}</dd></div><div><dt>媒体</dt><dd>{hasMedia ? projection.assetName : '未导入'}</dd></div></dl>
  </div>
}

function TranscriptPanel({ words, selectedWordId, onSelect, wordDraft, onWordDraftChange, onSaveWord, isSavingWord, cleanupResolved, pendingCleanupCount, onResolve, onRestore, onRippleDelete, onSourceRangeDelete, sourceRangeStart, sourceRangeEnd, onSourceRangeStartChange, onSourceRangeEndChange, isCuttingWord, showFixtureCleanup }: { words: readonly { id: string; text: string; startUs: bigint; endUs: bigint }[]; selectedWordId: string; onSelect: (id: string, start: number) => void; wordDraft: string; onWordDraftChange: (value: string) => void; onSaveWord: () => void; isSavingWord: boolean; cleanupResolved: boolean; pendingCleanupCount: number; onResolve: () => void; onRestore: () => void; onRippleDelete?: () => void; onSourceRangeDelete?: () => void; sourceRangeStart?: string; sourceRangeEnd?: string; onSourceRangeStartChange?: (value: string) => void; onSourceRangeEndChange?: (value: string) => void; isCuttingWord?: boolean; showFixtureCleanup: boolean }) {
  const [query, setQuery] = useState('')
  const visibleWords = useMemo(() => {
    if (!query) return words
    const text = words.map((word) => word.text).join('')
    const ranges: { start: number; end: number }[] = []
    for (let start = text.indexOf(query); start >= 0; start = text.indexOf(query, start + 1)) {
      ranges.push({ start, end: start + query.length })
    }
    let cursor = 0
    return words.filter((word) => {
      const start = cursor
      cursor += word.text.length
      return ranges.some((range) => start < range.end && cursor > range.start)
    })
  }, [query, words])
  return <div className="transcript-panel">
    <div className="transcript-meta"><span>{words.length} 个转写词</span><input type="search" aria-label="搜索转写" placeholder="搜索转写" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    <div className="transcript-scroll">{words.length === 0 ? <div className="inline-empty transcript-empty">尚未导入转写。请点击顶部“导入”选择 timed JSON。</div> : visibleWords.map((word) => <button key={word.id} className={`word ${selectedWordId === word.id ? 'is-current' : ''}`} onClick={() => onSelect(word.id, Number(word.startUs))} aria-label={`选择转写词 ${word.text}`}>{word.text}</button>)}</div>
    <div className="word-editor">
      <label htmlFor="transcript-word-editor">编辑选中词</label>
      <div className="word-editor-row"><input id="transcript-word-editor" aria-label="编辑选中词" value={wordDraft} onChange={(event) => onWordDraftChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void onSaveWord() } }} /><button className="primary-button small" onClick={() => void onSaveWord()} disabled={isSavingWord || wordDraft.trim().length === 0}>{isSavingWord ? '保存中…' : '保存文字'}</button></div>
      {onRippleDelete && <button className="secondary-button small word-ripple-button" onClick={() => void onRippleDelete()} disabled={isCuttingWord || !selectedWordId}>{isCuttingWord ? '删除并拼接中…' : '删除所选词并 ripple 拼接'}</button>}
      {onSourceRangeDelete && <div className="source-range-editor"><label htmlFor="source-range-start">按源时间删除并 ripple</label><div className="source-range-row"><input id="source-range-start" aria-label="源区间开始微秒" inputMode="numeric" value={sourceRangeStart ?? ''} onChange={(event) => onSourceRangeStartChange?.(event.target.value)} placeholder="开始微秒" /><input aria-label="源区间结束微秒" inputMode="numeric" value={sourceRangeEnd ?? ''} onChange={(event) => onSourceRangeEndChange?.(event.target.value)} placeholder="结束微秒" /><button className="secondary-button small" onClick={() => void onSourceRangeDelete()} disabled={isCuttingWord}>{isCuttingWord ? '处理中…' : '删除区间'}</button></div></div>}
    </div>
    {showFixtureCleanup ? !cleanupResolved ? <div className="cleanup-card"><div className="cleanup-title"><span className="sparkle">✦</span><strong>清理建议</strong><span className="count-badge">{pendingCleanupCount}</span></div><p>发现 {pendingCleanupCount} 处可能的停顿或语气词。原文不会被删除。</p><div className="diff-row"><span className="diff-label">原文</span><span>大家好，欢迎回到今天的课程</span></div><div className="diff-row suggested"><span className="diff-label">建议</span><span>大家好，欢迎回到今天的课程</span><em>保留停顿</em></div><div className="cleanup-actions"><button className="primary-button small" onClick={onResolve}>确认 {pendingCleanupCount} 项</button><button className="text-button" onClick={onRestore}>稍后处理</button></div></div> : <div className="resolved-card"><span>✓</span><div><strong>建议已处理</strong><small>可从撤销或版本记录恢复</small></div><button className="text-button" onClick={onRestore}>恢复</button></div> : <div className="inline-empty">当前项目没有可审核的自动清理建议。选择转写词后，可删除其源区间并 ripple 拼接。</div>}
  </div>
}

function ScenesPanel({ timelineItems, onSelectOverlay }: { timelineItems: readonly { id: string; lane: Lane; label: string; startUs: bigint; endUs: bigint }[]; onSelectOverlay: (id: string, start: number) => void }) {
  const sceneItems = timelineItems.filter((item) => item.lane === 'overlay' || item.lane === 'captions')
  return <div className="scenes-panel"><div className="scene-list-label">时间线场景</div>{sceneItems.map((item) => <button className="scene-row" key={item.id} onClick={() => onSelectOverlay(item.id, Number(item.startUs))}><span className="scene-thumbnail">✦</span><span><strong>{item.label}</strong><small>{formatTime(Number(item.startUs))} · {formatTime(Number(item.endUs))}</small></span><span className="scene-chevron">›</span></button>)}</div>
}

function VisualProposalList({ proposals, onReject }: { proposals: readonly VisualProposal[]; onReject?: (proposalId: string) => void }) {
  return <section className="inspector-section proposal-section"><div className="section-heading"><h3>视觉建议 <span className="count-badge">{proposals.filter((proposal) => proposal.status === 'pending').length}</span></h3><span className="muted-label">可审阅效果</span></div>{proposals.length === 0 ? <div className="inline-empty">当前没有新的视觉建议。</div> : proposals.map((proposal) => <article className="visual-proposal" key={proposal.id}><div className="visual-proposal-header"><strong>{proposal.title}</strong><span className="confidence">待应用</span></div><p>{proposal.reason}</p><small>{proposal.transcriptRange}</small><div className="visual-proposal-actions"><button className="primary-button small" onClick={() => onReject?.(proposal.id)}>保留效果</button><button className="text-button" onClick={() => onReject?.(proposal.id)}>拒绝</button></div></article>)}</section>
}

function KnowledgePanel({ items }: { items: readonly KnowledgeItem[] }) {
  return <div className="inspector-panel-content"><div className="panel-intro"><span className="fixture-tag">FIXTURE / MOCK</span><p>知识点来自当前转写分析，确认前不会改变项目内容。</p></div>{items.map((item) => <article className="knowledge-card" key={item.id}><div className="knowledge-card-header"><strong>{item.title}</strong><span className={`review-state ${item.status}`}>{item.status === 'approved' ? '已确认' : '待确认'}</span></div><p>{item.summary}</p><small>{item.transcriptRange}</small><span className="muted-label">待接入项目操作</span></article>)}</div>
}

function CitationPanel({ items }: { items: readonly CitationItem[] }) {
  return <div className="inspector-panel-content"><div className="panel-intro"><span className="fixture-tag">FIXTURE / MOCK</span><p>引用状态只描述当前可见来源，不生成未经验证的外部引用。</p></div>{items.map((item) => <article className="citation-card" key={item.id}><div className="knowledge-card-header"><strong>{item.label}</strong><span className={`review-state ${item.status}`}>{item.status === 'verified' ? '已验证' : item.status === 'needs-review' ? '需复核' : '未检查'}</span></div><p>{item.source}</p><span className="muted-label">待接入项目操作</span></article>)}</div>
}

function Timeline({ timelineState, currentUs, selectedWordId, selectedOverlayId, onSeek, onEdit, onMoveItem, onSelectOverlay }: { timelineState: EditorState; currentUs: number; selectedWordId: string; selectedOverlayId: string; onSeek: (us: number) => void; onEdit: (action: EditorAction, historyLabel?: string) => void; onMoveItem: (id: string, deltaUs: bigint) => void; onSelectOverlay: (id: string) => void }) {
  const [scale, setScale] = useState(1)
  const duration = Number(timelineState.durationUs)
  const selectedWord = timelineState.words.find((word) => word.id === selectedWordId)
  const ticks = useMemo(() => Array.from({ length: 11 }, (_, index) => index), [])
  const [drag, setDrag] = useState<{ id: string; mode: 'move' | 'start' | 'end'; startX: number; layout: { left: number; width: number }; originLayout: { left: number; width: number }; baseStartUs: bigint; baseEndUs: bigint } | null>(null)
  const updateHandleFromKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, id: string, edge: 'start' | 'end') => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const step = event.shiftKey ? 250_000n : 33_333n
    const delta = event.key === 'ArrowLeft' ? -step : step
    onEdit({ type: 'resize', id, edge, deltaUs: delta }, `${id === 'o1' ? '章节标题' : '关键点卡片'}调整范围`)
    onSelectOverlay(id)
  }
  const itemLayout = (id: string) => {
    const item = timelineState.items.find((candidate) => candidate.id === id)
    if (!item) return { left: 0, width: 0 }
    return { left: Number(item.startUs) / Number(timelineState.durationUs) * 100, width: Number(item.endUs - item.startUs) / Number(timelineState.durationUs) * 100 }
  }
  const clipLayout = (id: string) => drag?.id === id ? drag.layout : itemLayout(id)
  const startClipEdit = (event: ReactPointerEvent<HTMLElement>, id: string, mode: 'move' | 'start' | 'end') => {
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const item = timelineState.items.find((candidate) => candidate.id === id)
    if (!item) return
    const originLayout = itemLayout(id)
    setDrag({ id, mode, startX: event.clientX, layout: originLayout, originLayout, baseStartUs: item.startUs, baseEndUs: item.endUs })
  }
  const updateClipEdit = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return
    const track = event.currentTarget.closest('.lane-track')?.getBoundingClientRect()
    if (!track || track.width <= 0) return
    const delta = ((event.clientX - drag.startX) / track.width) * 100
    const minWidth = 4
    let next = { ...drag.originLayout }
    if (drag.mode === 'move') next.left = Math.max(0, Math.min(100 - next.width, drag.originLayout.left + delta))
    if (drag.mode === 'start') { const right = drag.originLayout.left + drag.originLayout.width; next.left = Math.max(0, Math.min(right - minWidth, drag.originLayout.left + delta)); next.width = right - next.left }
    if (drag.mode === 'end') next.width = Math.max(minWidth, Math.min(100 - drag.originLayout.left, drag.originLayout.width + delta))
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
    onEdit(action, `${timelineState.items.find((item) => item.id === drag.id)?.label ?? '场景片段'}${drag.mode === 'move' ? '移动' : '调整范围'}`)
    onSelectOverlay(drag.id)
    setDrag(null)
  }
  const selectedRangeLeft = selectedWord ? Number(selectedWord.startUs) / Number(timelineState.durationUs) * 100 : 0
  const selectedRangeWidth = selectedWord ? Number(selectedWord.endUs - selectedWord.startUs) / Number(timelineState.durationUs) * 100 : 0
  return <section className="timeline-panel" aria-label="五轨时间线"><div className="timeline-header"><div><p className="overline">时间线</p><strong>轻量编辑</strong><span className="timeline-hint">拖动片段或手柄调整范围</span></div><div className="timeline-controls"><button aria-label="缩小时间线" onClick={() => setScale((value) => Math.max(1, value / 1.25))} disabled={scale <= 1}>−</button><span>{Math.round(scale * 100)}%</span><button aria-label="放大时间线" onClick={() => setScale((value) => Math.min(4, value * 1.25))} disabled={scale >= 4}>＋</button></div></div><div className="timeline-scroll"><div className="timeline-body" style={{ width: `${scale * 100}%` }}><div className="ruler-label" aria-hidden="true" /><div className="ruler" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onSeek(((event.clientX - rect.left) / rect.width) * duration) }}>{ticks.map((tick) => <span key={tick} style={{ left: `${tick * 10}%` }}>{formatTime(tick * duration / 10)}</span>)}</div>{(Object.keys(laneLabels) as Lane[]).map((lane) => <div className="timeline-row" key={lane}><div className="lane-label">{laneLabels[lane]}</div><div className="lane-track" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onSeek(((event.clientX - rect.left) / rect.width) * duration) }}>{lane === 'main' && timelineState.items.filter((item) => item.lane === 'main').map((item) => <div key={item.id} className="timeline-clip main-clip" style={{ left: `${clipLayout(item.id).left}%`, width: `${clipLayout(item.id).width}%` }}><span>{item.label}</span><i /><i /><i /><i /></div>)}{lane === 'overlay' && timelineState.items.filter((item) => item.lane === 'overlay').map((item) => <div key={item.id} className={`timeline-clip overlay-clip ${selectedOverlayId === item.id ? 'is-selected' : ''}`} style={{ left: `${clipLayout(item.id).left}%`, width: `${clipLayout(item.id).width}%` }} onPointerDown={(event) => startClipEdit(event, item.id, 'move')} onPointerMove={updateClipEdit} onPointerUp={finishClipEdit} onPointerCancel={() => setDrag(null)} onClick={(event) => { event.stopPropagation(); onSelectOverlay(item.id) }} onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); onMoveItem(item.id, event.shiftKey ? -250_000n : -33_333n) } if (event.key === 'ArrowRight') { event.preventDefault(); onMoveItem(item.id, event.shiftKey ? 250_000n : 33_333n) } }} role="group" tabIndex={0} aria-label={`${item.label}片段，可拖动调整时间`}><span>{item.label}</span><button type="button" className="resize-handle left" aria-label={`${item.label}开始手柄`} onPointerDown={(event) => startClipEdit(event, item.id, 'start')} onKeyDown={(event) => { event.stopPropagation(); updateHandleFromKeyboard(event, item.id, 'start') }} /><button type="button" className="resize-handle right" aria-label={`${item.label}结束手柄`} onPointerDown={(event) => startClipEdit(event, item.id, 'end')} onKeyDown={(event) => { event.stopPropagation(); updateHandleFromKeyboard(event, item.id, 'end') }} /></div>)}{lane === 'captions' && <>{timelineState.items.filter((item) => item.lane === 'captions').map((item) => <div key={item.id} className={`timeline-clip caption-clip ${selectedOverlayId === item.id ? 'is-selected' : ''}`} style={{ left: `${clipLayout(item.id).left}%`, width: `${clipLayout(item.id).width}%` }} onPointerDown={(event) => startClipEdit(event, item.id, 'move')} onPointerMove={updateClipEdit} onPointerUp={finishClipEdit} onPointerCancel={() => setDrag(null)} onClick={(event) => { event.stopPropagation(); onSelectOverlay(item.id) }} onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); onMoveItem(item.id, event.shiftKey ? -250_000n : -33_333n) } if (event.key === 'ArrowRight') { event.preventDefault(); onMoveItem(item.id, event.shiftKey ? 250_000n : 33_333n) } }} role="group" tabIndex={0} aria-label={`${item.label}片段，可拖动调整时间`}><span>{item.label}</span><button type="button" className="resize-handle left" aria-label={`${item.label}开始手柄`} onPointerDown={(event) => startClipEdit(event, item.id, 'start')} onKeyDown={(event) => { event.stopPropagation(); updateHandleFromKeyboard(event, item.id, 'start') }} /><button type="button" className="resize-handle right" aria-label={`${item.label}结束手柄`} onPointerDown={(event) => startClipEdit(event, item.id, 'end')} onKeyDown={(event) => { event.stopPropagation(); updateHandleFromKeyboard(event, item.id, 'end') }} /></div>)}</>}{lane === 'sfx' && <div className="inline-empty timeline-empty-lane">P0 暂无音效</div>}{lane === 'bgm' && <div className="inline-empty timeline-empty-lane">P0 暂无背景音乐</div>}</div></div>)}<div className="playhead" style={{ left: `calc(92px + (100% - 92px) * ${currentUs / duration})` }}><span>{formatTime(currentUs)}</span><b /></div><div className="selected-range" style={{ left: `calc(92px + (100% - 92px) * ${selectedRangeLeft / 100})`, width: `calc((100% - 92px) * ${selectedRangeWidth / 100})` }} /></div></div><div className="timeline-footer"><span><span className="legend-dot purple" />已选范围</span><span><span className="legend-dot blue" />可编辑片段</span><span>⌘ + Z 撤销</span><span className="timeline-duration">{formatTime(Number(timelineState.durationUs))} 总时长</span></div></section>
}

function ProjectGuide({ theme, onToggleTheme, onStart }: { theme: 'dark' | 'light'; onToggleTheme: () => void; onStart: () => void }) {
  return <main className="project-guide" data-theme={theme}>
    <header className="welcome-header"><div className="brand-lockup"><div className="brand-mark" aria-hidden="true"><span /><span /><span /></div><div><strong>CutPilot</strong><span className="brand-subtitle">本地视频工作室</span></div></div><div className="welcome-header-actions"><button className="theme-toggle" type="button" onClick={onToggleTheme} aria-label={`切换到${theme === 'dark' ? '日间' : '夜间'}模式`} aria-pressed={theme === 'light'}>{theme === 'dark' ? '☀ 日间' : '☾ 夜间'}</button><span className="offline-pill"><span className="status-dot" />本地处理 · 不自动上传</span></div></header>
    <section className="guide-content" aria-labelledby="guide-title">
      <p className="overline">三步完成一条口播剪辑</p>
      <h1 id="guide-title">从素材到成片，按步骤完成</h1>
      <p className="guide-intro">选择本地视频，CutPilot 将自动生成带时间戳的中文转写，再校对与剪辑、预览并导出。全部处理在本机完成。</p>
      <ol className="guide-steps" aria-label="剪辑步骤">
        <li><span>01</span><div><strong>导入视频</strong><p>选择本地口播视频，系统自动提取音频并进行中文语音识别。</p></div></li>
        <li><span>02</span><div><strong>校对与剪辑</strong><p>检查自动生成的转写，修改文字并删除片段；每次修改都可撤销。</p></div></li>
        <li><span>03</span><div><strong>预览与导出</strong><p>播放剪辑结果，确认后导出本地 MP4。</p></div></li>
      </ol>
      <button className="primary-button guide-start" onClick={onStart}>开始新项目</button>
    </section>
    <footer className="welcome-footer"><span>MP4 · 中文语音自动识别</span><span>视频和转写不会自动上传</span></footer>
  </main>
}

function ImportWelcome({ theme, onToggleTheme, transport, projectId, onImported }: { theme: 'dark' | 'light'; onToggleTheme: () => void; transport: Transport; projectId: string; onImported: () => Promise<void> }) {
  const [videoPath, setVideoPath] = useState('')
  const [documentPath, setDocumentPath] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<'video' | 'document' | 'import' | 'refresh'>('import')
  const videoGeneration = useRef(0)
  const documentGeneration = useRef(0)
  const choose = async (kind: 'video' | 'document') => {
    const generation = kind === 'video' ? ++videoGeneration.current : ++documentGeneration.current
    setError('')
    try {
      const selectFile = kind === 'video' ? transport.selectMediaFile : transport.selectDocumentFile
      if (!selectFile) throw new Error('当前 transport 不支持本地文件选择。')
      const response = await selectFile()
      const current = kind === 'video' ? videoGeneration.current : documentGeneration.current
      if (generation !== current) return
      if (!response.ok || !response.data) {
        if (response.error?.code !== 'selection_cancelled') {
          setError(formatTransportError(response.error, '文件选择失败，请重试。'))
          setRetry(kind)
        }
        return
      }
      if (kind === 'video') setVideoPath(response.data.path)
      else setDocumentPath(response.data.path)
      setRetry('import')
    } catch (cause: unknown) {
      if (generation === (kind === 'video' ? videoGeneration.current : documentGeneration.current)) {
        setError(cause instanceof Error ? cause.message : '文件选择失败，请重试。')
        setRetry(kind)
      }
    }
  }
  const startImport = async () => {
    if (!videoPath || busy || (!documentPath && !transport.importProjectGateway) || (documentPath && !transport.importProjectDocument)) return
    setBusy(true)
    setError('')
    setRetry('import')
    try {
      const response = documentPath
        ? await transport.importProjectDocument!({ projectId, videoPath, documentPath })
        : await transport.importProjectGateway!({ projectId, videoPath })
      if (!response.ok) throw new Error(formatTransportError(response.error, documentPath ? '视频和文稿导入失败。' : '网关解析视频失败。'))
      await onImported()
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : '视频解析或文稿导入失败。')
    } finally {
      setBusy(false)
    }
  }
  const retryLastAction = () => {
    if (retry === 'video') void choose('video')
    else if (retry === 'document') void choose('document')
    else if (retry === 'refresh') void onImported().catch((cause: unknown) => setError(`项目刷新失败：${cause instanceof Error ? cause.message : '请重试。'}`))
    else void startImport()
  }
  const nameOf = (path: string) => path.split(/[\\/]/).pop() || ''
  return <main className="import-welcome" data-theme={theme}>
    <header className="welcome-header"><div className="brand-lockup"><div className="brand-mark" aria-hidden="true"><span /><span /><span /></div><div><strong>CutPilot</strong><span className="brand-subtitle">本地视频工作室</span></div></div><div className="welcome-header-actions"><button className="theme-toggle" type="button" onClick={onToggleTheme} aria-label={`切换到${theme === 'dark' ? '日间' : '夜间'}模式`} aria-pressed={theme === 'light'}>{theme === 'dark' ? '☀ 日间' : '☾ 夜间'}</button><span className="offline-pill"><span className="status-dot" />视频与文稿仅在本机处理</span></div></header>
    <section className="welcome-content" aria-labelledby="welcome-title">
      <p className="overline">新建剪辑项目</p>
      <h1 id="welcome-title">视频加文稿，自动生成效果</h1>
      <p className="welcome-description">提供一段口播视频和对应文稿。CutPilot 会生成可编辑字幕、章节卡片和视觉效果建议，确认后再进入项目。</p>
      <div className="welcome-files">
        <section className="welcome-file" aria-label="口播视频"><div className="welcome-file-icon video-icon" aria-hidden="true">▶</div><div className="welcome-file-info"><strong>口播视频</strong><span>{videoPath ? nameOf(videoPath) : '支持 MP4 视频文件'}</span></div><button className="secondary-button" onClick={() => void choose('video')} disabled={busy}>{videoPath ? '更换视频' : '选择视频…'}</button></section>
        <section className="welcome-file" aria-label="普通文稿"><div className="welcome-file-icon json-icon" aria-hidden="true">文</div><div className="welcome-file-info"><strong>普通文稿（可选）</strong><span>{documentPath ? nameOf(documentPath) : 'TXT 或 Markdown；没有文稿时使用本机 AI 网关'}</span></div><button className="secondary-button" onClick={() => void choose('document')} disabled={busy}>{documentPath ? '更换文稿' : '选择文稿…'}</button></section>
      </div>
      {error && <div className="welcome-error" role="alert"><span>{error}</span><button className="text-button" onClick={retryLastAction}>{retry === 'video' ? '重试选择视频' : retry === 'document' ? '重试选择文稿' : retry === 'refresh' ? '重试刷新' : '重试解析'}</button></div>}
      <button className="primary-button welcome-submit" disabled={busy || !videoPath || (!documentPath && !transport.importProjectGateway)} onClick={() => void startImport()}>{busy ? '正在解析并生成效果…' : documentPath ? '开始生成效果' : '用 AI 网关解析视频'}</button>
      <p className="welcome-privacy">原始视频和文稿不会自动上传。所有建议都需要你确认后才会生效。</p>
    </section>
    <footer className="welcome-footer"><span>导入后可校对文稿、调整效果、预览并导出</span><span>MP4 · TXT · Markdown</span></footer>
  </main>
}

function ImportDialog({ triggerRef, transport, projectId, onImported, onClose, onCancel }: { triggerRef: RefObject<HTMLButtonElement | null>; transport?: Transport; projectId: string; onImported: () => Promise<void>; onClose: () => void; onCancel: () => void }) {
  const fixtureMode = transport === undefined
  const [progress, setProgress] = useState(0)
  const [started, setStarted] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [videoPath, setVideoPath] = useState('')
  const [documentPath, setDocumentPath] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<'video' | 'document' | 'import' | 'refresh'>('video')
  const fixtureTimer = useRef<number | null>(null)
  const choose = async (kind: 'video' | 'document') => {
    if (fixtureMode) {
      setCancelled(false)
      setStarted(true)
      setProgress(35)
      if (fixtureTimer.current !== null) window.clearTimeout(fixtureTimer.current)
      fixtureTimer.current = window.setTimeout(() => { setProgress(100); fixtureTimer.current = null }, 600)
      return
    }
    try {
      const selectFile = kind === 'video' ? transport?.selectMediaFile : transport?.selectDocumentFile
      if (!selectFile) throw new Error('当前 transport 不支持本地文件选择。')
      const response = await selectFile()
      if (!response.ok || !response.data) {
        if (response.error?.code !== 'selection_cancelled') {
          setError(formatTransportError(response.error, '文件选择失败，请重试。'))
          setRetry(kind)
        }
        return
      }
      if (kind === 'video') setVideoPath(response.data.path)
      else setDocumentPath(response.data.path)
      setError('')
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : '文件选择失败，请重试。')
      setRetry(kind)
    }
  }
  const startImport = async () => {
    if (fixtureMode) {
      setCancelled(false)
      setStarted(true)
      setProgress(35)
      if (fixtureTimer.current !== null) window.clearTimeout(fixtureTimer.current)
      fixtureTimer.current = window.setTimeout(() => { setProgress(100); fixtureTimer.current = null }, 600)
      return
    }
    if (!videoPath || busy || (!documentPath && !transport?.importProjectGateway) || (documentPath && !transport?.importProjectDocument)) return
    setBusy(true)
    setError('')
    setRetry('import')
    try {
      const response = documentPath
        ? await transport.importProjectDocument!({ projectId, videoPath, documentPath })
        : await transport.importProjectGateway!({ projectId, videoPath })
      if (!response.ok) throw new Error(formatTransportError(response.error, documentPath ? '视频和文稿导入失败。' : '网关解析视频失败。'))
      await onImported()
      onClose()
      window.setTimeout(() => triggerRef.current?.focus(), 0)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : '视频解析或文稿导入失败。')
    } finally {
      setBusy(false)
    }
  }
  const retryLastAction = () => {
    if (retry === 'video' || retry === 'document') void choose(retry)
    else if (retry === 'import') void startImport()
    else void onImported().then(onClose).catch((cause: unknown) => setError(`项目刷新失败：${cause instanceof Error ? cause.message : '请重试刷新。'}`))
  }
  const nameOf = (path: string) => path.split(/[\\/]/).pop() || ''
  const videoButtonLabel = fixtureMode ? '浏览文件' : videoPath ? '更换视频' : '选择视频'
  const startButtonLabel = fixtureMode ? '开始编辑 →' : '开始生成效果 →'
  const title = fixtureMode ? '导入你的第一段素材' : '视频加文稿，生成效果'
  const description = fixtureMode ? '本地优先，原始媒体不会自动上传。' : '视频、文稿和生成的建议只在本机处理。'
  return <div className="modal-backdrop"><div className="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title"><div className="dialog-header"><div><p className="overline">导入素材</p><h2 id="import-title">{title}</h2><p>{description}</p></div><button className="close-button" aria-label="关闭导入向导" onClick={onCancel} disabled={busy}>×</button></div><div className="welcome-files"><section className="welcome-file" aria-label="口播视频"><div className="welcome-file-info"><strong>口播视频</strong><span>{videoPath ? nameOf(videoPath) : '尚未选择'}</span></div><button className="secondary-button" onClick={() => void choose('video')} disabled={busy}>{videoButtonLabel}</button></section>{!fixtureMode && <section className="welcome-file" aria-label="普通文稿"><div className="welcome-file-info"><strong>普通文稿</strong><span>{documentPath ? nameOf(documentPath) : 'TXT 或 Markdown'}</span></div><button className="secondary-button" onClick={() => void choose('document')} disabled={busy}>{documentPath ? '更换文稿' : '选择文稿'}</button></section>}</div>{fixtureMode && started && <div className="import-progress"><div className="progress-label"><span>talking-head.mp4</span><strong>{progress}%</strong></div><div className="progress-track" role="progressbar" aria-label="读取本地媒体进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div><button className="text-button" onClick={() => { if (fixtureTimer.current !== null) window.clearTimeout(fixtureTimer.current); setCancelled(true); setStarted(false); setProgress(0) }}>取消读取</button></div>}{cancelled && <p className="error-copy">已取消读取，可以重新浏览文件。</p>}{error && <div className="welcome-error" role="alert"><span>{error}</span><button className="text-button" onClick={retryLastAction}>重试</button></div>}<div className="dialog-footer"><button className="text-button" onClick={onCancel} disabled={busy}>稍后设置</button><button className="primary-button" onClick={() => void startImport()} disabled={busy || (!fixtureMode && (!videoPath || !documentPath))}>{busy ? '正在生成效果…' : startButtonLabel}</button></div></div></div>
}
export default App
