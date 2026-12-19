import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../dist/main.mjs', import.meta.url));
const limit = 1 << 20;
const request = (id, method = 'worker.hello', params = { version: 1 }) =>
  ({ v: 1, kind: 'request', id, method, params });
const frame = (value) => JSON.stringify(value) + '\n';
const hello = (id) => ({
  v: 1, kind: 'response', id, ok: true,
  result: { version: 1, capabilities: [], runtime_paths: { node: process.execPath } },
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
    [request('start', 'agent.start'), 'E_MODEL_TOOLS', /Pi agent unavailable/],
    [request('abort', 'agent.abort'), 'E_MODEL_TOOLS', /Pi agent unavailable/],
    [request('render', 'render.segment'), 'E_RENDER_FAILED', /Remotion unavailable/],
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
    [frame({ ...request('foreign'), kind: 'response' }), /identifiable/],
    [JSON.stringify(shutdown), /truncated/], ['{"private-marker":', /truncated/],
  ]) assert.deepEqual(run(bad, diagnostic), []);
});
