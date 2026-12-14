import { useRef, useState, type RefObject } from 'react'
import type { Transport } from '../transport'

function formatTransportError(error: { readonly code?: string; readonly message?: string; readonly path?: string; readonly hint?: string } | undefined, fallback: string) {
  if (!error) return fallback
  return [error.code, error.message, error.path, error.hint].filter(Boolean).join(' · ') || fallback
}

function nameOf(path: string) {
  return path.split(/[\\/]/).pop() || ''
}

export function ImportDialog({ triggerRef, transport, projectId, onImported, onClose, onCancel }: { triggerRef: RefObject<HTMLButtonElement | null>; transport?: Transport; projectId: string; onImported: () => Promise<void>; onClose: () => void; onCancel: () => void }) {
  const fixtureMode = transport === undefined
  const [progress, setProgress] = useState(0)
  const [started, setStarted] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [videoPath, setVideoPath] = useState('')
  const [transcriptPath, setTranscriptPath] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<'video' | 'transcript' | 'import' | 'refresh'>('video')
  const fixtureTimer = useRef<number | null>(null)
  const choose = async (kind: 'video' | 'transcript') => {
    if (fixtureMode) {
      setCancelled(false)
      setStarted(true)
      setProgress(35)
      if (fixtureTimer.current !== null) window.clearTimeout(fixtureTimer.current)
      fixtureTimer.current = window.setTimeout(() => { setProgress(100); fixtureTimer.current = null }, 600)
      return
    }
    try {
      const selectFile = kind === 'video' ? transport?.selectMediaFile : transport?.selectTranscriptFile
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
      else setTranscriptPath(response.data.path)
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
    if (!videoPath || !transcriptPath || busy || !transport?.importProjectFiles) return
    setBusy(true)
    setError('')
    setRetry('import')
    try {
      const response = await transport.importProjectFiles({ projectId, videoPath, transcriptPath })
      if (!response.ok) throw new Error(formatTransportError(response.error, '视频和 timed JSON 导入失败。'))
      await onImported()
      onClose()
      window.setTimeout(() => triggerRef.current?.focus(), 0)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : '视频或 timed JSON 导入失败。')
    } finally {
      setBusy(false)
    }
  }
  const retryLastAction = () => {
    if (retry === 'video' || retry === 'transcript') void choose(retry)
    else if (retry === 'import') void startImport()
    else void onImported().then(onClose).catch((cause: unknown) => setError(`项目刷新失败：${cause instanceof Error ? cause.message : '请重试刷新。'}`))
  }
  const videoButtonLabel = fixtureMode ? '浏览文件' : videoPath ? '更换视频' : '选择视频'
  const startButtonLabel = fixtureMode ? '开始演示' : '导入并编辑'
  const title = fixtureMode ? '导入你的第一段素材' : '导入视频和 timed JSON'
  const description = fixtureMode ? '本地演示模式不连接项目存储。' : '选择本地视频和严格词级 timed JSON 转写。'
  return <div className="modal-backdrop"><div className="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title"><div className="dialog-header"><div><p className="overline">导入素材</p><h2 id="import-title">{title}</h2><p>{description}</p></div><button className="close-button" aria-label="关闭导入向导" onClick={onCancel} disabled={busy}>×</button></div><div className="welcome-files"><section className="welcome-file" aria-label="口播视频"><div className="welcome-file-info"><strong>口播视频</strong><span>{videoPath ? nameOf(videoPath) : '尚未选择'}</span></div><button className="secondary-button" onClick={() => void choose('video')} disabled={busy}>{videoButtonLabel}</button></section>{!fixtureMode && <section className="welcome-file" aria-label="timed JSON 转写"><div className="welcome-file-info"><strong>timed JSON 转写</strong><span>{transcriptPath ? nameOf(transcriptPath) : '尚未选择'}</span></div><button className="secondary-button" onClick={() => void choose('transcript')} disabled={busy}>{transcriptPath ? '更换 timed JSON' : '选择 timed JSON'}</button></section>}</div>{fixtureMode && started && <div className="import-progress"><div className="progress-label"><span>fixture 模式</span><strong>{progress}%</strong></div><div className="progress-track" role="progressbar" aria-label="演示进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div><button className="text-button" onClick={() => { if (fixtureTimer.current !== null) window.clearTimeout(fixtureTimer.current); setCancelled(true); setStarted(false); setProgress(0) }}>取消</button></div>}{cancelled && <p className="error-copy">已取消，可以重新选择文件。</p>}{error && <div className="welcome-error" role="alert"><span>{error}</span><button className="text-button" onClick={retryLastAction}>重试</button></div>}<div className="dialog-footer"><button className="text-button" onClick={onCancel} disabled={busy}>稍后设置</button><button className="primary-button" onClick={() => void startImport()} disabled={busy || (!fixtureMode && (!videoPath || !transcriptPath || !transport?.importProjectFiles))}>{busy ? '正在导入…' : startButtonLabel}</button></div></div></div>
}
