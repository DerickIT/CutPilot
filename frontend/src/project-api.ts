export type Revision = string
export type SourceVideo = { source_path: string; display_name: string; file_size_bytes: string; modified_time_unix_ns: string }
// Frozen semantics: opaque, single-use picker candidate. Adapter maps its concrete backend fields here.
export type SourceVideoCandidate = Readonly<{ candidate_token: string; display_name: string }>
export type Project = { schema_version: 1; project_id: string; revision: Revision; manuscript: { text: string }; source_video: SourceVideo | null }
export type LoadCurrentProjectResponse = { status: 'empty' } | { status: 'ready'; project: Project; source_video_status: 'none' | 'available' | 'missing' }
export type SelectSourceVideoResponse = { cancelled: true } | { cancelled: false; source_video: SourceVideoCandidate }
export type ProjectResponse = { project: Project }
export type CreateProjectInput = { manuscript: { text: string }; source_video_candidate?: SourceVideoCandidate }
export type SaveProjectInput = { project_id: string; expected_revision: Revision; manuscript: { text: string }; source_video_update: { op: 'keep' } | { op: 'set'; candidate: SourceVideoCandidate } }
export type ProbeSource =
  | { kind: 'candidate'; candidate_token: string }
  | { kind: 'current'; project_id: string; expected_revision: Revision }
export type ProbeMetadata = {
  schema_version: 1
  source: { display_name: string; file_size_bytes: string; modified_time_unix_ns: string }
  duration_us: string
  format_name: string
  video_streams: Array<{ index: number; codec_name: string; width: number; height: number; rotation?: number | null }>
  audio_streams: Array<{ index: number; codec_name: string }>
}
export type ProbeOperation = {
  operation_id: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  source_kind: 'candidate' | 'current'
  media?: ProbeMetadata
  error?: { code: string; path?: string; message: string; hint?: string }
}
export type StartSourceVideoProbeInput = { source: ProbeSource }
export type ProbeOperationResponse = { operation: ProbeOperation }
export interface ProjectApi {
  loadCurrentProject(): Promise<LoadCurrentProjectResponse>
  createCurrentProject(input: CreateProjectInput): Promise<ProjectResponse>
  saveCurrentProject(input: SaveProjectInput): Promise<ProjectResponse>
  selectSourceVideo(): Promise<SelectSourceVideoResponse>
  startSourceVideoProbe(input: StartSourceVideoProbeInput): Promise<ProbeOperationResponse>
  getSourceVideoProbe(operationId: string): Promise<ProbeOperationResponse>
  cancelSourceVideoProbe(operationId: string): Promise<ProbeOperationResponse>
}
export class ProjectApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly current_revision?: Revision) { super(message); this.name = 'ProjectApiError' }
}
export const unavailableProjectApi: ProjectApi = {
  async loadCurrentProject() { throw new ProjectApiError('integration_unavailable', '当前项目接口尚未接入，无法加载或保存项目。') },
  async createCurrentProject() { throw new ProjectApiError('integration_unavailable', '项目保存接口尚未接入。') },
  async saveCurrentProject() { throw new ProjectApiError('integration_unavailable', '项目保存接口尚未接入。') },
  async selectSourceVideo() { throw new ProjectApiError('integration_unavailable', '系统视频选择器尚未接入。') },
  async startSourceVideoProbe() { throw new ProjectApiError('integration_unavailable', '视频检查接口尚未接入。') },
  async getSourceVideoProbe() { throw new ProjectApiError('integration_unavailable', '视频检查接口尚未接入。') },
  async cancelSourceVideoProbe() { throw new ProjectApiError('integration_unavailable', '视频检查接口尚未接入。') },
}
export type SaveStatus = 'loading' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'conflict'
