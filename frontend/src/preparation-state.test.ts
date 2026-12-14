import { afterEach, describe, expect, it, vi } from 'vitest'
import { PreparationProjectState } from './preparation-state'
import { ProjectApiError, type Project, type ProjectApi } from './project-api'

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
    ...overrides,
  }
}
async function settle(ms = 510) { await vi.advanceTimersByTimeAsync(ms); await Promise.resolve() }
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('B1 preparation state', () => {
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
    const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ project: project('1', 'draft') })
    const api = fakeApi({ createCurrentProject: vi.fn(async () => ({ project: project('1', 'draft') })), saveCurrentProject: save })
    const state = new PreparationProjectState(api)
    await state.load(); state.editManuscript('draft'); await settle()
    state.stageCandidate(candidate); await settle()
    expect(state.status).toBe('failed')
    expect(state.manuscript).toBe('draft')
    expect(state.pendingCandidate).toEqual(candidate)
    state.retry(); await Promise.resolve(); await Promise.resolve()
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ source_video_update: { op: 'set', candidate }, manuscript: { text: 'draft' } }))
    expect(state.pendingCandidate).toBeNull()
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
