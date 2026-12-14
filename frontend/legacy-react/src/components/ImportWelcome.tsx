import { useRef, useState } from 'react'
import type { Transport } from '../transport'

function formatTransportError(error: { readonly code?: string; readonly message?: string; readonly path?: string; readonly hint?: string } | undefined, fallback: string) {
  if (!error) return fallback
  return [error.code, error.message, error.path, error.hint].filter(Boolean).join(' · ') || fallback
}

function nameOf(path: string) {
  return path.split(/[\\/]/).pop() || ''
}

export function ImportWelcome({ theme, onToggleTheme, transport, projectId, onImported }: { theme: 'dark' | 'light'; onToggleTheme: () => void; transport: Transport; projectId: string; onImported: () => Promise<void> }) {
  const [videoPath, setVideoPath] = useState('')
  const [transcriptPath, setTranscriptPath] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<'video' | 'transcript' | 'import' | 'refresh'>('import')
  const videoGeneration = useRef(0)
  const transcriptGeneration = useRef(0)
  const choose = async (kind: 'video' | 'transcript') => {
    const generation = kind === 'video' ? ++videoGeneration.current : ++transcriptGeneration.current
    setError('')
    try {
      const selectFile = kind === 'video' ? transport.selectMediaFile : transport.selectTranscriptFile
      if (!selectFile) throw new Error('当前 transport 不支持本地文件选择。')
      const response = await selectFile()
      const current = kind === 'video' ? videoGeneration.current : transcriptGeneration.current
      if (generation !== current) return
      if (!response.ok || !response.data) {
        if (response.error?.code !== 'selection_cancelled') {
          setError(formatTransportError(response.error, '文件选择失败，请重试。'))
          setRetry(kind)
        }
        return
      }
      if (kind === 'video') setVideoPath(response.data.path)
      else setTranscriptPath(response.data.path)
      setRetry('import')
    } catch (cause: unknown) {
      if (generation === (kind === 'video' ? videoGeneration.current : transcriptGeneration.current)) {
        setError(cause instanceof Error ? cause.message : '文件选择失败，请重试。')
        setRetry(kind)
      }
    }
  }
  const startImport = async () => {
    if (!videoPath || !transcriptPath || busy || !transport.importProjectFiles) return
    setBusy(true)
    setError('')
    setRetry('import')
    try {
      const response = await transport.importProjectFiles({ projectId, videoPath, transcriptPath })
      if (!response.ok) throw new Error(formatTransportError(response.error, '视频和 timed JSON 导入失败。'))
      await onImported()
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : '视频或 timed JSON 导入失败。')
    } finally {
      setBusy(false)
    }
  }
  const retryLastAction = () => {
    if (retry === 'video' || retry === 'transcript') void choose(retry)
    else if (retry === 'refresh') void onImported().catch((cause: unknown) => setError(`项目刷新失败：${cause instanceof Error ? cause.message : '请重试。'}`))
    else void startImport()
  }
  return <main className="import-welcome" data-theme={theme}>
    <header className="welcome-header"><div className="brand-lockup"><div className="brand-mark" aria-hidden="true"><span /><span /><span /></div><div><strong>CutPilot</strong><span className="brand-subtitle">本地视频工作室</span></div></div><div className="welcome-header-actions"><button className="theme-toggle" type="button" onClick={onToggleTheme} aria-label={`切换到${theme === 'dark' ? '日间' : '夜间'}模式`} aria-pressed={theme === 'light'}>{theme === 'dark' ? '☀ 日间' : '☾ 夜间'}</button><span className="offline-pill"><span className="status-dot" />视频与 timed JSON 仅在本机处理</span></div></header>
    <section className="welcome-content" aria-labelledby="welcome-title">
      <p className="overline">新建剪辑项目</p>
      <h1 id="welcome-title">视频加 timed JSON，开始粗剪</h1>
      <p className="welcome-description">提供一段口播视频和严格带时间的 JSON 转写。CutPilot 会先加载转写，再让你校对文字、删除源区间、预览并导出。</p>
      <div className="welcome-files">
        <section className="welcome-file" aria-label="口播视频"><div className="welcome-file-icon video-icon" aria-hidden="true">▶</div><div className="welcome-file-info"><strong>口播视频</strong><span>{videoPath ? nameOf(videoPath) : '支持本地视频文件'}</span></div><button className="secondary-button" onClick={() => void choose('video')} disabled={busy}>{videoPath ? '更换视频' : '选择视频…'}</button></section>
        <section className="welcome-file" aria-label="timed JSON 转写"><div className="welcome-file-icon json-icon" aria-hidden="true">{'{}'}</div><div className="welcome-file-info"><strong>timed JSON 转写</strong><span>{transcriptPath ? nameOf(transcriptPath) : '严格词级时间范围 JSON'}</span></div><button className="secondary-button" onClick={() => void choose('transcript')} disabled={busy}>{transcriptPath ? '更换 timed JSON' : '选择 timed JSON…'}</button></section>
      </div>
      {error && <div className="welcome-error" role="alert"><span>{error}</span><button className="text-button" onClick={retryLastAction}>{retry === 'video' ? '重试选择视频' : retry === 'transcript' ? '重试选择 timed JSON' : retry === 'refresh' ? '重试刷新' : '重试导入'}</button></div>}
      <button className="primary-button welcome-submit" disabled={busy || !videoPath || !transcriptPath || !transport.importProjectFiles} onClick={() => void startImport()}>{busy ? '正在导入…' : '开始导入并编辑'}</button>
      <p className="welcome-privacy">原始视频和 timed JSON 不会自动上传。非法输入不会创建半个项目。</p>
    </section>
    <footer className="welcome-footer"><span>导入后可校对、ripple 删除、预览并导出</span><span>本地视频 · timed JSON</span></footer>
  </main>
}
