import { ProjectApiError, type Project, type ProjectApi, type SourceVideoCandidate } from './project-api'
import { maxManuscriptBytes } from './manuscript-file'

export type SaveStatus = 'loading' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'conflict'
export class PreparationProjectState {
  project: Project | null = null
  sourceVideoStatus: 'none' | 'available' | 'missing' = 'none'
  manuscript = ''
  pendingCandidate: SourceVideoCandidate | null = null
  status: SaveStatus = 'loading'
  error = ''
  generation = 0
  initialized = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private inFlight: Promise<void> | null = null
  private loading = false
  private blocked: 'failure' | 'conflict' | null = null
  private disposed = false
  private dueAt = 0

  constructor(private readonly api: ProjectApi, private readonly onChange: () => void = () => {}) {}

  snapshot() {
    return { status: this.status, error: this.error, initialized: this.initialized,
      manuscript: this.manuscript, selectedSource: this.project?.source_video ?? null,
      pendingCandidate: this.pendingCandidate, sourceVideoStatus: this.sourceVideoStatus }
  }
  private notify() { if (!this.disposed) this.onChange() }
  private clearTimer() { if (this.timer !== undefined) clearTimeout(this.timer); this.timer = undefined }

  async load(): Promise<void> {
    if (this.loading || this.inFlight || this.disposed) return
    this.loading = true
    this.status = 'loading'
    this.error = ''
    this.notify()
    try {
      const result = await this.api.loadCurrentProject()
      if (this.disposed) return
      this.project = result.status === 'ready' ? result.project : null
      this.manuscript = result.status === 'ready' ? result.project.manuscript.text : ''
      this.sourceVideoStatus = result.status === 'ready' ? result.source_video_status : 'none'
      this.pendingCandidate = null
      this.initialized = true
      this.blocked = null
      this.status = 'saved'
    } catch {
      // A failed load is not an empty project and must never enable Create.
      this.initialized = false
      this.status = 'failed'
      this.error = '无法加载当前项目，请重试加载；不会创建或覆盖项目。'
    } finally { this.loading = false; this.notify() }
  }

  editManuscript(text: string) {
    if (!this.initialized || this.loading || this.disposed) return
    this.manuscript = text // No trim, segmentation, newline conversion, or response text assignment.
    this.changed()
  }
  stageCandidate(candidate: SourceVideoCandidate) {
    if (!this.initialized || this.loading || this.disposed) return
    this.pendingCandidate = candidate
    this.changed()
  }
  private changed() {
    this.generation++
    this.dueAt = Date.now() + 500
    if (!this.blocked) { this.status = 'unsaved'; this.error = ''; this.schedule() }
    this.notify()
  }
  private schedule() {
    this.clearTimer()
    this.timer = setTimeout(() => { this.timer = undefined; this.startSave() }, Math.max(0, this.dueAt - Date.now()))
  }
  retry() {
    if (!this.initialized) { void this.load(); return }
    if (this.blocked === 'conflict' || this.disposed) return
    this.blocked = null
    this.clearTimer()
    this.dueAt = Date.now()
    this.startSave()
  }
  private startSave() {
    if (!this.initialized || this.loading || this.inFlight || this.blocked || this.disposed) return
    if (!this.project && this.manuscript === '' && !this.pendingCandidate) {
      this.status = 'saved'; this.notify(); return // No empty row on startup or edit-then-clear.
    }
    this.inFlight = this.save().finally(() => {
      this.inFlight = null
      if (!this.blocked && this.status === 'unsaved' && !this.disposed) this.schedule()
    })
  }
  private async save() {
    const generation = this.generation
    const text = this.manuscript
    const candidate = this.pendingCandidate
    this.status = 'saving'
    this.error = ''
    this.notify()
    try {
      if (new TextEncoder().encode(text).byteLength > maxManuscriptBytes) {
        throw new ProjectApiError('invalid_manuscript', '文稿不能超过 1 MiB，请缩短后重试。')
      }
      const response = this.project
        ? await this.api.saveCurrentProject({ project_id: this.project.project_id, expected_revision: this.project.revision,
            manuscript: { text }, source_video_update: candidate ? { op: 'set', candidate } : { op: 'keep' } })
        : await this.api.createCurrentProject({ manuscript: { text }, ...(candidate ? { source_video_candidate: candidate } : {}) })
      // Update only the committed projection, never the editable manuscript.
      this.project = response.project
      if (candidate) {
        this.sourceVideoStatus = 'available'
        if (this.pendingCandidate === candidate) this.pendingCandidate = null
      }
      // A keep save must preserve a previously validated missing status.
      this.status = generation === this.generation ? 'saved' : 'unsaved'
    } catch (error) {
      const code = error instanceof ProjectApiError ? error.code : undefined
      if (code === 'revision_conflict') {
        this.blocked = 'conflict'; this.status = 'conflict'
        this.error = '项目已在其他位置更改，请重新加载或复制草稿。'
      } else {
        this.blocked = 'failure'; this.status = 'failed'
        this.error = code === 'invalid_manuscript' ? '文稿不能超过 1 MiB，请缩短后重试。' : '保存失败，草稿和待选视频仍保留，请重试。'
      }
      this.clearTimer()
    }
    this.notify()
  }
  async reload() {
    if (this.inFlight || this.loading || this.disposed) return
    this.clearTimer()
    this.generation++
    await this.load() // Only a successful load replaces the draft/candidate.
  }
  // The desktop close hook may await this, but never starts an undebounced save.
  async prepareToClose(): Promise<void> {
    this.clearTimer()
    if (!this.inFlight) return
    let timeout: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.inFlight, new Promise<void>((resolve) => { timeout = setTimeout(resolve, 1000) })])
    if (timeout !== undefined) clearTimeout(timeout)
  }
  dispose() { this.disposed = true; this.clearTimer() }
}
