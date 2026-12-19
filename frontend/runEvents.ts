export type RunEvent = {
  seq: number; run_id: string; at: string; type: string; stage?: string
  payload: Record<string, unknown>
}
export function eventPage(value: unknown, runID: string, after: number): RunEvent[] {
  if (!Array.isArray(value) || value.length > 256) throw new Error('invalid event page')
  let cursor = after
  return value.map((row: RunEvent) => {
    if (!row || row.run_id !== runID || !Number.isSafeInteger(row.seq) || row.seq <= cursor ||
        typeof row.at !== 'string' || typeof row.type !== 'string' || row.type.length > 80 ||
        (row.stage !== undefined && typeof row.stage !== 'string') ||
        !row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload)) throw new Error('invalid event')
    cursor = row.seq
    return row
  })
}
export const tools: Record<string, string> = {
  'project.get': '读取工程摘要', 'transcript.get': '读取转写', 'templates.list': '查看内置模板',
  'plan.submit': '提交制作建议', 'workflow.status': '核对任务状态',
}
export function describeEvent(e: RunEvent): string {
  const names: Record<string, string> = {
    'overlay.verified': '已校验并保存动效片段',
    'stage.started': '开始阶段', 'stage.completed': '阶段完成', 'stage.failed': '阶段失败',
    'plan.proposed': '已提交候选方案', 'plan.review_ready': '方案已就绪，等待确认',
    'plan.selection_changed': '已保存选择', 'plan.confirmed': '已确认当前版本',
    'plan.regeneration_requested': '已请求重新建议', 'run.completed': '制作完成',
    'run.failed': '任务失败', 'run.interrupted': '任务中断', 'run.resumed': '继续本地制作', 'run.cancelled': '任务已取消',
  }
  const p = e.payload
  const tool = typeof p.tool === 'string' && Object.hasOwn(tools, p.tool) ? tools[p.tool] : undefined
  if (tool && e.type === 'agent.tool.started') return `工具开始 · ${tool}`
  if (tool && e.type === 'agent.tool.finished') return `工具${p.ok === true ? '完成' : '失败'} · ${tool}`
  if (e.type === 'agent.usage' && [p.input_tokens, p.output_tokens, p.total_tokens].every(n => Number.isSafeInteger(n) && Number(n) >= 0)) {
    return `模型用量 · 输入 ${p.input_tokens} / 输出 ${p.output_tokens} / 总计 ${p.total_tokens} tokens`
  }
  return Object.hasOwn(names, e.type) ? names[e.type] : '任务状态已更新'
}
