import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { EditorState } from '../model'
import type { ProjectProjection } from '../project'
import type { Transport } from '../transport'

type Notice = { readonly tone: 'success' | 'error' | 'info'; readonly text: string }
type LoadState = 'fixture' | 'loading' | 'ready' | 'error'
type ErrorLike = { readonly code?: string; readonly message?: string; readonly path?: string; readonly hint?: string }

function formatTransportError(error: ErrorLike | undefined, fallback: string) {
  if (!error) return fallback
  return [error.code, error.message, error.path, error.hint].filter(Boolean).join(' · ') || fallback
}

export function usePreviewPlayback({
  transport,
  activeTransport,
  loadState,
  projection,
  timelineState,
  currentUs,
  durationUs,
  selectedWordId,
  onSelectWord,
  onTimelineSeek,
  onNotice,
}: {
  readonly transport?: Transport
  readonly activeTransport: Transport
  readonly loadState: LoadState
  readonly projection: ProjectProjection
  readonly timelineState: EditorState
  readonly currentUs: number
  readonly durationUs: number
  readonly selectedWordId: string
  readonly onSelectWord: (id: string, text: string) => void
  readonly onTimelineSeek: (timeUs: bigint) => void
  readonly onNotice: (notice: Notice) => void
}) {
  const [previewFrame, setPreviewFrame] = useState<string | null>(null)
  const [previewFrameError, setPreviewFrameError] = useState('')
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null)
  const [playbackPreparing, setPlaybackPreparing] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackError, setPlaybackError] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const previewRequest = useRef(0)
  const playbackRequestGeneration = useRef(0)
  const playbackAutoplay = useRef(false)
  const previewVideoRef = useRef<HTMLVideoElement>(null)
  const previewContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === previewContainerRef.current)
    document.addEventListener('fullscreenchange', updateFullscreen)
    return () => document.removeEventListener('fullscreenchange', updateFullscreen)
  }, [])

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

  const seek = useCallback((us: number) => {
    const clampedUs = Math.max(0, Math.min(durationUs, Math.round(us)))
    const video = previewVideoRef.current
    if (playbackUrl && video) video.currentTime = clampedUs / 1_000_000
    const matchingWord = timelineState.words.find((word) => word.startUs <= BigInt(clampedUs) && BigInt(clampedUs) < word.endUs)
    if (matchingWord) onSelectWord(matchingWord.id, matchingWord.text)
    onTimelineSeek(BigInt(clampedUs))
  }, [durationUs, onSelectWord, onTimelineSeek, playbackUrl, timelineState.words])

  const startPlayback = useCallback(async () => {
    const video = previewVideoRef.current
    if (transport === undefined) {
      setPlaybackError('当前为 fixture 演示模式，没有真实视频可播放。请连接 Wails transport。')
      onNotice({ tone: 'info', text: 'fixture 模式仅展示预览画面；真实播放需要 Wails transport。' })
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
    onNotice({ tone: 'info', text: '正在准备真实播放媒体…' })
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
      onNotice({ tone: 'success', text: '真实播放媒体已准备完成。' })
    } catch (error: unknown) {
      if (generation !== playbackRequestGeneration.current) return
      playbackAutoplay.current = false
      setPlaybackError(error instanceof Error ? error.message : '播放任务失败。')
      onNotice({ tone: 'error', text: error instanceof Error ? error.message : '播放任务失败。' })
    } finally {
      if (generation === playbackRequestGeneration.current) setPlaybackPreparing(false)
    }
  }, [activeTransport, isPlaying, onNotice, playbackPreparing, playbackUrl, projection.projectId, projection.revision, seek, transport])

  const pausePlayback = useCallback(() => {
    playbackAutoplay.current = false
    previewVideoRef.current?.pause()
    setIsPlaying(false)
  }, [])

  const onVideoTimeUpdate = useCallback(() => {
    const video = previewVideoRef.current
    if (!video) return
    const timeUs = BigInt(Math.max(0, Math.min(durationUs, Math.round(video.currentTime * 1_000_000))))
    const word = timelineState.words.find((candidate) => candidate.startUs <= timeUs && timeUs < candidate.endUs)
    if (word && word.id !== selectedWordId) onSelectWord(word.id, word.text)
    onTimelineSeek(timeUs)
  }, [durationUs, onSelectWord, onTimelineSeek, selectedWordId, timelineState.words])

  const onVideoLoaded = useCallback(() => {
    const video = previewVideoRef.current
    if (!video || !playbackAutoplay.current) return
    playbackAutoplay.current = false
    void video.play().catch((error: unknown) => setPlaybackError(error instanceof Error ? error.message : '视频播放失败。'))
  }, [])

  const onVideoEnded = useCallback(() => {
    setIsPlaying(false)
    seek(durationUs)
  }, [durationUs, seek])

  const toggleFullscreen = useCallback(async () => {
    const container = previewContainerRef.current
    if (!container) return
    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen()
        return
      }
      if (typeof container.requestFullscreen !== 'function') {
        onNotice({ tone: 'error', text: '当前宿主不支持全屏预览。' })
        return
      }
      await container.requestFullscreen()
    } catch (error: unknown) {
      onNotice({ tone: 'error', text: error instanceof Error ? `全屏预览失败：${error.message}` : '全屏预览失败。' })
    }
  }, [onNotice])

  return {
    previewFrame,
    previewFrameError,
    playbackUrl,
    playbackPreparing,
    isPlaying,
    setIsPlaying,
    playbackError,
    setPlaybackError,
    isFullscreen,
    previewVideoRef: previewVideoRef as RefObject<HTMLVideoElement>,
    previewContainerRef: previewContainerRef as RefObject<HTMLDivElement>,
    seek,
    startPlayback,
    pausePlayback,
    onVideoTimeUpdate,
    onVideoLoaded,
    onVideoEnded,
    toggleFullscreen,
  }
}
