import { describe, expect, it } from 'vitest'
import { createFixtureProjection, loadProjectProjection } from './project'
import type { Transport } from './transport'

function response<T>(data: T) {
  return { ok: true as const, data }
}

const transport: Transport = {
  projectSummary: async () => response({ projectId: 'p1', revision: 7n, durationUs: 10_000_000n, assetCount: 1, clipCount: 1, wordCount: 2 }),
  getTranscriptRange: async () => response({ words: [
    { id: 'w1', source: { startUs: 0n, endUs: 500_000n }, text: '先' },
    { id: 'w2', source: { startUs: 500_000n, endUs: 1_000_000n }, text: '观察' },
  ] }),
  findWords: async () => response({ words: [] }),
  getScenePlan: async () => response({ clips: [] }),
  getTimeline: async () => response({ clips: [{ id: 'clip-1', assetId: 'lesson.mp4', source: { startUs: 0n, endUs: 10_000_000n } }], overlays: [] }),
  searchTemplates: async () => response({ templates: [{ id: 'custom/template@1', name: '自定义模板' }] }),
  getTemplateSchema: async () => response({ schema: {} }),
  getCleanupProposals: async () => response({ ops: [{ kind: 'cleanup_proposal', id: 'cleanup-1', start_word_id: 'w1', end_word_id: 'w2', reason: '检测到长停顿', confidence: 0.92, source: { start_us: '500000', end_us: '1200000' } }] }),
  inspectPreviewFrame: async () => response({ image: '', mimeType: 'image/png', encoding: 'base64', timeUs: 0n, sourceRevision: 0n, width: 1, height: 1 }),
  dispatchTurn: async () => response({ revision: 8n }),
  importProject: async () => response({ projectId: 'p1', revision: 8n, assetId: 'asset-1', durationUs: 10_000_000n, wordCount: 2 }),
}

describe('project projection', () => {
  it('creates a fixture projection with UI review data', () => {
    const projection = createFixtureProjection()
    expect(projection.editorState.words).toHaveLength(projection.words.length)
    expect(projection.knowledge).toHaveLength(2)
    expect(projection.citations[1].status).toBe('needs-review')
    expect(projection.visualProposals[0].transcriptRange).toBe('00:02 — 00:05')
  })

  it('loads and maps transport data without exposing wire field names to the UI', async () => {
    const projection = await loadProjectProjection(transport)
    expect(projection.projectId).toBe('p1')
    expect(projection.revision).toBe(7n)
    expect(projection.templates[0]).toMatchObject({ id: 'custom/template@1', title: '自定义模板' })
    expect(projection.proposals[0]).toMatchObject({ id: 'cleanup-1', startWordId: 'w1', endWordId: 'w2' })
    expect(projection.editorState.items[0]).toMatchObject({ lane: 'main', label: 'lesson.mp4', startUs: 0n, endUs: 10_000_000n })
  })
  it('loads all source words and maps retained words into the ripple timeline', async () => {
    let requestedSourceEnd = 0n
    const cutTransport: Transport = {
      ...transport,
      projectSummary: async () => response({ projectId: 'p1', revision: 8n, durationUs: 7_000_000n, assetCount: 1, clipCount: 2, wordCount: 2 }),
      getTranscriptRange: async ({ range }) => {
        requestedSourceEnd = range.endUs
        return response({ words: [
          { id: 'before', source: { startUs: 0n, endUs: 1_000_000n }, text: '前段' },
          { id: 'after', source: { startUs: 8_000_000n, endUs: 9_000_000n }, text: '后段' },
        ] })
      },
      getTimeline: async () => response({
        clips: [
          { id: 'clip-left', assetId: 'lesson.mp4', source: { startUs: 0n, endUs: 4_000_000n } },
          { id: 'clip-right', assetId: 'lesson.mp4', source: { startUs: 7_000_000n, endUs: 10_000_000n } },
        ],
        overlays: [],
      }),
    }
    const projection = await loadProjectProjection(cutTransport)
    expect(requestedSourceEnd).toBe((1n << 63n) - 1n)
    expect(projection.durationUs).toBe(7_000_000n)
    expect(projection.words).toEqual([
      { id: 'before', text: '前段', startUs: 0n, endUs: 1_000_000n },
      { id: 'after', text: '后段', startUs: 5_000_000n, endUs: 6_000_000n },
    ])
    expect(projection.sourceRanges.get('after')).toEqual({ startUs: 8_000_000n, endUs: 9_000_000n })
  })
})
