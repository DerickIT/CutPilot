import { afterEach, describe, expect, it, vi } from 'vitest'
import { PreparationProjectState } from './preparation-state'
import { ProjectApiError, type Project, type ProjectApi } from './project-api'
import { mapC1ProbeOperationResponse } from './wails-project-api'

const project = (revision = '1', text = '稿🙂\r\n'): Project => ({
  schema_version: 1, project_id: '0123456789abcdef0123456789abcdef', revision,
  manuscript: { text }, source_video: { source_path: 'C:\\m.mp4', display_name: 'm.mp4', file_size_bytes: '1', modified_time_unix_ns: '2' },
})
function fakeApi(overrides: Partial<ProjectApi> = {}): ProjectApi {
  return {
    loadCurrentProject: vi.fn(async () => ({ status: 'empty' as const })),
    createCurrentProject: vi.fn(async ({ manuscript }) => ({ project: { ...project('1', manuscript.text), source_video: null } })),
    saveCurrentProject: vi.fn(async ({ expected_revision, manuscript }) => ({ project: project(String(Number(expected_revision) + 1), manuscript.text) })),
    selectSourceVideo: vi.fn(async () => ({ cancelled: true as const })),
    startSourceVideoProbe: vi.fn(async ({ source }) => ({ operation: { operation_id: 'op-1', status: 'completed' as const, source_kind: source.kind, ...(source.kind === 'candidate' ? { media: { schema_version: 1 as const, source: { display_name: 'new.mp4', file_size_bytes: '1', modified_time_unix_ns: '2' }, duration_us: '1000', format_name: 'mov,mp4', video_streams: [{ index: 0, codec_name: 'h264', width: 10, height: 10 }], audio_streams: [{ index: 1, codec_name: 'aac' }] } } : {}) } })),
    getSourceVideoProbe: vi.fn(async () => ({ operation: { operation_id: 'op-1', status: 'completed' as const, source_kind: 'candidate' as const, media: { schema_version: 1 as const, source: { display_name: 'new.mp4', file_size_bytes: '1', modified_time_unix_ns: '2' }, duration_us: '1000', format_name: 'mov,mp4', video_streams: [{ index: 0, codec_name: 'h264', width: 10, height: 10 }], audio_streams: [{ index: 1, codec_name: 'aac' }] } } })),
    cancelSourceVideoProbe: vi.fn(async (operation_id) => ({ operation: { operation_id, status: 'cancelled' as const, source_kind: 'candidate' as const } })),
    ...overrides,
  }
}
async function settle(ms = 510) { await vi.advanceTimersByTimeAsync(ms); await Promise.resolve() }
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('B1 preparation state', () => {
  it('rejects negative media identity timestamps from Wails', () => {
    expect(() => mapC1ProbeOperationResponse({ ok: true, data: {
      operation_id: '0123456789abcdef0123456789abcdef', status: 'completed', source_kind: 'current',
      media: { schema_version: 1, source: { display_name: 'video.mp4', file_size_bytes: '1', modified_time_unix_ns: '-1' },
        duration_us: '1', format_name: 'mp4', video_streams: [{ index: 0, codec_name: 'h264', width: 1, height: 1 }],
        audio_streams: [{ index: 1, codec_name: 'aac' }] },
    } })).toThrowError(ProjectApiError)
  })

  it('loads empty/ready without saving and preserves exact CRLF manuscript', async () => {
    vi.useFakeTimers()
    const api = fakeApi({ loadCurrentProject: vi.fn(async () => ({ status: 'ready' as const, project: project(), source_video_status: 'available' as const })) })
    const state = new PreparationProjectState(api)
    await state.load()
    expect(state.manuscript).toBe('稿🙂\r\n')
    expect(state.sourceVideoStatus).toBe('available')
    await settle(1000)
    expect(api.createCurrentProject).not.toHaveBeenCalled()
    expect(api.saveCurrentProject).not.toHaveBeenCalled()
  })

  it('debounces 500ms then creates once; later edits CAS-save with new revision', async () => {
    vi.useFakeTimers()
    const api = fakeApi()
    const state = new PreparationProjectState(api)
    await state.load()
    state.editManuscript('甲\r\n')
    state.editManuscript('最终 🙂\r\n')
    await settle(499)
    expect(api.createCurrentProject).not.toHaveBeenCalled()
    await settle(1)
    expect(api.createCurrentProject).toHaveBeenCalledTimes(1)
    expect(api.createCurrentProject).toHaveBeenCalledWith({ manuscript: { text: '最终 🙂\r\n' } })
    state.editManuscript('下次')
    await settle()
    expect(api.saveCurrentProject).toHaveBeenCalledWith(expect.objectContaining({ expected_revision: '1', manuscript: { text: '下次' } }))
  })

  it('serializes requests and never writes a stale success over the newest draft', async () => {
    vi.useFakeTimers()
    let finish!: (value: { project: Project }) => void
    const api = fakeApi({ createCurrentProject: vi.fn(() => new Promise<{ project: Project }>((resolve) => { finish = resolve })) })
    const state = new PreparationProjectState(api)
    await state.load(); state.editManuscript('first'); await settle()
    expect(state.status).toBe('saving')
    state.editManuscript('newest'); await settle()
    expect(api.createCurrentProject).toHaveBeenCalledTimes(1)
    finish({ project: { ...project('1', 'first'), source_video: null } })
    await Promise.resolve(); await Promise.resolve(); await settle()
    expect(api.createCurrentProject).toHaveBeenCalledTimes(1)
    expect(api.saveCurrentProject).toHaveBeenCalledWith(expect.objectContaining({ expected_revision: '1', manuscript: { text: 'newest' } }))
    expect(state.manuscript).toBe('newest')
  })

  it('retains draft and candidate after failure and retries latest generation', async () => {
    vi.useFakeTimers()
    const candidate = { candidate_token: 'opaque', display_name: 'new.mp4' }
    const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ project: project('2', 'draft') })
    const api = fakeApi({
      loadCurrentProject: vi.fn(async () => ({ status: 'ready' as const, project: project(), source_video_status: 'available' as const })),
      saveCurrentProject: save,
    })
    const state = new PreparationProjectState(api)
    await state.load(); state.editManuscript('draft'); await settle()
    state.pendingCandidate = candidate
    state.retry(); await Promise.resolve(); await Promise.resolve()
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ source_video_update: { op: 'set', candidate }, manuscript: { text: 'draft' } }))
    expect(state.pendingCandidate).toBeNull()
  })

  it('probes candidate before B1 commit; manuscript autosave may finish first without persisting candidate', async () => {
    vi.useFakeTimers()
    const candidate = { candidate_token: 'probe-only', display_name: 'new.mp4' }
    const api = fakeApi()
    const state = new PreparationProjectState(api)
    await state.load()
    state.editManuscript('文稿')
    state.stageCandidate(candidate)
    expect(api.createCurrentProject).not.toHaveBeenCalled()
    await settle()
    expect(api.createCurrentProject).toHaveBeenCalledWith({ manuscript: { text: '文稿' } })
    expect(api.saveCurrentProject).not.toHaveBeenCalled()
    expect(state.candidateForProbe).toEqual(candidate)
    await state.startProbe()
    await settle(100)
    expect(api.startSourceVideoProbe).toHaveBeenCalledWith({ source: { kind: 'candidate', candidate_token: 'probe-only' } })
    expect(state.pendingCandidate).toEqual(candidate)
    await settle()
    expect(api.saveCurrentProject).toHaveBeenCalledWith(expect.objectContaining({ source_video_update: { op: 'set', candidate } }))
  })

  it('probe failure retains candidate and can retry; cancel and stale operation results are discarded', async () => {
    vi.useFakeTimers()
    const candidate = { candidate_token: 'A', display_name: 'A.mp4' }
    let finish!: (value: { operation: import('./project-api').ProbeOperationResponse['operation'] }) => void
    const api = fakeApi({
      startSourceVideoProbe: vi.fn(async ({ source }) => ({ operation: { operation_id: 'op-1', status: 'running' as const, source_kind: source.kind } })),
      getSourceVideoProbe: vi.fn((): Promise<import('./project-api').ProbeOperationResponse> => new Promise((resolve) => { finish = resolve })),
      cancelSourceVideoProbe: vi.fn(async (operation_id) => ({ operation: { operation_id, status: 'cancelled' as const, source_kind: 'candidate' as const } })),
    })
    const state = new PreparationProjectState(api)
    await state.load(); state.stageCandidate(candidate); await state.startProbe(); await settle(100)
    expect(state.probeStatus).toBe('running')
    await state.cancelProbe()
    finish({ operation: { operation_id: 'op-1', status: 'completed', source_kind: 'candidate', media: { schema_version: 1, source: { display_name: 'A.mp4', file_size_bytes: '1', modified_time_unix_ns: '2' }, duration_us: '1', format_name: 'mp4', video_streams: [], audio_streams: [] } } })
    await Promise.resolve(); await Promise.resolve()
    expect(state.probeStatus).toBe('cancelled')
    expect(state.pendingCandidate).toBeNull()
    expect(api.saveCurrentProject).not.toHaveBeenCalled()
  })

  it('successful reload discards staged candidate and its probe operation', async () => {
    vi.useFakeTimers()
    const candidate = { candidate_token: 'discard-on-reload', display_name: 'old.mp4' }
    const api = fakeApi({ loadCurrentProject: vi.fn()
      .mockResolvedValueOnce({ status: 'empty' as const })
      .mockResolvedValueOnce({ status: 'empty' as const }) })
    const state = new PreparationProjectState(api)
    await state.load()
    state.stageCandidate(candidate)
    await state.reload()
    expect(state.candidateForProbe).toBeNull()
    expect(state.pendingCandidate).toBeNull()
    expect(state.probeStatus).toBe('idle')
    expect(api.startSourceVideoProbe).not.toHaveBeenCalled()
  })

  it('discards a late Start response when a new candidate is selected', async () => {
    vi.useFakeTimers()
    const first = { candidate_token: 'A', display_name: 'A.mp4' }
    const second = { candidate_token: 'B', display_name: 'B.mp4' }
    let finishStart!: (value: import('./project-api').ProbeOperationResponse) => void
    const api = fakeApi({ startSourceVideoProbe: vi.fn((): Promise<import('./project-api').ProbeOperationResponse> => new Promise((resolve) => { finishStart = resolve })) })
    const state = new PreparationProjectState(api)
    await state.load()
    state.stageCandidate(first)
    const starting = state.startProbe()
    expect(state.probeStatus).toBe('running')
    state.stageCandidate(second)
    expect(state.candidateForProbe).toEqual(second)
    expect(state.probeStatus).toBe('idle')
    finishStart({ operation: { operation_id: 'op-1', status: 'running', source_kind: 'candidate' } })
    await starting
    expect(api.cancelSourceVideoProbe).toHaveBeenCalledWith('op-1')
    expect(api.getSourceVideoProbe).not.toHaveBeenCalled()
    expect(state.candidateForProbe).toEqual(second)
    expect(state.pendingCandidate).toBeNull()
    expect(state.probeStatus).toBe('idle')
    state.dispose()
  })

  it('probe error preserves candidate and manuscript for retry', async () => {
    vi.useFakeTimers()
    const candidate = { candidate_token: 'retry', display_name: 'retry.mp4' }
    const api = fakeApi({ startSourceVideoProbe: vi.fn().mockRejectedValueOnce(new ProjectApiError('probe_failed', '无法检查')).mockResolvedValueOnce({ operation: { operation_id: 'op-2', status: 'completed', source_kind: 'candidate', media: { schema_version: 1, source: { display_name: 'retry.mp4', file_size_bytes: '1', modified_time_unix_ns: '2' }, duration_us: '1', format_name: 'mp4', video_streams: [], audio_streams: [] } } }) })
    const state = new PreparationProjectState(api)
    await state.load(); state.editManuscript('稿'); state.stageCandidate(candidate)
    await state.startProbe()
    expect(state.probeStatus).toBe('failed')
    expect(state.candidateForProbe).toEqual(candidate)
    expect(state.manuscript).toBe('稿')
    await state.startProbe(); await settle(100)
    expect(state.probeStatus).toBe('completed')
    expect(state.pendingCandidate).toEqual(candidate)
  })

  it('load failure retry reloads only; it cannot create from a local edit', async () => {
    vi.useFakeTimers()
    const load = vi.fn().mockRejectedValueOnce(new Error('no service')).mockResolvedValueOnce({ status: 'empty' as const })
    const api = fakeApi({ loadCurrentProject: load })
    const state = new PreparationProjectState(api)
    await state.load()
    state.editManuscript('draft')
    await settle(1000)
    expect(api.createCurrentProject).not.toHaveBeenCalled()
    state.retry(); await Promise.resolve(); await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(2)
    expect(api.createCurrentProject).not.toHaveBeenCalled()
  })

  it('blocks autosave after revision conflict until explicit reload; preserves draft meanwhile', async () => {
    vi.useFakeTimers()
    const api = fakeApi({
      loadCurrentProject: vi.fn(async () => ({ status: 'ready' as const, project: project(), source_video_status: 'available' as const })),
      saveCurrentProject: vi.fn(async () => { throw new ProjectApiError('revision_conflict', 'conflict', '3') }),
    })
    const state = new PreparationProjectState(api)
    await state.load(); state.editManuscript('local draft'); await settle()
    expect(state.status).toBe('conflict')
    state.editManuscript('new local draft'); await settle(1000)
    state.retry(); await settle(1000)
    expect(api.saveCurrentProject).toHaveBeenCalledTimes(1)
    expect(state.manuscript).toBe('new local draft')
  })

  it('keeps missing source status across keep-save, picker cancel is inert, reload applies state', async () => {
    vi.useFakeTimers()
    const load = vi.fn().mockResolvedValueOnce({ status: 'ready' as const, project: project(), source_video_status: 'missing' as const })
      .mockResolvedValueOnce({ status: 'ready' as const, project: project('2', 'server'), source_video_status: 'available' as const })
    const selectSourceVideo = vi.fn(async () => ({ cancelled: true as const }))
    const api = fakeApi({ loadCurrentProject: load, selectSourceVideo })
    const state = new PreparationProjectState(api)
    await state.load()
    const generation = state.generation
    const result = await api.selectSourceVideo()
    if (!result.cancelled) state.stageCandidate(result.source_video)
    expect(state.generation).toBe(generation)
    state.editManuscript('edit'); await settle()
    expect(state.sourceVideoStatus).toBe('missing')
    await state.reload()
    expect(state.manuscript).toBe('server')
    expect(state.sourceVideoStatus).toBe('available')
  })
})
