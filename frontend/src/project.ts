import { fixtureMeta, fixtureProject, templateCards, type TemplateCard } from './fixture'
import {
  createEditorState,
  type CleanupProposal,
  type EditorState,
  type TimelineItem,
  type TranscriptWord as EditorTranscriptWord,
} from './model'
import type {
  Overlay,
  ProjectSummary,
  TemplateDescriptor,
  TimelineResponse,
  TranscriptWord,
  Transport,
} from './transport'

export interface KnowledgeItem {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly transcriptRange: string
  readonly status: 'review' | 'approved'
}

export interface CitationItem {
  readonly id: string
  readonly label: string
  readonly source: string
  readonly status: 'verified' | 'needs-review' | 'not-checked'
}

export interface VisualProposal {
  readonly id: string
  readonly title: string
  readonly reason: string
  readonly transcriptRange: string
  readonly status: 'pending' | 'accepted' | 'rejected'
}


export interface ProjectProjection {
  readonly projectId: string
  readonly revision: bigint
  readonly title: string
  readonly durationUs: bigint
  readonly language: string
  readonly aspectRatio: string
  readonly assetName: string
  readonly sourceRanges: ReadonlyMap<string, TranscriptWord['source']>
  readonly words: readonly EditorTranscriptWord[]
  readonly items: readonly TimelineItem[]
  readonly proposals: readonly CleanupProposal[]
  readonly templates: readonly TemplateCard[]
  readonly knowledge: readonly KnowledgeItem[]
  readonly citations: readonly CitationItem[]
  readonly visualProposals: readonly VisualProposal[]
  readonly editorState: EditorState
}

const DEFAULT_PROJECT_TITLE = '讲清楚复杂问题'
const DEFAULT_ASSET_NAME = 'talking-head.mp4'

const fixtureKnowledge: readonly KnowledgeItem[] = [
  {
    id: 'knowledge-structure',
    title: '复杂内容可以拆成三个步骤',
    summary: '先观察问题，再拆分步骤，最后用画面帮助观众记住重点。',
    transcriptRange: '00:02 — 00:05',
    status: 'review',
  },
  {
    id: 'knowledge-reviewable-ai',
    title: '自动建议必须经过确认',
    summary: '保留原始转写，让编辑者决定哪些建议进入项目。',
    transcriptRange: '00:05 — 00:07',
    status: 'approved',
  },
]

const fixtureCitations: readonly CitationItem[] = [
  { id: 'citation-local-transcript', label: '原始转写', source: 'talking-head.mp4 · 本地素材', status: 'verified' },
  { id: 'citation-course-note', label: '课程笔记', source: '未连接外部来源', status: 'needs-review' },
]

const fixtureVisualProposals: readonly VisualProposal[] = [
  {
    id: 'visual-three-steps',
    title: '用三段卡片呈现步骤结构',
    reason: '检测到连续的步骤表达，可使用章节进度模板增强记忆点。',
    transcriptRange: '00:02 — 00:05',
    status: 'pending',
  },
]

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

function templateCardsFromDescriptors(descriptors: readonly TemplateDescriptor[]): readonly TemplateCard[] {
  return descriptors.map((descriptor, index) => ({
    id: descriptor.id,
    title: descriptor.name,
    category: index % 2 === 0 ? '重点' : '结构',
    description: '来自项目模板目录的可审阅模板。',
    accent: (['violet', 'blue', 'amber', 'green'] as const)[index % 4],
    slots: [],
    offline: false,
  }))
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
  readonly templates: readonly TemplateCard[]
  readonly proposals: readonly CleanupProposal[]
  readonly knowledge?: readonly KnowledgeItem[]
  readonly citations?: readonly CitationItem[]
  readonly visualProposals?: readonly VisualProposal[]
}): ProjectProjection {
  const durationUs = input.summary.durationUs > 0n ? input.summary.durationUs : 1_000_000n
  const segments = timelineSegments(input.timeline.clips)
  const { words, sourceRanges } = editorWords(input.words, segments)
  const items = timelineItems(input.timeline, durationUs, segments)
  return {
    projectId: input.summary.projectId,
    revision: input.summary.revision,
    title: DEFAULT_PROJECT_TITLE,
    durationUs,
    language: fixtureMeta.language,
    aspectRatio: fixtureMeta.aspectRatio,
    assetName: input.timeline.clips[0]?.assetId ?? '尚未导入视频',
    sourceRanges,
    words,
    items,
    proposals: input.proposals,
    templates: input.templates,
    knowledge: input.knowledge ?? [],
    citations: input.citations ?? [],
    visualProposals: input.visualProposals ?? [],
    editorState: createEditorState({ durationUs, items, words, proposals: input.proposals }),
  }
}

export function createEmptyProjection(projectId = 'fixture-project'): ProjectProjection {
  const durationUs = 1_000_000n
  const words: readonly EditorTranscriptWord[] = []
  const items: readonly TimelineItem[] = []
  const proposals: readonly CleanupProposal[] = []
  return {
    projectId,
    revision: 0n,
    title: DEFAULT_PROJECT_TITLE,
    durationUs,
    language: fixtureMeta.language,
    aspectRatio: fixtureMeta.aspectRatio,
    assetName: '尚未导入视频',
    sourceRanges: new Map(),
    words,
    items,
    proposals,
    templates: [],
    knowledge: [],
    citations: [],
    visualProposals: [],
    editorState: createEditorState({ durationUs, items, words, proposals }),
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
    { id: 'bgm-1', lane: 'bgm', label: '轻快课堂 · BGM', startUs: 0n, endUs: BigInt(fixtureMeta.duration_us), sourceId: 'fixture-bgm' },
    { id: 'o1', lane: 'overlay', label: '章节标题', startUs: 100_000n, endUs: 1_600_000n, sourceId: 'builtin/title-card@0.1.0', wordAnchorId: 'w_00001' },
    { id: 'o2', lane: 'captions', label: '关键点卡片', startUs: 3_400_000n, endUs: 5_200_000n, sourceId: 'builtin/key-point@0.1.0' },
    { id: 'sfx-1', lane: 'sfx', label: 'whoosh.wav', startUs: 3_800_000n, endUs: 5_000_000n, sourceId: 'fixture-whoosh' },
  ]
  const proposals: readonly CleanupProposal[] = [
    { id: 'cleanup-pause', startWordId: 'w_00001', endWordId: 'w_00003', reason: '可能的停顿', status: 'pending' },
    { id: 'cleanup-filler', startWordId: 'w_00004', endWordId: 'w_00005', reason: '语气词建议', status: 'pending' },
  ]
  return {
    projectId: 'fixture-project',
    revision: 1n,
    title: DEFAULT_PROJECT_TITLE,
    durationUs: BigInt(fixtureMeta.duration_us),
    language: fixtureMeta.language,
    aspectRatio: fixtureMeta.aspectRatio,
    assetName: DEFAULT_ASSET_NAME,
    sourceRanges: new Map(words.map((word) => [word.id, { startUs: word.startUs, endUs: word.endUs }])),
    words,
    items,
    proposals,
    templates: templateCards,
    knowledge: fixtureKnowledge,
    citations: fixtureCitations,
    visualProposals: fixtureVisualProposals,
    editorState: createEditorState({ durationUs: BigInt(fixtureMeta.duration_us), currentTimeUs: 1_050_000n, items, words, proposals }),
  }
}

export async function loadProjectProjection(transport: Transport): Promise<ProjectProjection> {
  const summary = successful(await transport.projectSummary(), 'project summary')
  const [transcript, timeline, templates, cleanup] = await Promise.all([
    transport.getTranscriptRange({ range: { startUs: 0n, endUs: (1n << 63n) - 1n } }),
    transport.getTimeline(),
    transport.searchTemplates({ query: '' }),
    transport.getCleanupProposals(),
  ])
  const transcriptData = successful(transcript, 'transcript')
  const timelineData = successful(timeline, 'timeline')
  const templateData = successful(templates, 'templates')
  const cleanupData = successful(cleanup, 'cleanup proposals')
  const descriptors = templateData.templates
  const mappedTemplates = descriptors.length > 0 ? templateCardsFromDescriptors(descriptors) : []
  const wordIDs = new Set(transcriptData.words.map((word) => word.id))
  const proposals = cleanupData.ops.flatMap((op, index) => {
    const candidate = op as { readonly kind?: unknown; readonly id?: unknown; readonly start_word_id?: unknown; readonly end_word_id?: unknown; readonly reason?: unknown; readonly source?: unknown; readonly confidence?: unknown }
    if (candidate.kind !== 'cleanup_proposal' || typeof candidate.id !== 'string' || typeof candidate.start_word_id !== 'string' || typeof candidate.end_word_id !== 'string' || !wordIDs.has(candidate.start_word_id) || !wordIDs.has(candidate.end_word_id)) return []
    const source = candidate.source as { readonly start_us?: unknown; readonly end_us?: unknown } | undefined
    let startUs: bigint | undefined
    let endUs: bigint | undefined
    try {
      startUs = typeof source?.start_us === 'string' ? BigInt(source.start_us) : undefined
      endUs = typeof source?.end_us === 'string' ? BigInt(source.end_us) : undefined
    } catch {
      startUs = undefined
      endUs = undefined
    }
    const confidence = typeof candidate.confidence === 'number' && Number.isFinite(candidate.confidence) && candidate.confidence >= 0 && candidate.confidence <= 1 ? candidate.confidence : undefined
    return [{
      id: candidate.id,
      startWordId: candidate.start_word_id,
      endWordId: candidate.end_word_id,
      reason: typeof candidate.reason === 'string' ? candidate.reason : `transport proposal ${index + 1}`,
      ...(startUs !== undefined && endUs !== undefined ? { sourceRange: { startUs, endUs } } : {}),
      ...(confidence !== undefined ? { confidence } : {}),
      status: 'pending' as const,
    }]
  })
  const visualProposals = timelineData.overlays.map((overlay) => ({
    id: overlay.id,
    title: overlay.templateId.includes('chapter') ? '章节卡片' : '关键点卡片',
    reason: overlay.templateId.includes('chapter') ? '根据文稿段落生成章节结构卡片。' : '根据文稿段落生成讲解重点卡片。',
    transcriptRange: `${Math.floor(Number(overlay.startUs) / 60_000_000).toString().padStart(2, '0')}:${Math.floor(Number(overlay.startUs) / 1_000_000 % 60).toString().padStart(2, '0')} — ${Math.floor(Number(overlay.startUs + overlay.durationUs) / 60_000_000).toString().padStart(2, '0')}:${Math.floor(Number(overlay.startUs + overlay.durationUs) / 1_000_000 % 60).toString().padStart(2, '0')}`,
    status: 'pending' as const,
  }))
  return buildProjection({
    summary,
    words: transcriptData.words,
    timeline: timelineData,
    templates: mappedTemplates,
    proposals,
    visualProposals,
  })
}

export { fixtureKnowledge, fixtureCitations, fixtureVisualProposals }
