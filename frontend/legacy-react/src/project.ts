import { fixtureMeta, fixtureProject } from './fixture'
import {
  createEditorState,
  type EditorState,
  type TimelineItem,
  type TranscriptWord as EditorTranscriptWord,
} from './model'
import type {
  Overlay,
  ProjectSummary,
  TimelineResponse,
  TranscriptWord,
  Transport,
} from './transport'

export interface ProjectProjection {
  readonly projectId: string
  readonly revision: bigint
  readonly title: string
  readonly durationUs: bigint
  readonly assetName: string
  readonly sourceRanges: ReadonlyMap<string, TranscriptWord['source']>
  readonly words: readonly EditorTranscriptWord[]
  readonly items: readonly TimelineItem[]
  readonly editorState: EditorState
}

const P0_PROJECT_TITLE_FALLBACK = '本地粗剪项目'
const DEFAULT_ASSET_NAME = 'talking-head.mp4'

type TimelineSegment = {
  readonly clipId: string
  readonly assetId: string
  readonly sourceStartUs: bigint
  readonly sourceEndUs: bigint
  readonly timelineStartUs: bigint
  readonly timelineEndUs: bigint
}

function timelineSegments(clips: TimelineResponse['clips']): readonly TimelineSegment[] {
  const ordered = [...clips].sort((left, right) => {
    if (left.source.startUs !== right.source.startUs) return left.source.startUs < right.source.startUs ? -1 : 1
    return left.id.localeCompare(right.id)
  })
  let cursorUs = 0n
  return ordered.map((clip) => {
    const durationUs = clip.source.endUs - clip.source.startUs
    const segment = {
      clipId: clip.id,
      assetId: clip.assetId,
      sourceStartUs: clip.source.startUs,
      sourceEndUs: clip.source.endUs,
      timelineStartUs: cursorUs,
      timelineEndUs: cursorUs + durationUs,
    }
    cursorUs = segment.timelineEndUs
    return segment
  })
}

function editorWords(words: readonly TranscriptWord[], segments: readonly TimelineSegment[]): { readonly words: readonly EditorTranscriptWord[]; readonly sourceRanges: ReadonlyMap<string, TranscriptWord['source']> } {
  const sourceRanges = new Map<string, TranscriptWord['source']>()
  const projectedWords = words.flatMap((word) => {
    const segment = segments.find((candidate) => word.source.startUs >= candidate.sourceStartUs && word.source.endUs <= candidate.sourceEndUs)
    if (!segment) return []
    sourceRanges.set(word.id, word.source)
    return [{
      id: word.id,
      text: word.text,
      startUs: segment.timelineStartUs + word.source.startUs - segment.sourceStartUs,
      endUs: segment.timelineStartUs + word.source.endUs - segment.sourceStartUs,
    }]
  })
  return { words: projectedWords, sourceRanges }
}

function overlayItem(overlay: Overlay): TimelineItem {
  const lane = overlay.lane === 'overlay' || overlay.lane === 'captions' || overlay.lane === 'sfx' || overlay.lane === 'bgm'
    ? overlay.lane
    : 'overlay'
  return {
    id: overlay.id,
    lane,
    label: overlay.templateId.split('/').at(-1)?.split('@')[0] ?? overlay.templateId,
    startUs: overlay.startUs,
    endUs: overlay.startUs + overlay.durationUs,
    sourceId: overlay.templateId,
    wordAnchorId: overlay.anchor?.wordId,
  }
}

function timelineItems(response: TimelineResponse, durationUs: bigint, segments: readonly TimelineSegment[]): readonly TimelineItem[] {
  const clips = segments.flatMap((segment) => {
    if (segment.timelineStartUs >= durationUs) return []
    const endUs = segment.timelineEndUs > durationUs ? durationUs : segment.timelineEndUs
    return [{ id: segment.clipId, lane: 'main' as const, label: segment.assetId, startUs: segment.timelineStartUs, endUs, sourceId: segment.assetId }]
  })
  return [...clips, ...response.overlays.map(overlayItem)]
}

function successful<T>(response: { readonly ok: boolean; readonly data?: T; readonly error?: { readonly code?: string; readonly message: string } }, label: string): T {
  if (!response.ok || response.data === undefined) {
    const detail = response.error ? [response.error.code, response.error.message].filter(Boolean).join(' · ') : `${label} unavailable`
    throw new Error(detail)
  }
  return response.data
}

function buildProjection(input: {
  readonly summary: ProjectSummary
  readonly words: readonly TranscriptWord[]
  readonly timeline: TimelineResponse
}): ProjectProjection {
  const durationUs = input.summary.durationUs > 0n ? input.summary.durationUs : 1_000_000n
  const segments = timelineSegments(input.timeline.clips)
  const { words, sourceRanges } = editorWords(input.words, segments)
  const items = timelineItems(input.timeline, durationUs, segments)
  return {
    projectId: input.summary.projectId,
    revision: input.summary.revision,
    title: P0_PROJECT_TITLE_FALLBACK,
    durationUs,
    assetName: input.timeline.clips[0]?.assetId ?? '尚未导入视频',
    sourceRanges,
    words,
    items,
    editorState: createEditorState({ durationUs, items, words, proposals: [] }),
  }
}

export function createEmptyProjection(projectId = 'fixture-project'): ProjectProjection {
  const durationUs = 1_000_000n
  return {
    projectId,
    revision: 0n,
    title: P0_PROJECT_TITLE_FALLBACK,
    durationUs,
    assetName: '尚未导入视频',
    sourceRanges: new Map(),
    words: [],
    items: [],
    editorState: createEditorState({ durationUs, items: [], words: [], proposals: [] }),
  }
}

export function createFixtureProjection(): ProjectProjection {
  const words = fixtureProject.words.map((word) => ({
    id: word.id,
    text: word.text,
    startUs: BigInt(word.start_us),
    endUs: BigInt(word.end_us),
  }))
  const items: readonly TimelineItem[] = [
    { id: 'main-1', lane: 'main', label: DEFAULT_ASSET_NAME, startUs: 0n, endUs: BigInt(fixtureMeta.duration_us), sourceId: 'asset-1' },
  ]
  return {
    projectId: 'fixture-project',
    revision: 1n,
    title: P0_PROJECT_TITLE_FALLBACK,
    durationUs: BigInt(fixtureMeta.duration_us),
    assetName: DEFAULT_ASSET_NAME,
    sourceRanges: new Map(words.map((word) => [word.id, { startUs: word.startUs, endUs: word.endUs }])),
    words,
    items,
    editorState: createEditorState({ durationUs: BigInt(fixtureMeta.duration_us), currentTimeUs: 0n, items, words, proposals: [] }),
  }
}

export async function loadProjectProjection(transport: Transport): Promise<ProjectProjection> {
  const summary = successful(await transport.projectSummary(), 'project summary')
  const [transcript, timeline] = await Promise.all([
    transport.getTranscriptRange({ range: { startUs: 0n, endUs: (1n << 63n) - 1n } }),
    transport.getTimeline(),
  ])
  return buildProjection({
    summary,
    words: successful(transcript, 'transcript').words,
    timeline: successful(timeline, 'timeline'),
  })
}
