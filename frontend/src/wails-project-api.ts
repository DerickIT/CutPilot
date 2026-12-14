import * as B1 from '../bindings/example.com/cutpilot/internal/app/b1service'
import type { B1LoadResult } from '../bindings/example.com/cutpilot/internal/store/models'
import type { B1Project } from '../bindings/example.com/cutpilot/internal/domain/models'
import type {
  CreateProjectInput,
  LoadCurrentProjectResponse,
  Project,
  ProjectApi,
  ProjectResponse,
  SaveProjectInput,
  SelectSourceVideoResponse,
  SourceVideoCandidate,
  StartSourceVideoProbeInput,
  ProbeOperationResponse,
  ProbeOperation,
  ProbeMetadata,
} from './project-api'
import { ProjectApiError as ApiError } from './project-api'
import type {
  B1CreateCurrentProjectResponse,
  B1LoadCurrentProjectResponse,
  B1SaveCurrentProjectResponse,
  B1SelectSourceVideoEnvelope,
  B1ProjectResponse,
  B1SelectSourceVideoResponse,
  Error as WireError,
} from '../bindings/example.com/cutpilot/internal/app/models'

function unwrap<Data>(response: { ok: boolean; data?: Data | null; error?: WireError | null }): Data {
  if (!response.ok || !response.data) {
    const error = response.error
    throw new ApiError(error?.code ?? 'unknown_error', error?.message ?? '项目操作失败，请重试。', error?.current_revision)
  }
  return response.data
}

function mapProject(value: B1Project): Project {
  return {
    schema_version: 1,
    project_id: value.project_id,
    revision: value.revision,
    manuscript: { text: value.manuscript.text },
    source_video: value.source_video ? {
      source_path: value.source_video.source_path,
      display_name: value.source_video.display_name,
      file_size_bytes: value.source_video.file_size_bytes,
      modified_time_unix_ns: value.source_video.modified_time_unix_ns,
    } : null,
  }
}

export function mapC1ProbeOperationResponse(response: import('../bindings/example.com/cutpilot/internal/app/models').C1ProbeOperationResponse): ProbeOperationResponse {
  const data = unwrap<import('../bindings/example.com/cutpilot/internal/app/models').C1ProbeOperation>(response)
  const value = data
  const invalid = () => { throw new ApiError('invalid_probe_response', '媒体检查响应无效，请重试。') }
  if (!/^[a-f0-9]{32}$/.test(value.operation_id) ||
      !['running', 'completed', 'failed', 'cancelled'].includes(value.status) ||
      !['candidate', 'current'].includes(value.source_kind)) return invalid()
  let media: ProbeMetadata | undefined
  if (value.status === 'completed') {
    const data = value.media
    const decimal = (text: string) => /^(0|[1-9]\d*)$/.test(text) && BigInt(text) <= 9223372036854775807n
    if (!data || data.schema_version !== 1 || !data.source?.display_name || !data.format_name ||
        !decimal(data.duration_us) || BigInt(data.duration_us) <= 0n ||
        !decimal(data.source.file_size_bytes) || !decimal(data.source.modified_time_unix_ns) ||
        !data.video_streams?.length || !data.audio_streams?.length) return invalid()
    const index = (number: number) => Number.isSafeInteger(number) && number >= 0
    const video = data.video_streams.map((stream) => {
      if (!index(stream.index) || !stream.codec_name || !Number.isSafeInteger(stream.width) ||
          !Number.isSafeInteger(stream.height) || stream.width! <= 0 || stream.height! <= 0 ||
          (stream.rotation != null && !Number.isSafeInteger(stream.rotation))) return invalid()
      return { index: stream.index, codec_name: stream.codec_name, width: stream.width!, height: stream.height!, rotation: stream.rotation }
    })
    if (data.audio_streams.some((stream) => !index(stream.index) || !stream.codec_name)) return invalid()
    media = { schema_version: 1, source: { ...data.source }, duration_us: data.duration_us,
      format_name: data.format_name, video_streams: video, audio_streams: data.audio_streams.map((stream) => ({ ...stream })) }
  } else if (value.media) return invalid()
  if ((value.status === 'failed' || value.status === 'cancelled') && !value.error?.code) return invalid()
  return { operation: { operation_id: value.operation_id, status: value.status as ProbeOperation['status'],
    source_kind: value.source_kind as ProbeOperation['source_kind'], ...(media ? { media } : {}),
    ...(value.error ? { error: { code: value.error.code, message: value.error.message } } : {}) } }
}

export const projectApi: ProjectApi = {
  async loadCurrentProject(): Promise<LoadCurrentProjectResponse> {
    const response = await B1.LoadCurrentProject() as B1LoadCurrentProjectResponse
    const data = unwrap<B1LoadResult>(response)
    if (data.status === 'empty') return { status: 'empty' }
    if (!data.project) throw new ApiError('project_corrupt', '保存的项目数据无效。')
    return {
      status: 'ready',
      project: mapProject(data.project),
      source_video_status: data.source_video_status as 'none' | 'available' | 'missing',
    }
  },
  async createCurrentProject(input: CreateProjectInput): Promise<ProjectResponse> {
    const response = await B1.CreateCurrentProject(input) as B1CreateCurrentProjectResponse
    const data = unwrap<B1ProjectResponse>(response)
    return { project: mapProject(data.project) }
  },
  async saveCurrentProject(input: SaveProjectInput): Promise<ProjectResponse> {
    const response = await B1.SaveCurrentProject(input) as B1SaveCurrentProjectResponse
    const data = unwrap<B1ProjectResponse>(response)
    return { project: mapProject(data.project) }
  },
  async selectSourceVideo(): Promise<SelectSourceVideoResponse> {
    const response = await B1.SelectSourceVideo() as B1SelectSourceVideoEnvelope
    const data = unwrap<B1SelectSourceVideoResponse>(response)
    if (data.cancelled || !data.source_video) return { cancelled: true }
    return { cancelled: false, source_video: data.source_video as SourceVideoCandidate }
  },
  async startSourceVideoProbe(input: StartSourceVideoProbeInput): Promise<ProbeOperationResponse> {
    return mapC1ProbeOperationResponse(await B1.StartSourceVideoProbe(input))
  },
  async getSourceVideoProbe(operationId: string): Promise<ProbeOperationResponse> {
    return mapC1ProbeOperationResponse(await B1.GetSourceVideoProbe(operationId))
  },
  async cancelSourceVideoProbe(operationId: string): Promise<ProbeOperationResponse> {
    return mapC1ProbeOperationResponse(await B1.CancelSourceVideoProbe(operationId))
  },
}
