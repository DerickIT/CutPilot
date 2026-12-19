import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createWorker, FrameError } from '../src/rpc/request.ts';

const entry = fileURLToPath(new URL('../dist/main.mjs', import.meta.url));
const tick = () => new Promise(resolve => setImmediate(resolve));
const startParams = { run_id: 'run_test', project_id: 'prj_test', instruction: '', model_profile_id: 'primary',
  profile: { model_id: 'test', base_url: 'https://offline.invalid/v1', apiKey: 'private-marker' } };
async function transport(runPiPlanning = async () => {}, renderSegment = async () => ({}), extra = {}) {
  const frames = [];
  const worker = createWorker({ send: frame => frames.push(frame),
    loadPi: async () => ({ runPiPlanning }), loadRender: async () => ({ renderSegment }), ...extra });
  await worker.ready();
  worker.receive(request('hello'));
  return { worker, frames };
}
const limit = 1 << 20;
const request = (id, method = 'worker.hello', params = { version: 1 }) =>
  ({ v: 1, kind: 'request', id, method, params });
const frame = (value) => JSON.stringify(value) + '\n';
const hello = (id) => ({
  v: 1, kind: 'response', id, ok: true,
  result: { version: 1, capabilities: ['guided_review_v1', 'remotion_chapter_v1'], runtime_paths: { node: process.execPath } },
});
const shutdown = request('stop', 'worker.shutdown', { grace_ms: 1000 });

function run(input, diagnostic) {
  const child = spawnSync(process.execPath, [entry], { input, encoding: 'utf8', timeout: 5000 });
  assert.ifError(child.error);
  assert.equal(child.status, diagnostic ? 1 : 0, child.stderr);
  if (diagnostic) assert.match(child.stderr, diagnostic);
  else assert.equal(child.stderr, '');
  assert.doesNotMatch(child.stderr + child.stdout, /private-marker/);
  if (!child.stdout) return [];
  assert.ok(child.stdout.endsWith('\n'));
  return child.stdout.slice(0, -1).split('\n').map((line) => JSON.parse(line));
}

test('reverse calls correlate while the reader accepts events, aborts and concurrent replies', async () => {
  const { worker, frames } = await transport(async ({ rpc, signal, run_id, attempt_id, onEvent }) => {
    const calls = ['project.get', 'templates.list'].map(name => rpc(name, { run_id }, signal));
    const [project, catalog] = await Promise.all(calls);
    if (project.id !== 'prj_test' || catalog.templates.length !== 0) throw new Error('wrong reply');
    onEvent('agent.usage', { total_tokens: 5 });
    await rpc('plan.submit', { run_id, attempt_id: 'forged' }, signal);
    return { ok: true, attempt_id, proposal_id: 'p1', revision: 1 };
  });
  worker.receive(request('A', 'agent.start', startParams));
  assert.equal(frames[1].result.accepted, true);
  const [r1, r2] = frames.slice(2);
  assert.equal(r1.method, 'project.get');
  assert.equal(r2.method, 'templates.list');
  const reply = (id, result) => worker.receive({ v: 1, kind: 'response', id, ok: true, result });
  reply(r2.id, { templates: [] });
  worker.receive({ v: 1, kind: 'event', event: 'plan.confirmed', run_id: 'run_test', payload: {} });
  worker.receive(request('B', 'agent.start', startParams));
  assert.equal(frames.at(-1).error.code, 'E_CONFLICT');
  reply(r1.id, { id: 'prj_test' });
  await tick();
  assert.equal(frames.at(-1).method, 'plan.submit');
  assert.equal(frames.at(-1).params.attempt_id, 'A');
  reply(frames.at(-1).id, { accepted: true });
  await tick();
  assert.deepEqual(frames.at(-1).payload, { attempt_id: 'A', ok: true });
  assert.doesNotMatch(JSON.stringify(frames), /private-marker/);
  await worker.finish();
});

test('pending calls expire and cancel; late replies cannot resume a stale attempt', async () => {
  const { worker, frames } = await transport(async ({ rpc, signal, run_id }) => rpc('project.get', { run_id }, signal), undefined, { toolTimeoutMs: 15 });
  worker.receive(request('one', 'agent.start', startParams));
  const stale = frames.at(-1).id;
  worker.receive(request('abort', 'agent.abort', { run_id: startParams.run_id }));
  await tick();
  assert.deepEqual(frames.at(-1).payload, { attempt_id: 'one', ok: false, code: 'E_CANCELLED' });
  worker.receive(request('two', 'agent.start', startParams));
  worker.receive({ v: 1, kind: 'response', id: stale, ok: true, result: {} });
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.deepEqual(frames.at(-1).payload, { attempt_id: 'two', ok: false, code: 'E_MODEL_TOOLS' });
  assert.throws(() => worker.receive({ v: 1, kind: 'response', id: stale, ok: true, error: {} }), FrameError);
  assert.throws(() => worker.receive(request('two', 'agent.start', startParams)), FrameError);
  await worker.finish();
});

test('reverse RPC enforces run and method ACL; shutdown aborts a blocked tool without leaking profile data', async () => {
  for (const [method, run_id] of [['project.get', 'other'], ['workflow.confirm', 'run_test']]) {
    const { worker, frames } = await transport(async ({ rpc, signal }) => rpc(method, { run_id }, signal));
    worker.receive(request('A', 'agent.start', startParams));
    await tick();
    assert.equal(frames.at(-1).payload.code, 'E_AUTH');
    assert.equal(frames.some(f => f.kind === 'request'), false);
    await worker.finish();
  }
  let cancelled = false;
  const { worker, frames } = await transport(async ({ rpc, signal, run_id }) => {
    try { await rpc('project.get', { run_id }, signal); } finally { cancelled = signal.aborted; }
  });
  worker.receive(request('A', 'agent.start', startParams));
  await worker.finish(worker.receive(shutdown).shutdown);
  assert.ok(cancelled);
  assert.equal(frames.at(-1).id, shutdown.id);
  assert.doesNotMatch(JSON.stringify(frames), /private-marker/);
});

test('renderer receives separate runtime, emits event and settles response after progress', async () => {
  const scene = { scene_id: 'scene_1', template_id: 'chapter-title@1', props: { title: '标题' },
    width: 1080, height: 1920, fps: 30, duration_frames: 30, output_path: 'overlay.mov' };
  const runtime = { fontPath: 'font.ttf', browserExecutable: 'browser', outputRoot: 'out' };
  const artifact = { scene_id: scene.scene_id, rendered_frames: 30, total_frames: 30, output_path: scene.output_path };
  const { worker, frames } = await transport(undefined, async (actual, options) => {
    assert.deepEqual(actual, scene);
    assert.equal(options.fontPath, runtime.fontPath);
    await tick();
    options.onProgress({ scene_id: scene.scene_id, rendered_frames: 10, total_frames: 30 });
    return artifact;
  });
  worker.receive(request('render', 'render.segment', { ...scene, runtime, run_id: 'run_test' }));
  worker.receive(request('next'));
  assert.equal(frames.at(-1).id, 'next');
  await tick();
  assert.equal(frames.at(-2).event, 'render.progress');
  assert.deepEqual(frames.at(-1).result, artifact);
  await worker.finish();
});

test('shutdown flushes the ACK and exits without waiting for the parent to close stdin', async () => {
  const child = spawn(process.execPath, [entry], { timeout: 5000 });
  const closed = once(child, 'close');
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', (data) => { stdout += data; });
  child.stderr.setEncoding('utf8').on('data', (data) => { stderr += data; });
  child.stdin.write(frame(request('问候')) + frame(shutdown) + frame(request('late')));
  assert.deepEqual(await closed, [0, null], stderr);
  assert.equal(stderr, '');
  assert.deepEqual(stdout.split('\n').map((s) => s && JSON.parse(s)), [
    hello('问候'), { v: 1, kind: 'response', id: 'stop', ok: true, result: { accepted: true } }, '',
  ]);
});

test('exactly 1 MiB of UTF-8 JSON is accepted with LF or CRLF across pipe chunks', () => {
  for (const eol of ['\n', '\r\n']) {
    // Leading JSON whitespace pads the frame without inventing a parameter.
    const json = JSON.stringify(request('中文'));
    const input = ' '.repeat(limit - Buffer.byteLength(json)) + json + eol;
    assert.deepEqual(run(input + frame(request('next'))), [hello('中文'), hello('next')]);
  }
});

test('rejects one byte over the limit even without a newline or on oversized reply', () => {
  const json = JSON.stringify(request('中文'));
  const tooBig = ' '.repeat(limit + 1 - Buffer.byteLength(json)) + json;
  for (const input of [tooBig + '\n', tooBig]) assert.deepEqual(run(input, /request exceeds/), []);
  const longID = 'a'.repeat(limit - Buffer.byteLength(JSON.stringify(request(''))));
  assert.deepEqual(run(frame(request(longID)), /response exceeds/), []);
});

test('rejects invalid envelopes and unavailable or unknown methods without dispatching them', () => {
  const cases = [
    [{ ...request('version'), v: 2 }],
    [request('badHello', 'worker.hello', { version: 2 })],
    [request('extra', 'worker.hello', { version: 1, approved: true })],
    [{ ...request('field'), extra: true }],
    [request('array', 'worker.hello', [])],
    [request('negative', 'worker.shutdown', { grace_ms: -1 })],
    [request('float', 'worker.shutdown', { grace_ms: 0.5 })],
    [request('unknown', 'private-marker')],
    [request('forbidden', 'plan.submit')],
    [request('start', 'agent.start')],
    [request('abort', 'agent.abort')],
    [request('render', 'render.segment')],
  ];
  const replies = run(cases.map(([req]) => frame(req)).join('') + frame(request('next')));
  assert.deepEqual(replies.pop(), hello('next'));
  assert.equal(replies.length, cases.length);
  for (const [index, [req, code = 'E_SCHEMA_INVALID', message = /.+/]] of cases.entries()) {
    const reply = replies[index];
    assert.match(reply.error.message, message);
    assert.deepEqual(reply, {
      v: 1, kind: 'response', id: req.id, ok: false,
      error: { code, message: reply.error.message, retryable: false },
    });
  }
});

test('unidentifiable or malformed frames fail closed; stderr never leaks the input', () => {
  const badUTF8 = Buffer.from(frame(request('private-marker')));
  badUTF8[badUTF8.indexOf('marker')] = 0xff;
  for (const [bad, diagnostic] of [
    [badUTF8, /invalid UTF-8/], ['{"private-marker":\n', /invalid JSON/],
    ['\n', /invalid JSON/], [frame(request('')), /identifiable/],
    ['{"v":1,"v":1,"kind":"request","id":"duplicate","method":"worker.hello","params":{"version":1}}\n', /invalid JSON/],
    [frame(request('escaped', 'worker.hello', { version: 1 })).replace('"version":1', '"version":1,"ver\\u0073ion":1'), /invalid JSON/],
    [frame({ ...request('deep'), params: JSON.parse('['.repeat(65) + '0' + ']'.repeat(65)) }), /invalid JSON/],
    [frame({ ...request('foreign'), kind: 'response' }), /identifiable/],
    [JSON.stringify(shutdown), /truncated/], ['{"private-marker":', /truncated/],
  ]) assert.deepEqual(run(bad, diagnostic), []);
});
