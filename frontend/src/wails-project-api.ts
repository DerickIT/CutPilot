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
}
