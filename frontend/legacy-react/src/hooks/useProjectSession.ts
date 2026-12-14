import { useCallback, useEffect, useState } from 'react'
import type { EditorState } from '../model'
import { loadProjectProjection, type ProjectProjection } from '../project'
import type { ProjectRecovery, Transport } from '../transport'

type LoadState = 'fixture' | 'loading' | 'ready' | 'error'

type Notice = { tone: 'success' | 'error' | 'info'; text: string }

type ErrorLike = { readonly code?: string; readonly message?: string; readonly path?: string; readonly hint?: string }

function formatTransportError(error: ErrorLike | undefined, fallback: string) {
  if (!error) return fallback
  return [error.code, error.message, error.path, error.hint].filter(Boolean).join(' · ') || fallback
}

export function useProjectSession({
  transport,
  activeTransport,
  fixtureProjection,
  emptyProjection,
  onNotice,
}: {
  readonly transport?: Transport
  readonly activeTransport: Transport
  readonly fixtureProjection: ProjectProjection
  readonly emptyProjection: ProjectProjection
  readonly onNotice: (notice: Notice) => void
}) {
  const initialProjection = transport === undefined ? fixtureProjection : emptyProjection
  const [projection, setProjection] = useState<ProjectProjection>(initialProjection)
  const [timelineState, setTimelineState] = useState<EditorState>(initialProjection.editorState)
  const [loadState, setLoadState] = useState<LoadState>(transport === undefined ? 'fixture' : 'loading')
  const [recoveryStatus, setRecoveryStatus] = useState<ProjectRecovery | null>(null)

  useEffect(() => {
    let cancelled = false
    if (transport === undefined || !activeTransport.projectRecovery) return undefined
    activeTransport.projectRecovery().then((response) => {
      if (cancelled || !response.ok || !response.data) return
      setRecoveryStatus(response.data)
      if (response.data.status === 'missing_media') onNotice({ tone: 'error', text: '项目已恢复，但原始视频路径不可用。请重新关联媒体后再预览或导出。' })
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [activeTransport, onNotice, transport])

  useEffect(() => {
    let cancelled = false
    if (transport === undefined) return undefined
    setLoadState('loading')
    loadProjectProjection(activeTransport)
      .then((nextProjection) => {
        if (cancelled) return
        setProjection(nextProjection)
        setTimelineState(nextProjection.editorState)
        setLoadState('ready')
        onNotice({ tone: 'success', text: '项目 projection 已从 transport 加载。' })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setLoadState('error')
        onNotice({ tone: 'error', text: error instanceof Error ? error.message : '项目加载失败，请重试。' })
      })
    return () => { cancelled = true }
  }, [activeTransport, onNotice, transport])

  const refreshProject = useCallback(async () => {
    const refreshed = await loadProjectProjection(activeTransport)
    setProjection(refreshed)
    setTimelineState(refreshed.editorState)
    return refreshed
  }, [activeTransport])

  const loadHistoryForProject = useCallback(async (projectId: string) => {
    if (transport === undefined || !activeTransport.history) return
    const response = await activeTransport.history({ projectId })
    if (!response.ok || !response.data) throw new Error(formatTransportError(response.error, '历史读取失败。'))
    return response.data
  }, [activeTransport, transport])

  return {
    projection,
    setProjection,
    timelineState,
    setTimelineState,
    loadState,
    setLoadState,
    recoveryStatus,
    setRecoveryStatus,
    refreshProject,
    loadHistoryForProject,
  }
}
