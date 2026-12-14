import { useCallback, useEffect, useRef, useState } from 'react'
import type { Transport } from '../transport'

type Notice = { readonly tone: 'success' | 'error' | 'info'; readonly text: string }
type ExportStatus = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled'
type ErrorLike = { readonly code?: string; readonly message?: string; readonly path?: string; readonly hint?: string }

function formatTransportError(error: ErrorLike | undefined, fallback: string) {
  if (!error) return fallback
  return [error.code, error.message, error.path, error.hint].filter(Boolean).join(' · ') || fallback
}

export function useExportJob({
  transport,
  activeTransport,
  projectId,
  revision,
  canExport,
  onNotice,
}: {
  readonly transport?: Transport
  readonly activeTransport: Transport
  readonly projectId: string
  readonly revision: bigint
  readonly canExport: boolean
  readonly onNotice: (notice: Notice) => void
}) {
  const [isExporting, setIsExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)
  const [exportStatus, setExportStatus] = useState<ExportStatus>('idle')
  const [exportRetryAvailable, setExportRetryAvailable] = useState(false)
  const [exportOutputPath, setExportOutputPath] = useState('')
  const exportTimers = useRef<number[]>([])
  const exportJobId = useRef<string | null>(null)
  const exportPollGeneration = useRef(0)
  const exportCancelRequested = useRef(false)
  const exportSourceRevision = useRef<bigint | null>(null)

  const clearExportTimers = useCallback(() => {
    exportTimers.current.forEach((timer) => window.clearTimeout(timer))
    exportTimers.current = []
  }, [])

  const completeRealExport = useCallback(async (jobId: string, sourceRevision: bigint, outputPath: string, generation: number) => {
    if (generation !== exportPollGeneration.current) return false
    if (activeTransport.artifactCurrent) {
      try {
        const current = await activeTransport.artifactCurrent({ projectId, id: jobId, sourceRevision })
        if (generation !== exportPollGeneration.current) return false
        if (!current.ok || !current.data?.current) {
          setExportStatus('failed')
          setExportRetryAvailable(false)
          onNotice({ tone: 'error', text: current.ok ? '导出完成，但输出 artifact 未通过 current 校验。' : `导出完成，但 artifact current 校验失败：${formatTransportError(current.error, '输出未通过 current 校验。')}` })
          return false
        }
      } catch (error: unknown) {
        setExportStatus('failed')
        setExportRetryAvailable(false)
        onNotice({ tone: 'error', text: `导出完成，但 artifact current 校验失败：${error instanceof Error ? error.message : '输出未通过 current 校验。'}` })
        return false
      }
    }
    setExportStatus('completed')
    setExportRetryAvailable(false)
    onNotice({ tone: 'success', text: `导出完成：${outputPath}` })
    return true
  }, [activeTransport, onNotice, projectId])

  const simulateExport = useCallback(() => {
    clearExportTimers()
    setExportStatus('running')
    setIsExporting(true)
    setExportProgress(12)
    onNotice({ tone: 'info', text: '当前为演示项目，正在模拟导出流程；真实项目会调用 Go 渲染任务。' })
    exportTimers.current = [
      window.setTimeout(() => setExportProgress(44), 350),
      window.setTimeout(() => setExportProgress(76), 700),
      window.setTimeout(() => {
        setExportProgress(100)
        setIsExporting(false)
        setExportStatus('completed')
        onNotice({ tone: 'success', text: '本地预览导出已完成。' })
        exportTimers.current = []
      }, 1100),
    ]
  }, [clearExportTimers, onNotice])

  const cancelRealExportJob = useCallback(async (jobId: string) => {
    if (!activeTransport.cancelJob) throw new Error('当前 transport 不支持取消导出。')
    const response = await activeTransport.cancelJob({ projectId, id: jobId })
    if (!response.ok || !response.data) throw new Error(formatTransportError(response.error, '取消导出失败，任务仍在运行。'))
    setExportProgress(response.data.progress)
    if (response.data.status === 'cancelled') {
      exportPollGeneration.current += 1
      setExportStatus('cancelled')
      setExportRetryAvailable(true)
      setIsExporting(false)
      onNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' })
      exportJobId.current = response.data.id
      return true
    }
    exportCancelRequested.current = false
    onNotice({ tone: 'info', text: `任务当前状态为 ${response.data.status}，继续等待结束。` })
    return false
  }, [activeTransport, onNotice, projectId])

  const exportProject = useCallback(async () => {
    if (isExporting) return
    if (!canExport) {
      onNotice({ tone: 'info', text: '请先导入视频，再开始导出。' })
      return
    }
    if (transport === undefined || !activeTransport.exportProject || !activeTransport.getJob) {
      simulateExport()
      return
    }
    clearExportTimers()
    const generation = ++exportPollGeneration.current
    exportCancelRequested.current = false
    const sourceRevision = revision
    exportSourceRevision.current = sourceRevision
    exportJobId.current = null
    setExportStatus('running')
    setExportRetryAvailable(false)
    setIsExporting(true)
    setExportOutputPath('')
    setExportProgress(0)
    try {
      const response = await activeTransport.exportProject({ projectId, sourceRevision })
      if (!response.ok || !response.data) {
        setExportStatus('failed')
        setExportRetryAvailable(false)
        onNotice({ tone: 'error', text: formatTransportError(response.error, '导出任务创建失败。') })
        return
      }
      const { job, outputPath } = response.data
      if (generation !== exportPollGeneration.current) return
      exportJobId.current = job.id
      if (exportCancelRequested.current) {
        const cancelled = await cancelRealExportJob(job.id)
        if (cancelled) return
      }
      setExportOutputPath(outputPath)
      setExportProgress(job.progress)
      onNotice({ tone: 'info', text: '导出任务已排队。' })
      let snapshot = job
      while (snapshot.status !== 'completed' && snapshot.status !== 'failed' && snapshot.status !== 'cancelled') {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 250))
        if (generation !== exportPollGeneration.current) return
        const next = await activeTransport.getJob({ projectId, id: snapshot.id })
        if (!next.ok || !next.data) throw new Error(formatTransportError(next.error, '导出任务状态读取失败。'))
        snapshot = next.data
        exportJobId.current = snapshot.id
        setExportProgress(snapshot.progress)
      }
      if (snapshot.status === 'completed') {
        if (await completeRealExport(snapshot.id, sourceRevision, outputPath, generation)) exportJobId.current = null
      } else if (snapshot.status === 'cancelled') {
        setExportStatus('cancelled'); setExportRetryAvailable(true); onNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' })
      } else {
        setExportStatus('failed'); setExportRetryAvailable(Boolean(snapshot.failure?.retryable)); onNotice({ tone: 'error', text: formatTransportError(snapshot.failure, '导出任务失败。') })
      }
    } catch (error: unknown) {
      setExportStatus('failed'); setExportRetryAvailable(Boolean(exportJobId.current)); onNotice({ tone: 'error', text: error instanceof Error ? error.message : '导出任务失败。可以重试。' })
    } finally { setIsExporting(false) }
  }, [activeTransport, canExport, cancelRealExportJob, clearExportTimers, completeRealExport, isExporting, onNotice, projectId, revision, simulateExport, transport])

  const retryExport = useCallback(async () => {
    if (transport === undefined || !activeTransport.retryJob || !exportRetryAvailable || !exportJobId.current || isExporting) return
    const jobId = exportJobId.current
    const generation = ++exportPollGeneration.current
    const sourceRevision = exportSourceRevision.current ?? revision
    setExportStatus('running'); setExportRetryAvailable(false); setIsExporting(true); setExportProgress(0)
    try {
      const response = await activeTransport.retryJob({ projectId, id: jobId, baseRevision: revision })
      if (!response.ok || !response.data) { setExportStatus('failed'); setExportRetryAvailable(true); onNotice({ tone: 'error', text: formatTransportError(response.error, '导出重试失败。') }); return }
      onNotice({ tone: 'info', text: '导出任务已重新排队。' })
      let snapshot = response.data
      exportJobId.current = snapshot.id
      setExportProgress(snapshot.progress)
      while (snapshot.status !== 'completed' && snapshot.status !== 'failed' && snapshot.status !== 'cancelled') {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 250))
        if (generation !== exportPollGeneration.current) return
        const next = await activeTransport.getJob?.({ projectId, id: snapshot.id })
        if (!next?.ok || !next.data) throw new Error(next?.error?.message ?? '导出任务状态读取失败。')
        snapshot = next.data; exportJobId.current = snapshot.id; setExportProgress(snapshot.progress)
      }
      if (snapshot.status === 'completed') {
        if (await completeRealExport(snapshot.id, sourceRevision, exportOutputPath, generation)) exportJobId.current = null
      } else if (snapshot.status === 'cancelled') { setExportStatus('cancelled'); setExportRetryAvailable(true); onNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' }) }
      else { setExportStatus('failed'); setExportRetryAvailable(Boolean(snapshot.failure?.retryable)); onNotice({ tone: 'error', text: formatTransportError(snapshot.failure, '导出任务失败。') }) }
    } catch (error: unknown) { setExportStatus('failed'); setExportRetryAvailable(Boolean(exportJobId.current)); onNotice({ tone: 'error', text: error instanceof Error ? error.message : '导出重试失败。可以重试。' }) }
    finally { setIsExporting(false) }
  }, [activeTransport, completeRealExport, exportOutputPath, exportRetryAvailable, isExporting, onNotice, projectId, revision, transport])

  const cancelExport = useCallback(async () => {
    clearExportTimers()
    const jobId = exportJobId.current
    if (!jobId && isExporting && transport !== undefined) { exportCancelRequested.current = true; onNotice({ tone: 'info', text: '正在创建导出任务，创建完成后会立即取消…' }); return }
    if (!jobId || transport === undefined || !activeTransport.cancelJob) {
      exportPollGeneration.current += 1; exportJobId.current = null; setIsExporting(false); setExportProgress(0); setExportStatus('cancelled'); setExportRetryAvailable(false); onNotice({ tone: 'info', text: '已取消导出任务，可以继续编辑。' }); return
    }
    onNotice({ tone: 'info', text: '正在取消导出任务…' })
    try { await cancelRealExportJob(jobId) } catch (error: unknown) { onNotice({ tone: 'error', text: error instanceof Error ? error.message : '取消导出失败，任务仍在运行。' }) }
  }, [activeTransport, cancelRealExportJob, clearExportTimers, isExporting, onNotice, transport])

  const invalidateArtifact = useCallback(() => {
    exportPollGeneration.current += 1
    exportCancelRequested.current = false
    exportJobId.current = null
    exportSourceRevision.current = null
    clearExportTimers()
    setIsExporting(false)
    setExportProgress(0)
    setExportStatus('idle')
    setExportRetryAvailable(false)
    setExportOutputPath('')
  }, [clearExportTimers])

  useEffect(() => () => clearExportTimers(), [clearExportTimers])

  return { isExporting, exportProgress, exportStatus, exportRetryAvailable, exportOutputPath, exportProject, retryExport, cancelExport, invalidateArtifact }
}
