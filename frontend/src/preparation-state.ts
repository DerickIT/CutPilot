import { ProjectApiError, type ProbeOperation, type Project, type ProjectApi, type ProbeSource, type SourceVideoCandidate } from './project-api'
import { maxManuscriptBytes } from './manuscript-file'

export type SaveStatus = 'loading' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'conflict'
export type ProbeStatus = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled'
export class PreparationProjectState {
  project: Project | null = null
  sourceVideoStatus: 'none' | 'available' | 'missing' = 'none'
  manuscript = ''
  pendingCandidate: SourceVideoCandidate | null = null
  candidateForProbe: SourceVideoCandidate | null = null
  status: SaveStatus = 'loading'
  error = ''
  probeStatus: ProbeStatus = 'idle'
  probeOperation: ProbeOperation | null = null
  probeError = ''
  generation = 0
  private probeSequence = 0
  private activeProbeSource: ProbeSource | null = null
  private probeTimer: ReturnType<typeof setTimeout> | undefined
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
      pendingCandidate: this.pendingCandidate, candidateForProbe: this.candidateForProbe, sourceVideoStatus: this.sourceVideoStatus,
      probeStatus: this.probeStatus, probeOperation: this.probeOperation, probeError: this.probeError }
  }
  private notify() { if (!this.disposed) this.onChange() }
  private clearTimer() { if (this.timer !== undefined) clearTimeout(this.timer); this.timer = undefined }
  private clearProbeTimer() { if (this.probeTimer !== undefined) clearTimeout(this.probeTimer); this.probeTimer = undefined }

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
      this.candidateForProbe = null
      this.probeSequence++
      this.clearProbeTimer()
      this.activeProbeSource = null
      this.probeStatus = 'idle'
      this.probeOperation = null
      this.probeError = ''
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
    const activeOperation = this.probeStatus === 'running' ? this.probeOperation?.operation_id : undefined
    // Invalidate even an in-flight Start call that has not returned its operation ID yet.
    this.probeSequence++
    this.clearProbeTimer()
    if (activeOperation) void this.api.cancelSourceVideoProbe(activeOperation).catch(() => {})
    this.activeProbeSource = null
    this.candidateForProbe = candidate
    this.pendingCandidate = null
    this.probeStatus = 'idle'; this.probeOperation = null; this.probeError = ''
    this.notify()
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
    this.cancelProbe()
    this.generation++
    await this.load() // Only a successful load replaces the draft/candidate.
  }
  private probeSource(): ProbeSource | null {
    if (this.candidateForProbe) return { kind: 'candidate', candidate_token: this.candidateForProbe.candidate_token }
    if (this.project?.source_video) return { kind: 'current', project_id: this.project.project_id, expected_revision: this.project.revision }
    return null
  }
  async startProbe() {
    if (!this.initialized || this.loading || this.disposed || this.probeStatus === 'running') return
    const source = this.probeSource()
    if (!source) { this.probeStatus = 'failed'; this.probeError = '请先选择视频。'; this.notify(); return }
    this.clearProbeTimer()
    const sequence = ++this.probeSequence
    this.activeProbeSource = source
    this.probeStatus = 'running'; this.probeOperation = null; this.probeError = ''; this.notify()
    try {
      const response = await this.api.startSourceVideoProbe({ source })
      if (sequence !== this.probeSequence || this.disposed) {
        if (response.operation.status === 'running') void this.api.cancelSourceVideoProbe(response.operation.operation_id).catch(() => {})
        return
      }
      this.probeOperation = response.operation
      if (response.operation.status === 'running') this.pollProbe(sequence, response.operation.operation_id)
      else this.acceptProbeOperation(sequence, response.operation)
    } catch (error) {
      if (sequence !== this.probeSequence || this.disposed) return
      this.probeStatus = 'failed'; this.probeError = this.probeMessage(error); this.notify()
    }
  }
  private pollProbe(sequence: number, operationId: string) {
    this.probeTimer = setTimeout(async () => {
      this.probeTimer = undefined
      if (sequence !== this.probeSequence || this.disposed) return
      try {
        const response = await this.api.getSourceVideoProbe(operationId)
        if (sequence !== this.probeSequence || this.disposed) return
        if (response.operation.operation_id !== operationId) throw new ProjectApiError('invalid_input', '媒体检查操作标识不匹配。')
        this.probeOperation = response.operation
        if (response.operation.status === 'running') this.pollProbe(sequence, operationId)
        else this.acceptProbeOperation(sequence, response.operation)
      } catch (error) {
        if (sequence !== this.probeSequence || this.disposed) return
        this.probeStatus = 'failed'; this.probeError = this.probeMessage(error)
      }
      this.notify()
    }, 100)
  }
  private acceptProbeOperation(sequence: number, operation: ProbeOperation) {
    if (sequence !== this.probeSequence || this.disposed) return
    this.probeOperation = operation
    this.probeStatus = operation.status
    this.probeError = operation.error?.message ?? ''
    if (operation.status === 'completed' && operation.source_kind === 'candidate' && this.activeProbeSource?.kind === 'candidate' && this.candidateForProbe?.candidate_token === this.activeProbeSource.candidate_token && operation.media?.source.display_name === this.candidateForProbe.display_name) {
      this.pendingCandidate = this.candidateForProbe
      this.candidateForProbe = null
      this.changed()
    }
    this.notify()
  }
  async cancelProbe() {
    if (this.probeStatus !== 'running' || !this.probeOperation) return
    const operationId = this.probeOperation.operation_id
    const sequence = ++this.probeSequence
    this.clearProbeTimer()
    this.probeStatus = 'cancelled'; this.probeError = ''
    try {
      const operation = (await this.api.cancelSourceVideoProbe(operationId)).operation
      if (sequence === this.probeSequence && !this.disposed) this.probeOperation = operation
    } catch {
      if (sequence === this.probeSequence && !this.disposed) this.probeOperation = { operation_id: operationId, status: 'cancelled', source_kind: this.activeProbeSource?.kind ?? 'current' }
    }
    if (sequence === this.probeSequence && !this.disposed) this.notify()
  }
  private probeMessage(error: unknown) {
    if (error instanceof ProjectApiError) return error.message
    return '视频检查失败，请重试。'
  }
  // The desktop close hook may await this, but never starts an undebounced save.
  async prepareToClose(): Promise<void> {
    this.clearTimer()
    if (!this.inFlight) return
    let timeout: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.inFlight, new Promise<void>((resolve) => { timeout = setTimeout(resolve, 1000) })])
    if (timeout !== undefined) clearTimeout(timeout)
  }
  dispose() {
    const activeOperation = this.probeStatus === 'running' ? this.probeOperation?.operation_id : undefined
    this.disposed = true
    this.clearTimer()
    this.probeSequence++
    this.clearProbeTimer()
    if (activeOperation) void this.api.cancelSourceVideoProbe(activeOperation).catch(() => {})
  }
}
