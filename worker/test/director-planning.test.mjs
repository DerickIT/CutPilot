import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fauxProvider, fauxToolCall, fauxAssistantMessage, getCurrentSystemPrompt } from '@earendil-works/pi-ai';
import { runPiPlanning } from '../src/agent/pi.mjs';

// Replay the actual worked example, not an imitation of model judgment. The
// scripted provider exercises Pi and the production tool validators, not Go or ASR.
const fixture = JSON.parse(await readFile(new URL('../../docs/contracts/examples/plan-review.json', import.meta.url), 'utf8'));
const { attempt_id, run_id, plan: { project_id, output } } = fixture.submit;
const rows = fixture.transcript.segments.map((segment, index) => ({ ...segment, index }));
const tool = (...calls) => fauxAssistantMessage(calls, { stopReason: 'toolUse' });
const read = (name, args) => fauxToolCall(name, { run_id, ...args });
const data = message => JSON.parse(typeof message.content === 'string' ? message.content : message.content[0].text);

function replay({ instruction = '', templates = [{ id: 'chapter-title@1', description: '章节标题' }],
  edit = () => {}, project = {}, transcript = rows } = {}) {
  const faux = fauxProvider({ provider: 'cutpilot', models: [{ id: 'director-test', input: ['text'] }] });
  const submissions = [], requests = [];
  const script = [
    () => tool(read('project_get'), read('transcript_get'), read('templates_list')),
    messages => {
      const page = data(messages.find(m => m.role === 'toolResult' && m.toolName === 'transcript_get'));
      return tool(read('transcript_get', { cursor: page.next_cursor }));
    },
    messages => {
      const prompt = getCurrentSystemPrompt(messages);
      const candidate = JSON.parse(prompt.match(/```json\s*([\s\S]*?)```/u)[1]);
      edit(candidate);
      return tool(fauxToolCall('plan_submit', candidate));
    },
  ];
  faux.setResponses(script.map(step => ({ messages }) => {
    requests.push(messages);
    return step(messages);
  }));
  const rpc = async (method, args) => {
    switch (method) {
      case 'project.get': return { id: project_id, ...output, duration_ms: 30_000, base_revision: 0, ...project };
      case 'templates.list': return { templates };
      case 'transcript.get': return args.cursor === undefined ? { segments: [transcript[0]], next_cursor: 1 }
        : { segments: transcript.slice(args.cursor) };
      case 'plan.submit':
        submissions.push(args);
        return { accepted: true, proposal_id: args.proposal_id, revision: args.base_revision + 1 };
      default: throw new Error('unexpected RPC');
    }
  };
  const run = () => runPiPlanning({ run_id, project_id, attempt_id, instruction, model_id: 'director-test', rpc }, faux.provider);
  return { run, submissions, requests };
}

test('bundled contrast example survives pagination, preserving both percentages and the correction', async () => {
  const trace = replay();
  await trace.run();
  assert.equal(trace.submissions.length, 1);
  const [{ plan, evidence }] = trace.submissions;
  assert.equal(plan.scenes.length, 1);
  const [scene] = plan.scenes;
  const segment = rows[evidence[0].segment_index];
  assert.equal(segment.text, '不是降价百分之三十，而是降到原价的百分之三十。');
  assert.equal(scene.props.title, '降价 30% ≠ 降到原价的 30%');
  assert.equal(scene.start_ms, segment.start_ms);
  assert.equal(scene.start_ms + scene.duration_ms, segment.end_ms);
  assert.equal(plan.captions.enabled, true);
  const pages = trace.requests.at(-1).filter(m => m.role === 'toolResult' && m.toolName === 'transcript_get').map(data);
  assert.deepEqual(pages.flatMap(page => page.segments), rows.map(({ index, ...row }) => ({ ...row, segment_index: index })));
});

test('subtitle-only suggestion works with no template and a revised landscape project', async () => {
  const instruction = '不要动效，只保留原声和字幕。';
  const trace = replay({ instruction, templates: [], project: { width: 1280, height: 720, base_revision: 5 },
    edit(candidate) {
      candidate.base_revision = candidate.plan.base_revision = 5;
      candidate.proposal_id = 'prop_6';
      candidate.plan.output = { width: 1920, height: 1080, fps: 30 };
      candidate.plan.scenes = [];
      candidate.evidence = [];
      candidate.summary = '口播澄清降幅与最终价格的区别，按要求只建议全片字幕，保留原声。';
    } });
  const result = await trace.run();
  assert.equal(result.revision, 6);
  assert.equal(data(trace.requests[0].find(m => m.role === 'user')).instruction, instruction);
  const [{ plan, evidence }] = trace.submissions;
  assert.deepEqual([plan.scenes, evidence], [[], []]);
  assert.deepEqual(plan.captions, { enabled: true, style_id: 'basic-ass' });
  assert.deepEqual(plan.audio, { preserve_original: true, bgm_asset_id: null });
});

test('title-only replay retains the corrected threshold at the end of the video', async () => {
  const transcript = [
    { index: 0, start_ms: 21900, end_ms: 24500, text: '满一百元免运费吗？' },
    { index: 1, start_ms: 26000, end_ms: 30000, text: '不是，只有满 200 元才免运费。' },
  ];
  const trace = replay({ instruction: '不要字幕，突出免运费条件。', transcript, edit(candidate) {
    candidate.plan.captions.enabled = false;
    candidate.summary = '口播澄清免运费的门槛，建议只标出更正后的条件，不加字幕。';
    candidate.evidence[0].reason = '先提出疑问再更正金额，标出最终门槛能避免观众记错。';
    const [scene] = candidate.plan.scenes;
    scene.start_ms = transcript[1].start_ms;
    scene.duration_ms = transcript[1].end_ms - scene.start_ms;
    scene.props.title = '满 200 元才免运费';
  } });
  await trace.run();
  const [{ plan, evidence }] = trace.submissions;
  const source = transcript[evidence[0].segment_index];
  assert.ok(source.text.includes(plan.scenes[0].props.title));
  assert.equal(plan.scenes[0].start_ms + plan.scenes[0].duration_ms, 30000);
  assert.equal(plan.captions.enabled, false);
});

test('Pi rejects invented placement props before the tool handler runs', async () => {
  const trace = replay({ edit(candidate) { candidate.plan.scenes[0].props.position = 'left'; } });
  await assert.rejects(trace.run(), { code: 'E_MODEL_TOOLS' });
  assert.deepEqual(trace.submissions, []);
});

test('the tool boundary rejects ungrounded or empty variants before submission', async () => {
  for (const edit of [
    p => { p.evidence[0].segment_index = 0; }, // page-local index points to the introduction
    p => { p.plan.scenes[0].start_ms = rows[1].end_ms; },
    p => { p.plan.scenes[0].duration_ms = 2000; p.plan.scenes[0].start_ms = 0; },
    p => { p.evidence.push({ ...p.evidence[0] }); },
    p => { p.plan.scenes = []; p.evidence = []; p.plan.captions.enabled = false; },
  ]) {
    const trace = replay({ edit });
    await assert.rejects(trace.run(), { code: 'E_SCHEMA_INVALID' });
    assert.deepEqual(trace.submissions, []);
  }
});
