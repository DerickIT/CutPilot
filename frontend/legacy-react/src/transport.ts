import { fixtureMeta, fixtureProject, templateCards, type FixtureWord } from './fixture'
import * as WailsService from '../bindings/example.com/cutpilot/internal/app/index.js'
export function hasWailsBridge(environment: unknown = typeof window === 'undefined' ? undefined : window): boolean {
  try {
    if (environment === null || typeof environment !== 'object') return false
    const root = environment as Record<string, unknown>

    const chrome = root.chrome
    if (chrome !== null && typeof chrome === 'object') {
      const webview = (chrome as Record<string, unknown>).webview
      if (webview !== null && typeof webview === 'object' && typeof (webview as Record<string, unknown>).postMessage === 'function') return true
    }

    const webkit = root.webkit
    if (webkit !== null && typeof webkit === 'object') {
      const messageHandlers = (webkit as Record<string, unknown>).messageHandlers
      if (messageHandlers !== null && typeof messageHandlers === 'object') {
        const external = (messageHandlers as Record<string, unknown>).external
        if (external !== null && typeof external === 'object' && typeof (external as Record<string, unknown>).postMessage === 'function') return true
      }
    }

    const wails = root.wails
    return wails !== null && typeof wails === 'object' && typeof (wails as Record<string, unknown>).invoke === 'function'
  } catch {
    return false
  }
}
export type Int64Wire = bigint | number | string
export type Uint64Wire = bigint | number | string

export interface TransportError {
  readonly code: string
  readonly path?: string
  readonly message: string
  readonly hint?: string
}

export interface TransportResponse<T> {
  readonly ok: boolean
  readonly data?: T
  readonly warnings?: readonly string[]
  readonly error?: TransportError
}

export type Capability =
  | 'project_summary'
  | 'get_transcript_range'
  | 'find_words'
  | 'get_scene_plan'
  | 'get_timeline'
  | 'search_templates'
  | 'get_template_schema'
  | 'get_cleanup_proposals'
  | 'inspect_preview_frame'
  | 'project_recovery'
  | 'dispatch_turn'
  | 'export_project'
  | 'prepare_playback'
  | 'get_job'
  | 'cancel_job'
  | 'retry_job'
  | 'artifact_current'
  | 'select_media_file'
  | 'select_transcript_file'
  | 'select_document_file'
  | 'import_project'
  | 'import_project_files'
  | 'import_project_video'
  | 'import_project_gateway'
  | 'import_project_document'
  | 'get_history'
  | 'apply_history'
export interface TimeRange {
  readonly startUs: bigint
  readonly endUs: bigint
}

export interface ProjectSummaryRequest {}
export interface ProjectSummary {
  readonly projectId: string
  readonly revision: bigint
  readonly durationUs: bigint
  readonly assetCount: number
  readonly clipCount: number
  readonly wordCount: number
}

export interface TranscriptRangeRequest {
  readonly range: TimeRange
}
export interface TranscriptWord {
  readonly id: string
  readonly source: TimeRange
  readonly text: string
}
export interface TranscriptRangeResponse {
  readonly words: readonly TranscriptWord[]
}

export interface FindWordsRequest {
  readonly query: string
}
export interface FindWordsResponse {
  readonly words: readonly TranscriptWord[]
}

export interface ScenePlanRequest {}
export interface Clip {
  readonly id: string
  readonly assetId: string
  readonly source: TimeRange
}
export interface ScenePlanResponse {
  readonly clips: readonly Clip[]
}

export interface TimelineRequest {}
export interface OverlayAnchor {
  readonly wordId: string
  readonly offsetUs: bigint
}
export interface Overlay {
  readonly id: string
  readonly templateId: string
  readonly lane: string
  readonly startUs: bigint
  readonly durationUs: bigint
  readonly anchor?: OverlayAnchor
}
export interface TimelineResponse {
  readonly clips: readonly Clip[]
  readonly overlays: readonly Overlay[]
}

export interface SearchTemplatesRequest {
  readonly query: string
}
export interface TemplateDescriptor {
  readonly id: string
  readonly name: string
}
export interface SearchTemplatesResponse {
  readonly templates: readonly TemplateDescriptor[]
}

export interface TemplateSchemaRequest {
  readonly templateId: string
}
export interface TemplateSchemaResponse {
  readonly schema: unknown
}

export interface CleanupProposalsRequest {}
export interface CleanupProposalsResponse {
  readonly ops: readonly unknown[]
}

export interface InspectPreviewFrameRequest {
  readonly projectId: string
  readonly revision: bigint
  readonly timeUs: bigint
}
export interface ProjectRecovery {
  readonly projectId: string
  readonly revision: bigint
  readonly assetId: string
  readonly sourcePath: string
  readonly sourceAvailable: boolean
  readonly digest: string
  readonly status: 'ready' | 'missing_media'
  readonly sourceStatus: 'available' | 'missing'
}
export interface InspectPreviewFrameResponse {
  /** Base64-encoded PNG bytes without a data URL prefix. */
  readonly image: string
  readonly mimeType: 'image/png'
  readonly encoding: 'base64'
  readonly timeUs: bigint
  readonly sourceRevision: bigint
  readonly width: number
  readonly height: number
}

export interface ImportProjectRequest {
  readonly projectId: string
  readonly videoPath: string
  readonly transcriptJSON: Uint8Array
}
export interface ImportProjectFilesRequest {
  readonly projectId: string
  readonly videoPath: string
  readonly transcriptPath: string
}
export interface ImportProjectVideoRequest {
  readonly projectId: string
  readonly videoPath: string
}
export interface ImportProjectDocumentRequest {
  readonly projectId: string
  readonly videoPath: string
  readonly documentPath: string
}
export interface ImportProjectResponse {
  readonly projectId: string
  readonly revision: bigint
  readonly assetId: string
  readonly durationUs: bigint
  readonly wordCount: number
}
export interface FileSelectionResponse {
  readonly path: string
}

export interface WireRange {
  readonly start_us: string
  readonly end_us: string
}
export interface WireOverlay {
  readonly id: string
  readonly template_id: string
  readonly lane: string
  readonly start_us: string
  readonly duration_us: string
  readonly anchor?: { readonly word_id: string; readonly offset_us: string }
}
export interface WireOp {
  readonly kind: string
  readonly asset?: { readonly id: string; readonly role: string; readonly duration_us: string; readonly source_path?: string; readonly digest?: string }
  readonly clip?: { readonly id: string; readonly asset_id: string; readonly source: WireRange }
  readonly word?: { readonly id: string; readonly source: WireRange; readonly text: string }
  readonly overlay?: WireOverlay
  readonly id?: string
  readonly word_id?: string
  readonly text?: string
  readonly words?: readonly { readonly id: string; readonly source: WireRange; readonly text: string }[]
  readonly source?: WireRange
  readonly range?: WireRange
  readonly index?: number
  readonly overlay_snapshot?: readonly WireOverlay[]
  readonly clip_snapshot?: readonly { readonly id: string; readonly asset_id: string; readonly source: WireRange }[]
  readonly start_word_id?: string
  readonly end_word_id?: string
  readonly reason?: string
  readonly confidence?: number
}
export interface WireTurn {
  readonly id: string
  readonly project_id: string
  readonly base_revision: string
  readonly actor: string
  readonly ops: readonly WireOp[]
}
export interface DispatchTurnRequest {
  readonly turn: WireTurn
}
export interface DispatchTurnResponse {
  readonly revision: bigint
}
export interface JobSnapshot {
  readonly projectId: string
  readonly id: string
  readonly identity: string
  readonly kind: string
  readonly sourceRevision: bigint
  readonly status: string
  readonly progress: number
  readonly retryCount: number
  readonly artifact?: { readonly ref?: string; readonly digest?: string; readonly sourceRevision: bigint; readonly metadata?: Readonly<Record<string, string>> }
  readonly failure?: { readonly code: string; readonly message: string; readonly retryable: boolean }
}
export interface ExportProjectRequest { readonly projectId: string; readonly sourceRevision: bigint }
export interface ExportProjectResponse { readonly job: JobSnapshot; readonly outputPath: string }
export interface PlaybackResponse { readonly job: JobSnapshot; readonly url: string }
export interface GetJobRequest { readonly projectId: string; readonly id: string }
export interface CancelJobRequest { readonly projectId: string; readonly id: string; readonly baseRevision?: bigint }
export interface RetryJobRequest { readonly projectId: string; readonly id: string; readonly baseRevision?: bigint }
export interface ArtifactCurrentRequest { readonly projectId: string; readonly id: string; readonly sourceRevision: bigint }
export interface HistoryEntry { readonly id: string }
export interface HistoryResponse { readonly undo: readonly HistoryEntry[]; readonly redo: readonly HistoryEntry[] }
export interface HistoryActionRequest { readonly projectId: string; readonly direction: 'undo' | 'redo' }
export interface HistoryActionResponse { readonly revision: bigint }

export interface Transport {
  projectRecovery?(): Promise<TransportResponse<ProjectRecovery>>
  projectSummary(request?: ProjectSummaryRequest): Promise<TransportResponse<ProjectSummary>>
  getTranscriptRange(request: TranscriptRangeRequest): Promise<TransportResponse<TranscriptRangeResponse>>
  findWords(request: FindWordsRequest): Promise<TransportResponse<FindWordsResponse>>
  getScenePlan(request?: ScenePlanRequest): Promise<TransportResponse<ScenePlanResponse>>
  getTimeline(request?: TimelineRequest): Promise<TransportResponse<TimelineResponse>>
  searchTemplates(request: SearchTemplatesRequest): Promise<TransportResponse<SearchTemplatesResponse>>
  getTemplateSchema(request: TemplateSchemaRequest): Promise<TransportResponse<TemplateSchemaResponse>>
  getCleanupProposals(request?: CleanupProposalsRequest): Promise<TransportResponse<CleanupProposalsResponse>>
  inspectPreviewFrame(request: InspectPreviewFrameRequest): Promise<TransportResponse<InspectPreviewFrameResponse>>
  dispatchTurn(request: DispatchTurnRequest): Promise<TransportResponse<DispatchTurnResponse>>
  exportProject?(request: ExportProjectRequest): Promise<TransportResponse<ExportProjectResponse>>
  preparePlayback?(request: ExportProjectRequest): Promise<TransportResponse<PlaybackResponse>>
  getJob?(request: GetJobRequest): Promise<TransportResponse<JobSnapshot>>
  cancelJob?(request: CancelJobRequest): Promise<TransportResponse<JobSnapshot>>
  retryJob?(request: RetryJobRequest): Promise<TransportResponse<JobSnapshot>>
  artifactCurrent?(request: ArtifactCurrentRequest): Promise<TransportResponse<{ readonly current: boolean }>>
  history?(request: { readonly projectId: string }): Promise<TransportResponse<HistoryResponse>>
  applyHistory?(request: HistoryActionRequest): Promise<TransportResponse<HistoryActionResponse>>
  selectMediaFile?(): Promise<TransportResponse<FileSelectionResponse>>
  selectTranscriptFile?(): Promise<TransportResponse<FileSelectionResponse>>
  selectDocumentFile?(): Promise<TransportResponse<FileSelectionResponse>>
  importProject(request: ImportProjectRequest): Promise<TransportResponse<ImportProjectResponse>>
  importProjectFiles?(request: ImportProjectFilesRequest): Promise<TransportResponse<ImportProjectResponse>>
  importProjectVideo?(request: ImportProjectVideoRequest): Promise<TransportResponse<ImportProjectResponse>>
  importProjectGateway?(request: ImportProjectVideoRequest): Promise<TransportResponse<ImportProjectResponse>>
  importProjectDocument?(request: ImportProjectDocumentRequest): Promise<TransportResponse<ImportProjectResponse>>
}

/**
 * A narrow injected seam for the future Wails shell. The shell owns the actual
 * generated binding and only needs to route a capability and JSON-shaped input.
 */
export interface TransportInvoker {
  invoke(capability: Capability, request: unknown): Promise<unknown> | unknown
}

export function createGeneratedWailsInvoker(): TransportInvoker {
  return {
    invoke(capability, request) {
      switch (capability) {
        case 'select_media_file': return WailsService.Service.SelectMediaFile()
        case 'select_transcript_file': return WailsService.Service.SelectTranscriptFile()
        case 'select_document_file': return WailsService.Service.SelectDocumentFile()
        case 'project_summary': return WailsService.Service.ProjectSummary()
        case 'get_transcript_range': return WailsService.Service.GetTranscriptRange(request as { range: { start_us: string; end_us: string } })
        case 'find_words': return WailsService.Service.FindWords(request as { query: string })
        case 'get_scene_plan': return WailsService.Service.GetScenePlan()
        case 'get_timeline': return WailsService.Service.GetTimeline()
        case 'search_templates': return WailsService.Service.SearchTemplates(request as { query: string })
        case 'get_template_schema': return WailsService.Service.GetTemplateSchema(request as { template_id: string })
        case 'get_cleanup_proposals': return WailsService.Service.GetCleanupProposals()
        case 'inspect_preview_frame': return WailsService.Service.InspectPreviewFrame(request as { project_id: string; revision: string; time_us: string })
        case 'project_recovery': return WailsService.Service.ProjectRecovery()
        case 'dispatch_turn': return WailsService.Service.DispatchTurn(request as Parameters<typeof WailsService.Service.DispatchTurn>[0])
        case 'export_project': return WailsService.Service.ExportProject(request as Parameters<typeof WailsService.Service.ExportProject>[0])
        case 'prepare_playback': return WailsService.Service.PreparePlayback(request as Parameters<typeof WailsService.Service.PreparePlayback>[0])
        case 'get_job': return WailsService.Service.GetJob(request as { project_id: string; id: string })
        case 'cancel_job': return WailsService.Service.CancelJob(request as { project_id: string; id: string; base_revision?: string })
        case 'retry_job': return WailsService.Service.RetryJob(request as { project_id: string; id: string; base_revision?: string })
        case 'artifact_current': return WailsService.Service.ArtifactCurrent(request as { project_id: string; id: string; source_revision: string })
        case 'import_project': return WailsService.Service.ImportProject(request as { project_id: string; video_path: string; transcript_json: string | null })
        case 'import_project_files': return WailsService.Service.ImportProjectFiles(request as { project_id: string; video_path: string; transcript_path: string })
        case 'import_project_video': return WailsService.Service.ImportProjectVideo(request as { project_id: string; video_path: string })
        case 'import_project_document': return WailsService.Service.ImportProjectDocument(request as { project_id: string; video_path: string; document_path: string })
        case 'get_history': return WailsService.Service.GetHistory(request as { project_id: string })
        case 'apply_history': return WailsService.Service.ApplyHistory(request as { project_id: string; direction: string })
        default: throw new TransportProtocolError(`unsupported Wails capability: ${capability}`)
      }
    },
  }
}

export interface TransportOptions {
  readonly invoker?: TransportInvoker
  readonly dispatchTurn?: (request: DispatchTurnRequest) => Promise<unknown> | unknown
  readonly fallback?: Transport
}

const MIN_INT64 = -(1n << 63n)
const MAX_INT64 = (1n << 63n) - 1n
const MAX_UINT64 = (1n << 64n) - 1n

export class TransportProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TransportProtocolError'
  }
}

function objectRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TransportProtocolError(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new TransportProtocolError(`${label} must be a string`)
  return value
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined
  return requiredString(value, label)
}

function requiredBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new TransportProtocolError(`${label} must be a boolean`)
  return value
}

function requiredStringArray(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new TransportProtocolError(`${label} must be an array of strings`)
  }
  return value
}

function requiredSafeNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new TransportProtocolError(`${label} must be a safe integer`)
  }
  return value
}

function parseInteger(value: Int64Wire, label: string, min: bigint, max: bigint): bigint {
  let parsed: bigint
  if (typeof value === 'bigint') {
    parsed = value
  } else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TransportProtocolError(`${label} must be a safe integer`)
    parsed = BigInt(value)
  } else if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    try {
      parsed = BigInt(value)
    } catch {
      throw new TransportProtocolError(`${label} must be a decimal integer`)
    }
  } else {
    throw new TransportProtocolError(`${label} must be a decimal integer`)
  }
  if (parsed < min || parsed > max) throw new TransportProtocolError(`${label} is outside its integer range`)
  return parsed
}

export function decodeInt64(value: unknown, label = 'int64'): bigint {
  return parseInteger(value as Int64Wire, label, MIN_INT64, MAX_INT64)
}

export function decodeUint64(value: unknown, label = 'uint64'): bigint {
  return parseInteger(value as Int64Wire, label, 0n, MAX_UINT64)
}

/** Encode signed microseconds as a decimal string so JSON never rounds them. */
export function encodeInt64(value: bigint, label = 'int64'): string {
  return parseInteger(value, label, MIN_INT64, MAX_INT64).toString()
}

/** Encode unsigned revisions as a decimal string so JSON never rounds them. */
export function encodeUint64(value: bigint, label = 'uint64'): string {
  return parseInteger(value, label, 0n, MAX_UINT64).toString()
}

function decodeError(value: unknown): TransportError {
  const error = objectRecord(value, 'error')
  return {
    code: requiredString(error.code, 'error.code'),
    path: optionalString(error.path, 'error.path'),
    message: requiredString(error.message, 'error.message'),
    hint: optionalString(error.hint, 'error.hint'),
  }
}

/** Validate the shared envelope before decoding the endpoint-specific payload. */
export function decodeTransportResponse<T>(value: unknown, decodeData: (data: unknown) => T): TransportResponse<T> {
  const response = objectRecord(value, 'transport response')
  const ok = requiredBoolean(response.ok, 'response.ok')
  const hasData = Object.prototype.hasOwnProperty.call(response, 'data') && response.data !== undefined
  const hasError = Object.prototype.hasOwnProperty.call(response, 'error') && response.error !== undefined

  if (response.warnings !== undefined) requiredStringArray(response.warnings, 'response.warnings')
  if (ok && hasError) throw new TransportProtocolError('successful response cannot contain error')
  if (!ok && hasData) throw new TransportProtocolError('failed response cannot contain data')
  if (!ok && !hasError) throw new TransportProtocolError('failed response must contain error')

  return {
    ok,
    ...(hasData ? { data: decodeData(response.data) } : {}),
    ...(response.warnings !== undefined ? { warnings: response.warnings as readonly string[] } : {}),
    ...(hasError ? { error: decodeError(response.error) } : {}),
  }
}

function decodeRange(value: unknown, label: string): TimeRange {
  const range = objectRecord(value, label)
  return {
    startUs: decodeInt64(range.start_us, `${label}.start_us`),
    endUs: decodeInt64(range.end_us, `${label}.end_us`),
  }
}

function decodeWord(value: unknown, label: string): TranscriptWord {
  const word = objectRecord(value, label)
  return {
    id: requiredString(word.id, `${label}.id`),
    source: decodeRange(word.source, `${label}.source`),
    text: requiredString(word.text, `${label}.text`),
  }
}

function decodeWords(value: unknown, label: string): readonly TranscriptWord[] {
  if (!Array.isArray(value)) throw new TransportProtocolError(`${label} must be an array`)
  return value.map((word, index) => decodeWord(word, `${label}[${index}]`))
}

function decodeClip(value: unknown, label: string): Clip {
  const clip = objectRecord(value, label)
  return {
    id: requiredString(clip.id, `${label}.id`),
    assetId: requiredString(clip.asset_id, `${label}.asset_id`),
    source: decodeRange(clip.source, `${label}.source`),
  }
}

function decodeClips(value: unknown, label: string): readonly Clip[] {
  if (!Array.isArray(value)) throw new TransportProtocolError(`${label} must be an array`)
  return value.map((clip, index) => decodeClip(clip, `${label}[${index}]`))
}

function decodeOverlay(value: unknown, label: string): Overlay {
  const overlay = objectRecord(value, label)
  const anchor = overlay.anchor === undefined || overlay.anchor === null
    ? undefined
    : (() => {
        const decoded = objectRecord(overlay.anchor, `${label}.anchor`)
        return {
          wordId: requiredString(decoded.word_id, `${label}.anchor.word_id`),
          offsetUs: decodeInt64(decoded.offset_us, `${label}.anchor.offset_us`),
        }
      })()
  return {
    id: requiredString(overlay.id, `${label}.id`),
    templateId: requiredString(overlay.template_id, `${label}.template_id`),
    lane: requiredString(overlay.lane, `${label}.lane`),
    startUs: decodeInt64(overlay.start_us, `${label}.start_us`),
    durationUs: decodeInt64(overlay.duration_us, `${label}.duration_us`),
    ...(anchor ? { anchor } : {}),
  }
}

function decodeOverlays(value: unknown): readonly Overlay[] {
  if (!Array.isArray(value)) throw new TransportProtocolError('overlays must be an array')
  return value.map((overlay, index) => decodeOverlay(overlay, `overlays[${index}]`))
}

function decodeProjectSummary(value: unknown): ProjectSummary {
  const summary = objectRecord(value, 'project summary')
  return {
    projectId: requiredString(summary.project_id, 'project_summary.project_id'),
    revision: decodeUint64(summary.revision, 'project_summary.revision'),
    durationUs: decodeInt64(summary.duration_us, 'project_summary.duration_us'),
    assetCount: requiredSafeNumber(summary.asset_count, 'project_summary.asset_count'),
    clipCount: requiredSafeNumber(summary.clip_count, 'project_summary.clip_count'),
    wordCount: requiredSafeNumber(summary.word_count, 'project_summary.word_count'),
  }
}

function decodeProjectRecovery(value: unknown): ProjectRecovery {
  const response = objectRecord(value, 'project recovery')
  const status = requiredString(response.status, 'project_recovery.status')
  const sourceStatus = requiredString(response.source_status, 'project_recovery.source_status')
  if (status !== 'ready' && status !== 'missing_media') throw new TransportProtocolError('project_recovery.status is invalid')
  if (sourceStatus !== 'available' && sourceStatus !== 'missing') throw new TransportProtocolError('project_recovery.source_status is invalid')
  return {
    projectId: requiredString(response.project_id, 'project_recovery.project_id'),
    revision: decodeUint64(response.revision, 'project_recovery.revision'),
    assetId: optionalString(response.asset_id, 'project_recovery.asset_id') ?? '',
    sourcePath: optionalString(response.source_path, 'project_recovery.source_path') ?? '',
    sourceAvailable: requiredBoolean(response.source_available, 'project_recovery.source_available'),
    digest: optionalString(response.digest, 'project_recovery.digest') ?? '',
    status,
    sourceStatus,
  }
}
function decodeTranscriptRange(value: unknown): TranscriptRangeResponse {
  return { words: decodeWords(objectRecord(value, 'transcript range').words, 'words') }
}

function decodeFindWords(value: unknown): FindWordsResponse {
  return { words: decodeWords(objectRecord(value, 'find words').words, 'words') }
}

function decodeScenePlan(value: unknown): ScenePlanResponse {
  return { clips: decodeClips(objectRecord(value, 'scene plan').clips, 'clips') }
}

function decodeTimeline(value: unknown): TimelineResponse {
  const timeline = objectRecord(value, 'timeline')
  return { clips: decodeClips(timeline.clips, 'clips'), overlays: decodeOverlays(timeline.overlays) }
}

function decodeSearchTemplates(value: unknown): SearchTemplatesResponse {
  const response = objectRecord(value, 'search templates')
  if (!Array.isArray(response.templates)) throw new TransportProtocolError('templates must be an array')
  return {
    templates: response.templates.map((template, index) => {
      const item = objectRecord(template, `templates[${index}]`)
      return { id: requiredString(item.id, `templates[${index}].id`), name: requiredString(item.name, `templates[${index}].name`) }
    }),
  }
}

function decodeTemplateSchema(value: unknown): TemplateSchemaResponse {
  const response = objectRecord(value, 'template schema')
  if (!Object.prototype.hasOwnProperty.call(response, 'schema')) throw new TransportProtocolError('template schema must contain schema')
  return { schema: response.schema }
}

function decodeCleanupProposals(value: unknown): CleanupProposalsResponse {
  const response = objectRecord(value, 'cleanup proposals')
  if (!Array.isArray(response.ops)) throw new TransportProtocolError('cleanup proposals ops must be an array')
  return { ops: response.ops }
}

function decodePreviewFrame(value: unknown): InspectPreviewFrameResponse {
  const frame = objectRecord(value, 'preview frame')
  const mimeType = requiredString(frame.mime_type, 'preview_frame.mime_type')
  const encoding = requiredString(frame.encoding, 'preview_frame.encoding')
  if (mimeType !== 'image/png') throw new TransportProtocolError('preview_frame.mime_type must be image/png')
  if (encoding !== 'base64') throw new TransportProtocolError('preview_frame.encoding must be base64')
  const width = frame.width
  const height = frame.height
  if (!Number.isSafeInteger(width) || (width as number) <= 0 || (width as number) > 4096 || !Number.isSafeInteger(height) || (height as number) <= 0 || (height as number) > 4096) {
    throw new TransportProtocolError('preview_frame dimensions must be positive integers no greater than 4096')
  }
  const image = requiredString(frame.image, 'preview_frame.image')
  // PNG files begin with the fixed eight-byte signature; its base64 form starts
  // with this prefix. Reject fabricated/empty success envelopes at the boundary.
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image)) {
    throw new TransportProtocolError('preview_frame.image must be valid base64')
  }
  if (!image.startsWith('iVBORw0KGgo')) throw new TransportProtocolError('preview_frame.image must contain PNG data')
  return {
    image,
    mimeType,
    encoding,
    timeUs: decodeInt64(frame.time_us, 'preview_frame.time_us'),
    sourceRevision: decodeUint64(frame.source_revision, 'preview_frame.source_revision'),
    width: width as number,
    height: height as number,
  }
}

function decodeDispatchTurn(value: unknown): DispatchTurnResponse {
  const response = objectRecord(value, 'dispatch turn')
  return { revision: decodeUint64(response.revision, 'dispatch_turn.revision') }
}
function decodeHistory(value: unknown): HistoryResponse {
  const response = objectRecord(value, 'history')
  const decodeEntries = (input: unknown, label: string): readonly HistoryEntry[] => objectRecord(input, label).items as readonly HistoryEntry[]
  const decode = (input: unknown, label: string): readonly HistoryEntry[] => {
    if (!Array.isArray(input)) throw new TransportProtocolError(`${label} must be an array`)
    return input.map((item, index) => ({ id: requiredString(objectRecord(item, `${label}[${index}]`).id, `${label}[${index}].id`) }))
  }
  return { undo: decode(response.undo, 'history.undo'), redo: decode(response.redo, 'history.redo') }
}
function decodeHistoryAction(value: unknown): HistoryActionResponse {
  return { revision: decodeUint64(objectRecord(value, 'history action').revision, 'history.revision') }
}
function decodeJobSnapshot(value: unknown): JobSnapshot {
  const job = objectRecord(value, 'job')
  const progress = requiredSafeNumber(job.progress, 'job.progress')
  if (progress < 0 || progress > 100) throw new TransportProtocolError('job.progress must be between 0 and 100')
  const artifactValue = job.artifact
  const artifact = artifactValue === undefined || artifactValue === null ? undefined : (() => {
    const item = objectRecord(artifactValue, 'job.artifact')
    const metadataValue = item.metadata
    let metadata: Readonly<Record<string, string>> | undefined
    if (metadataValue !== undefined && metadataValue !== null) {
      const record = objectRecord(metadataValue, 'job.artifact.metadata')
      metadata = Object.fromEntries(Object.entries(record).map(([key, value]) => [key, requiredString(value, `job.artifact.metadata.${key}`)]))
    }
    return {
      ...(item.ref === undefined ? {} : { ref: requiredString(item.ref, 'job.artifact.ref') }),
      ...(item.digest === undefined ? {} : { digest: requiredString(item.digest, 'job.artifact.digest') }),
      sourceRevision: decodeUint64(item.source_revision, 'job.artifact.source_revision'),
      ...(metadata ? { metadata } : {}),
    }
  })()
  const failureValue = job.failure
  const failure = failureValue === undefined || failureValue === null ? undefined : (() => {
    const item = objectRecord(failureValue, 'job.failure')
    return { code: requiredString(item.code, 'job.failure.code'), message: requiredString(item.message, 'job.failure.message'), retryable: requiredBoolean(item.retryable, 'job.failure.retryable') }
  })()
  return {
    projectId: requiredString(job.project_id, 'job.project_id'),
    id: requiredString(job.id, 'job.id'),
    identity: requiredString(job.identity, 'job.identity'),
    kind: requiredString(job.kind, 'job.kind'),
    sourceRevision: decodeUint64(job.source_revision, 'job.source_revision'),
    status: requiredString(job.status, 'job.status'),
    progress,
    retryCount: requiredSafeNumber(job.retry_count, 'job.retry_count'),
    ...(artifact ? { artifact } : {}),
    ...(failure ? { failure } : {}),
  }
}

function decodeExportProject(value: unknown): ExportProjectResponse {
  const response = objectRecord(value, 'export project')
  return { job: decodeJobSnapshot(response.job), outputPath: requiredString(response.output_path, 'export_project.output_path') }
}

function decodePlayback(value: unknown): PlaybackResponse {
  const response = objectRecord(value, 'playback')
  return { job: decodeJobSnapshot(response.job), url: requiredString(response.url, 'playback.url') }
}

function decodeArtifactCurrent(value: unknown): { readonly current: boolean } {
  const response = objectRecord(value, 'artifact current')
  return { current: requiredBoolean(response.current, 'artifact_current.current') }
}

function decodeImportProject(value: unknown): ImportProjectResponse {
  const response = objectRecord(value, 'import project')
  return {
    projectId: requiredString(response.project_id, 'import_project.project_id'),
    revision: decodeUint64(response.revision, 'import_project.revision'),
    assetId: requiredString(response.asset_id, 'import_project.asset_id'),
    durationUs: decodeInt64(response.duration_us, 'import_project.duration_us'),
    wordCount: requiredSafeNumber(response.word_count, 'import_project.word_count'),
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function requestRange(range: TimeRange): { start_us: string; end_us: string } {
  return { start_us: encodeInt64(range.startUs, 'range.start_us'), end_us: encodeInt64(range.endUs, 'range.end_us') }
}

function createBoundTransport(invoker: TransportInvoker, dispatchTurn?: TransportOptions['dispatchTurn']): Transport {
  async function call<T>(capability: Capability, request: unknown, decodeData: (data: unknown) => T): Promise<TransportResponse<T>> {
    const response = await invoker.invoke(capability, request)
    return decodeTransportResponse(response, decodeData)
  }

  return {
    projectRecovery: () => call('project_recovery', {}, decodeProjectRecovery),
    projectSummary: (request = {}) => call('project_summary', request, decodeProjectSummary),
    selectMediaFile: async () => {
      const path = await invoker.invoke('select_media_file', {})
      if (typeof path !== 'string') throw new TransportProtocolError('selected media path must be a string')
      return path.length > 0 ? { ok: true, data: { path } } : { ok: false, error: { code: 'selection_cancelled', message: 'media file selection was cancelled' } }
    },
    selectTranscriptFile: async () => {
      const path = await invoker.invoke('select_transcript_file', {})
      if (typeof path !== 'string') throw new TransportProtocolError('selected transcript path must be a string')
      return path.length > 0 ? { ok: true, data: { path } } : { ok: false, error: { code: 'selection_cancelled', message: 'transcript file selection was cancelled' } }
    },
    selectDocumentFile: async () => {
      const path = await invoker.invoke('select_document_file', {})
      if (typeof path !== 'string') throw new TransportProtocolError('selected document path must be a string')
      return path.length > 0 ? { ok: true, data: { path } } : { ok: false, error: { code: 'selection_cancelled', message: 'document file selection was cancelled' } }
    },
    getTranscriptRange: (request) => call('get_transcript_range', { range: requestRange(request.range) }, decodeTranscriptRange),
    findWords: (request) => call('find_words', request, decodeFindWords),
    getScenePlan: (request = {}) => call('get_scene_plan', request, decodeScenePlan),
    getTimeline: (request = {}) => call('get_timeline', request, decodeTimeline),
    searchTemplates: (request) => call('search_templates', request, decodeSearchTemplates),
    getTemplateSchema: (request) => call('get_template_schema', { template_id: request.templateId }, decodeTemplateSchema),
    getCleanupProposals: (request = {}) => call('get_cleanup_proposals', request, decodeCleanupProposals),
    inspectPreviewFrame: (request) => call('inspect_preview_frame', {
      project_id: request.projectId,
      revision: encodeUint64(request.revision, 'revision'),
      time_us: encodeInt64(request.timeUs, 'time_us'),
    }, decodePreviewFrame),
    dispatchTurn: async (request) => {
      const response = dispatchTurn
        ? await dispatchTurn(request)
        : await invoker.invoke('dispatch_turn', request)
      return decodeTransportResponse(response, decodeDispatchTurn)
    },
    exportProject: (request) => call('export_project', {
      project_id: request.projectId,
      source_revision: encodeUint64(request.sourceRevision, 'source_revision'),
    }, decodeExportProject),
    preparePlayback: (request) => call('prepare_playback', {
      project_id: request.projectId,
      source_revision: encodeUint64(request.sourceRevision, 'source_revision'),
    }, decodePlayback),
    getJob: (request) => call('get_job', { project_id: request.projectId, id: request.id }, decodeJobSnapshot),
    cancelJob: (request) => call('cancel_job', { project_id: request.projectId, id: request.id, ...(request.baseRevision === undefined ? {} : { base_revision: encodeUint64(request.baseRevision, 'base_revision') }) }, decodeJobSnapshot),
    retryJob: (request) => call('retry_job', { project_id: request.projectId, id: request.id, ...(request.baseRevision === undefined ? {} : { base_revision: encodeUint64(request.baseRevision, 'base_revision') }) }, decodeJobSnapshot),
    artifactCurrent: (request) => call('artifact_current', { project_id: request.projectId, id: request.id, source_revision: encodeUint64(request.sourceRevision, 'source_revision') }, decodeArtifactCurrent),
    importProject: (request) => call('import_project', {
      project_id: request.projectId,
      video_path: request.videoPath,
      transcript_json: encodeBase64(request.transcriptJSON),
    }, decodeImportProject),
    importProjectFiles: (request) => call('import_project_files', {
      project_id: request.projectId,
      video_path: request.videoPath,
      transcript_path: request.transcriptPath,
    }, decodeImportProject),
    importProjectDocument: (request) => call('import_project_document', {
      project_id: request.projectId,
      video_path: request.videoPath,
      document_path: request.documentPath,
    }, decodeImportProject),
    importProjectGateway: (request) => call('import_project_gateway', {
      project_id: request.projectId,
      video_path: request.videoPath,
    }, decodeImportProject),
    importProjectVideo: (request) => call('import_project_video', {
      project_id: request.projectId,
      video_path: request.videoPath,
    }, decodeImportProject),
    history: (request) => call('get_history', { project_id: request.projectId }, decodeHistory),
    applyHistory: (request) => call('apply_history', { project_id: request.projectId, direction: request.direction }, decodeHistoryAction),
  }
}

function fixtureWord(word: FixtureWord): TranscriptWord {
  return {
    id: word.id,
    source: { startUs: BigInt(word.start_us), endUs: BigInt(word.end_us) },
    text: word.text,
  }
}

function createFixtureTransport(): Transport {
  const words = fixtureProject.words.map(fixtureWord)
  const clips: readonly Clip[] = fixtureProject.clips.map((clip) => ({
    id: clip.id,
    assetId: clip.asset_id,
    source: { startUs: BigInt(clip.source.start_us), endUs: BigInt(clip.source.end_us) },
  }))
  const overlays: readonly Overlay[] = fixtureProject.overlays.map((overlay) => ({
    id: overlay.id,
    templateId: overlay.template_id,
    lane: overlay.lane,
    startUs: BigInt(overlay.start_us),
    durationUs: BigInt(overlay.duration_us),
    ...(overlay.id === 'o1' ? { anchor: { wordId: 'w_00001', offsetUs: 0n } } : {}),
  }))

  return {
    history: async () => ({ ok: true, data: { undo: [], redo: [] } }),
    applyHistory: async () => ({ ok: false, error: { code: 'fixture_only', message: 'fixture transport cannot apply history' } }),
    projectSummary: async () => ({
      ok: true,
      data: {
        projectId: 'fixture-project',
        revision: 1n,
        durationUs: BigInt(fixtureMeta.duration_us),
        assetCount: Object.keys(fixtureProject.assets).length,
        clipCount: clips.length,
        wordCount: words.length,
      },
    }),
    getTranscriptRange: async ({ range }) => ({
      ok: true,
      data: { words: words.filter((word) => word.source.startUs < range.endUs && word.source.endUs > range.startUs) },
    }),
    findWords: async ({ query }) => ({ ok: true, data: { words: words.filter((word) => word.text.includes(query)) } }),
    getScenePlan: async () => ({ ok: true, data: { clips } }),
    getTimeline: async () => ({ ok: true, data: { clips, overlays } }),
    searchTemplates: async ({ query }) => ({
      ok: true,
      data: { templates: templateCards.filter((template) => template.title.includes(query) || template.category.includes(query)).map((template) => ({ id: template.id, name: template.title })) },
    }),
    getTemplateSchema: async () => ({ ok: true, data: { schema: {} } }),
    getCleanupProposals: async () => ({ ok: true, data: { ops: [] } }),
    inspectPreviewFrame: async ({ timeUs, revision }) => ({
      ok: false,
      error: { code: 'preview_unavailable', message: 'fixture frame rendering is unavailable' },
      warnings: [`requested preview at revision ${revision} and time ${timeUs}us`],
    }),
    dispatchTurn: async ({ turn }) => ({ ok: true, data: { revision: 1n } }),
    selectMediaFile: async () => ({ ok: false, error: { code: 'fixture_only', message: 'fixture transport cannot select local media' } }),
    selectTranscriptFile: async () => ({ ok: false, error: { code: 'fixture_only', message: 'fixture transport cannot select local transcript' } }),
    importProject: async () => ({ ok: false, error: { code: 'fixture_only', message: 'fixture transport cannot import local media' } }),
    importProjectFiles: async () => ({ ok: false, error: { code: 'fixture_only', message: 'fixture transport cannot import local media' } }),
    importProjectVideo: async () => ({ ok: false, error: { code: 'fixture_only', message: 'fixture transport cannot import local media' } }),
  }
}

/** Use an injected wire implementation when present, otherwise remain fixture-only. */
export function createTransport(options: TransportOptions = {}): Transport {
  if (options.invoker) return createBoundTransport(options.invoker, options.dispatchTurn)
  return options.fallback ?? createFixtureTransport()
}

export { createFixtureTransport }
