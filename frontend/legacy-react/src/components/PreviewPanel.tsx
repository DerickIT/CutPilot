import type { RefObject } from 'react'

function formatTime(us: number) {
  const totalSeconds = Math.floor(us / 1_000_000)
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`
}

type LoadState = 'fixture' | 'loading' | 'ready' | 'error'

export function PreviewPanel({
  containerRef,
  videoRef,
  transportConnected,
  playbackUrl,
  previewFrame,
  previewFrameError,
  playbackError,
  playbackPreparing,
  isPlaying,
  isFullscreen,
  loadState,
  currentUs,
  durationUs,
  revision,
  onSeek,
  onStartPlayback,
  onPausePlayback,
  onToggleFullscreen,
  onVideoLoaded,
  onVideoTimeUpdate,
  onVideoEnded,
  onVideoPlay,
  onVideoPause,
  onVideoError,
}: {
  readonly containerRef: RefObject<HTMLDivElement | null>
  readonly videoRef: RefObject<HTMLVideoElement | null>
  readonly transportConnected: boolean
  readonly playbackUrl: string | null
  readonly previewFrame: string | null
  readonly previewFrameError: string
  readonly playbackError: string
  readonly playbackPreparing: boolean
  readonly isPlaying: boolean
  readonly isFullscreen: boolean
  readonly loadState: LoadState
  readonly currentUs: number
  readonly durationUs: number
  readonly revision: bigint
  readonly onSeek: (us: number) => void
  readonly onStartPlayback: () => void
  readonly onPausePlayback: () => void
  readonly onToggleFullscreen: () => void
  readonly onVideoLoaded: () => void
  readonly onVideoTimeUpdate: () => void
  readonly onVideoEnded: () => void
  readonly onVideoPlay: () => void
  readonly onVideoPause: () => void
  readonly onVideoError: () => void
}) {
  const message = loadState === 'loading' ? '正在加载项目…' : loadState === 'error' ? '项目加载失败' : playbackError || previewFrameError || (playbackPreparing ? '正在准备真实播放媒体…' : '正在加载预览帧…')
  return <div ref={containerRef} className="preview-card">
    <div className="preview-canvas" role="img" aria-label={`预览画面，当前时间 ${formatTime(currentUs)}`}>
      {playbackUrl ? <video ref={videoRef} src={playbackUrl} aria-label="真实播放预览" onLoadedMetadata={onVideoLoaded} onPlay={onVideoPlay} onPause={onVideoPause} onTimeUpdate={onVideoTimeUpdate} onEnded={onVideoEnded} onError={onVideoError} /> : previewFrame ? <img src={previewFrame} alt={`项目 revision ${revision.toString()} 的预览帧`} /> : !transportConnected ? <><div className="preview-grid" /><div className="preview-person"><div className="person-head" /><div className="person-body" /></div><div className="preview-copy"><span className="preview-kicker">FIXTURE PREVIEW</span><strong>本地粗剪预览</strong><span className="preview-caption">真实 transport 连接后显示当前 revision</span></div><div className="preview-fallback">FIXTURE FRAME</div></> : <div className="preview-fallback" role="status">{message}</div>}
    </div>
    {playbackError && <p role="alert">{playbackError}</p>}
    <div className="preview-controls"><button className="round-control" aria-label="上一帧" onClick={() => onSeek(currentUs - 33_333)}>‹</button><button className="play-button" aria-label={isPlaying ? '暂停预览' : '播放预览'} onClick={isPlaying ? onPausePlayback : onStartPlayback} disabled={playbackPreparing}>{isPlaying ? 'Ⅱ' : '▶'}</button><button className="round-control" aria-label="下一帧" onClick={() => onSeek(currentUs + 33_333)}>›</button><span className="preview-time">{formatTime(currentUs)} <i>/</i> {formatTime(durationUs)}</span><button className="fullscreen-button" aria-label={isFullscreen ? '退出全屏预览' : '全屏预览'} onClick={onToggleFullscreen}>{isFullscreen ? '⛶' : '⛶'}</button></div>
  </div>
}
