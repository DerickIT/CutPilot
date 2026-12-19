import { Call, Events } from '@wailsio/runtime'
import { eventPage, type RunEvent } from './runEvents'
export type { RunEvent } from './runEvents'

export async function listRunEvents(runID: string, after: number): Promise<RunEvent[]> {
  return eventPage(await Call.ByName('cutpilot/internal/app.RunService.ListEvents', runID, after), runID, after)
}
export function onRunChanged(runID: string, update: () => void): () => void {
  return Events.On('cutpilot:run-changed', event => {
    if (event.data?.run_id === runID) update()
  })
}
export async function cancelRun(runID: string): Promise<void> {
  await Call.ByName('cutpilot/internal/app.RunService.Cancel', runID)
}
export async function resumeRun(runID: string): Promise<void> {
  await Call.ByName('cutpilot/internal/app.RunService.Resume', runID)
}

export type Readiness = {
  ready: boolean; reason: string; chapter_title: boolean; asr_consent: boolean; llm_consent: boolean
}
export async function runReadiness(projectID: string): Promise<Readiness> {
  const state: Readiness = await Call.ByName('cutpilot/internal/app.RunService.Readiness', projectID)
  if (typeof state.ready !== 'boolean' || typeof state.chapter_title !== 'boolean' ||
      typeof state.asr_consent !== 'boolean' || typeof state.llm_consent !== 'boolean') throw new Error('invalid readiness')
  return state
}

function validID(id: unknown): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('invalid run id')
  return id
}
export async function latestRun(projectID: string): Promise<string> {
  const id: string = await Call.ByName('cutpilot/internal/app.RunService.Latest', projectID)
  return id === '' ? '' : validID(id)
}
export async function startRun(projectID: string, instruction: string, requestID: string): Promise<string> {
  return validID(await Call.ByName('cutpilot/internal/app.RunService.Start', projectID, instruction, requestID))
}

export const stages = {
  probe: '视频分析', transcribe: '语音转写 · ASR', plan: '制作方案',
  render: 'Remotion 动效渲染', compose: 'FFmpeg 合成', verify: '验证与导出',
} as const
export const statuses = {
  created: '等待开始', running: '进行中', awaiting_confirmation: '待确认',
  failed: '制作失败', interrupted: '任务中断', cancelled: '已取消', completed: '已完成',
} as const

type Scene = {
  id: string; template_id: string; start_ms: number; duration_ms: number; props: { title: string }
}
type Plan = {
  project_id: string; scenes: Scene[]; output: { width: number; height: number; fps: number }
  captions: { enabled: boolean; style_id: string }; audio: { preserve_original: boolean }
}
type Evidence = {
  scene_id: string; segment_index: number; reason: string; start_ms: number; end_ms: number; text: string
}
export type Review = {
  revision: number; proposal_id: string; summary: string; candidate: Plan; evidence: Evidence[]
  scene_ids: string[]; captions_enabled: boolean; effective_plan: Plan; approved_revision: number | null
}
export type RunSnapshot = {
  project_id: string; run_id: string; status: keyof typeof statuses; stage: keyof typeof stages
  last_seq: number; review: Review | null; error_code?: string; output_path?: string
  composed_ms?: number
  progress?: { scene_id: string; rendered_frames: number; total_frames: number }
}
export type ReviewAction =
  | { action: 'select'; scene_ids: string[]; captions_enabled: boolean }
  | { action: 'regenerate'; instruction: string }
  | { action: 'confirm' }
export type ReviewCommand = ReviewAction & { run_id: string; revision: number; request_id: string }
type Receipt = Pick<RunSnapshot, 'run_id' | 'status'> & { revision: number }

export async function getSnapshot(projectID: string, runID: string): Promise<RunSnapshot> {
  const snapshot: RunSnapshot = await Call.ByName('cutpilot/internal/app.RunService.GetSnapshot', runID)
  if (!projectID || !runID || snapshot.project_id !== projectID || snapshot.run_id !== runID ||
      !Object.hasOwn(statuses, snapshot.status) || !Object.hasOwn(stages, snapshot.stage) ||
      !Number.isSafeInteger(snapshot.last_seq) || snapshot.last_seq < 0) throw new Error('invalid run')

  // Only present approval controls for a coherent projection of this project's selection.
  // Go owns evidence resolution, resource checks and final approval.
  const review = snapshot.review
  if (snapshot.status === 'awaiting_confirmation' &&
      (!review || snapshot.stage !== 'plan' || review.approved_revision !== null)) throw new Error('invalid review state')
  if (review) {
    const { candidate, effective_plan: plan, scene_ids: ids } = review
    if (candidate.project_id !== projectID || plan.project_id !== projectID ||
        !Number.isSafeInteger(review.revision) || review.revision < 1 ||
        (review.approved_revision !== null && review.approved_revision !== review.revision) ||
        !review.summary.trim() || !plan.audio.preserve_original || !plan.output ||
        plan.captions.enabled !== review.captions_enabled || !Array.isArray(ids) ||
        plan.scenes.length !== ids.length || plan.scenes.some((scene, i) => scene.id !== ids[i]) ||
        candidate.scenes.length !== review.evidence.length || candidate.scenes.some((scene, i) =>
          !scene.props.title || scene.id !== review.evidence[i].scene_id || !review.evidence[i].text || !review.evidence[i].reason
        )) throw new Error('incomplete review')
  }
  return snapshot
}

export async function reviewPlan(command: ReviewCommand): Promise<Receipt> {
  const receipt: Receipt = await Call.ByName('cutpilot/internal/app.RunService.ReviewPlan', command)
  if (receipt.run_id !== command.run_id || !Number.isSafeInteger(receipt.revision) ||
      receipt.revision !== command.revision + (command.action === 'confirm' ? 0 : 1) ||
      receipt.status !== (command.action === 'select' ? 'awaiting_confirmation' : 'running')) {
    throw new Error('invalid receipt')
  }
  return receipt
}
