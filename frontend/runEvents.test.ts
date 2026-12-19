import test from 'node:test'
import assert from 'node:assert/strict'
import { eventPage, describeEvent } from './runEvents.ts'
import example from '../docs/contracts/examples/run-events.json' with { type: 'json' }

test('the documented event page replays the tool pair and reported usage', () => {
  const { request, response } = example
  const page = eventPage(response, request.run_id, request.after_seq)
  assert.deepEqual(page.map(e => e.seq), [40, 42, 43])
  assert.deepEqual(page.map(describeEvent), [
    '工具开始 · 读取转写', '工具完成 · 读取转写', '模型用量 · 输入 17 / 输出 6 / 总计 23 tokens',
  ])
})

const row = (seq: number) => ({seq, run_id: 'run_test', at: 'now', type: 'stage.started', payload: {}})
test('event replay accepts project-global sequence gaps and resumes exclusively', () => {
  assert.deepEqual(eventPage([row(2), row(6)], 'run_test', 0).map(e => e.seq), [2, 6])
  assert.deepEqual(eventPage([row(12)], 'run_test', 6).map(e => e.seq), [12])
  assert.deepEqual(eventPage([], 'run_test', 12), [])
})
test('event replay rejects stale, duplicated, unordered and cross-run pages atomically', () => {
  for (const data of [[row(6)], [row(7), row(7)], [row(8), row(7)], [{...row(7), run_id:'other'}],
    [{...row(7), seq: 1.5}], [{...row(7), payload:null}], Array.from({length:257}, (_, i)=>row(i+7))]) {
    assert.throws(() => eventPage(data, 'run_test', 6))
  }
})
test('only allowlisted public event fields are rendered, never arbitrary model strings', () => {
  const malicious = {...row(7), type:'agent.tool.started', payload:{tool:'secret/path', text:'private'}}
  assert.equal(describeEvent(malicious), '任务状态已更新')
  for (const key of ['toString', 'constructor', '__proto__']) {
    assert.equal(describeEvent({...malicious, type:key}), '任务状态已更新')
    assert.equal(describeEvent({...malicious, payload:{tool:key}}), '任务状态已更新')
  }
  assert.equal(describeEvent({...row(8), type:'agent.tool.finished', payload:{tool:'plan.submit',ok:true}}), '工具完成 · 提交制作建议')
  assert.equal(describeEvent({...row(9),type:'agent.usage',payload:{input_tokens:4,output_tokens:5,total_tokens:9}}), '模型用量 · 输入 4 / 输出 5 / 总计 9 tokens')
  assert.equal(describeEvent({...row(10),type:'agent.usage',payload:{input_tokens:-1,output_tokens:5,total_tokens:4}}), '任务状态已更新')
})
