import envelope from '../../../docs/contracts/rpc-envelope.schema.json' with { type: 'json' };

// Bun embeds this contract; installed workers never read docs at runtime.
const schema = envelope.oneOf.find(branch => branch.properties.kind.const === 'request')!;
const version = schema.properties.v.const;
type ObjectValue = Record<string, any>;
type Send = (frame: ObjectValue) => void;
type Load = () => Promise<ObjectValue>;
const codes = new Set(['E_SCHEMA_INVALID', 'E_MODEL_CONFIG', 'E_AUTH', 'E_MODEL_TOOLS',
  'E_PATH_FORBIDDEN', 'E_RENDER_FAILED', 'E_CANCELLED', 'E_CONFLICT', 'E_INTERNAL', 'E_WORKER_EXITED']);
const tools = new Set(['project.get', 'transcript.get', 'templates.list', 'plan.submit', 'workflow.status']);
const object = (v: unknown): v is ObjectValue => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const exact = (v: unknown, required: string[], optional: string[] = []): v is ObjectValue => object(v) &&
  required.every(k => Object.hasOwn(v, k)) && Object.keys(v).every(k => [...required, ...optional].includes(k));
const error = (code: string) => Object.assign(new Error(code), { code });
const codeOf = (e: any, fallback: string) => codes.has(e?.code) ? e.code : fallback;

export class FrameError extends Error {}

export function createWorker({ send, loadPi, loadRender, toolTimeoutMs = 30_000 }: {
  send: Send; loadPi: Load; loadRender: Load; toolTimeoutMs?: number;
}) {
  const pending = new Map<string, { resolve: (value: any) => void; reject: (e: Error) => void; clear: () => void }>();
  const retired = new Set<string>();
  const received = new Set<string>();
  const jobs = new Map<string, { controller: AbortController; attempt: string }>();
  let pi: ObjectValue | undefined, render: ObjectValue | undefined;
  let next = 0, closed = false, negotiated = false;
  const taskSet = new Set<Promise<void>>();
  const reply = (id: string, result: ObjectValue) => send({ v: version, kind: 'response', id, ok: true, result });
  const reject = (id: string, code = 'E_SCHEMA_INVALID') => send({
    v: version, kind: 'response', id, ok: false, error: { code, message: code, retryable: false },
  });
  const event = (run_id: string, name: string, payload: ObjectValue) => {
    if (!closed) send({ v: version, kind: 'event', event: name, run_id, payload });
  };
  function track(task: Promise<void>) {
    taskSet.add(task);
    // Handlers catch operational failures themselves. A pipe failure closes the
    // channel in main; never log raw SDK errors or rejected RPC payloads.
    void task.then(() => taskSet.delete(task), () => taskSet.delete(task));
  }
  async function ready() {
    const loaded = await Promise.allSettled([loadPi(), loadRender()]);
    if (loaded[0].status === 'fulfilled' && typeof loaded[0].value.runPiPlanning === 'function') pi = loaded[0].value;
    if (loaded[1].status === 'fulfilled' && typeof loaded[1].value.renderSegment === 'function') render = loaded[1].value;
  }
  function cancelAll() {
    closed = true;
    for (const job of jobs.values()) job.controller.abort();
    for (const [id, entry] of pending) {
      entry.clear();
      entry.reject(error('E_CANCELLED'));
      retired.add(id);
    }
    pending.clear();
  }
  async function finish(grace = 1000) {
    cancelAll();
    if (!taskSet.size) return;
    let timer: ReturnType<typeof setTimeout>;
    await Promise.race([Promise.allSettled([...taskSet]), new Promise<void>(resolve => {
      timer = setTimeout(resolve, Math.min(grace, 5000));
    })]);
    clearTimeout(timer!);
  }
  function rpc(runID: string, job: { controller: AbortController; attempt: string }, method: string, params: ObjectValue, signal: AbortSignal) {
    if (closed || jobs.get(runID) !== job || job.controller.signal.aborted || signal.aborted) return Promise.reject(error('E_CANCELLED'));
    if (!tools.has(method) || !object(params) || params.run_id !== runID ||
      (method !== 'plan.submit' && Object.hasOwn(params, 'attempt_id'))) return Promise.reject(error('E_AUTH'));
    if (next >= 4096) return Promise.reject(error('E_MODEL_TOOLS'));
    const id = `node-${++next}`;
    return new Promise((resolve, reject) => {
      const clear = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); job.controller.signal.removeEventListener('abort', abort); };
      const fail = (code: string) => {
        if (!pending.delete(id)) return;
        clear(); retired.add(id); reject(error(code));
      };
      const abort = () => fail('E_CANCELLED');
      const timer = setTimeout(() => fail('E_MODEL_TOOLS'), toolTimeoutMs);
      pending.set(id, { resolve, reject, clear });
      signal.addEventListener('abort', abort, { once: true });
      job.controller.signal.addEventListener('abort', abort, { once: true });
      try {
        send({ v: version, kind: 'request', id, method,
          params: method === 'plan.submit' ? { ...params, attempt_id: job.attempt } : params });
      } catch {
        fail('E_WORKER_EXITED');
      }
    });
  }
  function receive(value: unknown): { shutdown?: number } {
    if (closed) return {};
    if (!object(value)) throw new FrameError('not an identifiable request');
    if (value.kind === 'response') {
      if (!exact(value, ['v', 'kind', 'id', 'ok'], ['result', 'error']) || value.v !== version || !text(value.id) ||
        typeof value.ok !== 'boolean' || (value.ok ? !Object.hasOwn(value, 'result') || Object.hasOwn(value, 'error') :
          Object.hasOwn(value, 'result') || !exact(value.error, ['code', 'message', 'retryable']) ||
          !text(value.error.code) || typeof value.error.message !== 'string' || typeof value.error.retryable !== 'boolean')) {
        throw new FrameError('not an identifiable response');
      }
      const entry = pending.get(value.id);
      if (!entry) {
        if (!retired.has(value.id)) throw new FrameError('not an identifiable response');
        return {}; // Cancelled/duplicate replies never satisfy another request.
      }
      pending.delete(value.id); retired.add(value.id); entry.clear();
      if (value.ok) entry.resolve(value.result);
      else entry.reject(error(codeOf(value.error, 'E_MODEL_TOOLS')));
      return {};
    }
    if (value.kind === 'event') {
      if (!exact(value, ['v', 'kind', 'event', 'run_id', 'payload']) || value.v !== version ||
        !text(value.event) || !text(value.run_id) || !object(value.payload)) throw new FrameError('invalid event');
      // Host events are notifications, never commands or authorization.
      return {};
    }
    if (value.kind !== 'request' || !text(value.id)) throw new FrameError('not an identifiable request');
    const { id, method, params } = value;
    if (value.v !== version || !schema.required.every(k => Object.hasOwn(value, k)) ||
      Object.keys(value).some(k => !Object.hasOwn(schema.properties, k)) || !text(method) || !object(params)) {
      reject(id); return {};
    }
    if (received.has(id) || received.size >= 4096) throw new FrameError('duplicate or exhausted request id');
    received.add(id);
    switch (method) {
      case 'worker.hello':
        if (!exact(params, ['version']) || params.version !== version) { reject(id); return {}; }
        negotiated = true;
        reply(id, { version, capabilities: [...(pi ? ['guided_review_v1'] : []), ...(render ? ['remotion_chapter_v1'] : [])],
          runtime_paths: { node: process.execPath } });
        return {};
      case 'worker.shutdown':
        if (!exact(params, ['grace_ms']) || !Number.isSafeInteger(params.grace_ms) || params.grace_ms < 0) { reject(id); return {}; }
        reply(id, { accepted: true });
        return { shutdown: params.grace_ms };
      case 'agent.abort':
        if (!exact(params, ['run_id']) || !text(params.run_id)) { reject(id); return {}; }
        jobs.get(params.run_id)?.controller.abort();
        reply(id, { acknowledged: true });
        return {};
      case 'agent.start': {
        if (!exact(params, ['run_id', 'project_id', 'instruction', 'model_profile_id', 'profile']) ||
          ![params.run_id, params.project_id, params.model_profile_id].every(text) || typeof params.instruction !== 'string' ||
          !exact(params.profile, ['model_id', 'base_url', 'apiKey'], ['max_output_tokens']) ||
          ![params.profile.model_id, params.profile.base_url, params.profile.apiKey].every(text) ||
          (params.profile.max_output_tokens !== undefined && (!Number.isSafeInteger(params.profile.max_output_tokens) ||
          params.profile.max_output_tokens <= 0 || params.profile.max_output_tokens > 16384))) { reject(id); return {}; }
        if (!negotiated || !pi) { reject(id, 'E_MODEL_TOOLS'); return {}; }
        if (jobs.size) { reject(id, 'E_CONFLICT'); return {}; }
        const runID = params.run_id;
        const job = { controller: new AbortController(), attempt: id };
        jobs.set(runID, job);
        reply(id, { accepted: true });
        track((async () => {
          try {
            const result = await pi!.runPiPlanning({ run_id: runID, project_id: params.project_id, attempt_id: id,
              instruction: params.instruction, ...params.profile, signal: job.controller.signal,
              rpc: (method: string, args: ObjectValue, signal: AbortSignal) => rpc(runID, job, method, args, signal),
              onEvent: (name: string, payload: ObjectValue) => {
                if (!job.controller.signal.aborted && ['agent.tool.started', 'agent.tool.finished', 'agent.usage'].includes(name)) event(runID, name, payload);
              } });
            if (job.controller.signal.aborted) throw error('E_CANCELLED');
            if (!object(result) || result.ok !== true || result.attempt_id !== id || !text(result.proposal_id) ||
              !Number.isSafeInteger(result.revision) || result.revision < 1) throw error('E_MODEL_TOOLS');
            event(runID, 'agent.settled', { attempt_id: id, ok: true });
          } catch (e) {
            event(runID, 'agent.settled', { attempt_id: id, ok: false,
              code: job.controller.signal.aborted ? 'E_CANCELLED' : codeOf(e, 'E_MODEL_TOOLS') });
          } finally { if (jobs.get(runID) === job) jobs.delete(runID); }
        })());
        return {};
      }
      case 'render.segment': {
        if (!exact(params, ['run_id', 'scene_id', 'template_id', 'props', 'width', 'height', 'fps', 'duration_frames', 'output_path', 'runtime']) ||
          !text(params.run_id) || !exact(params.runtime, ['browserExecutable', 'fontPath', 'outputRoot']) ||
          !Object.values(params.runtime).every(text)) { reject(id); return {}; }
        if (!negotiated || !render) { reject(id, 'E_RENDER_FAILED'); return {}; }
        // One media job per worker. No parallel browser trees or shared outputs.
        if (jobs.size) { reject(id, 'E_CONFLICT'); return {}; }
        const { run_id: runID, runtime, ...scene } = params;
        const job = { controller: new AbortController(), attempt: id };
        jobs.set(runID, job);
        track((async () => {
          try {
            const artifact = await render!.renderSegment(scene, { ...runtime, signal: job.controller.signal,
              onProgress: (progress: ObjectValue) => { if (!job.controller.signal.aborted) event(runID, 'render.progress', progress); } });
            if (job.controller.signal.aborted) throw error('E_CANCELLED');
            if (!closed) reply(id, artifact);
          } catch (e) {
            if (!closed) reject(id, job.controller.signal.aborted ? 'E_CANCELLED' : codeOf(e, 'E_RENDER_FAILED'));
          } finally { if (jobs.get(runID) === job) jobs.delete(runID); }
        })());
        return {};
      }
      default: reject(id); return {};
    }
  }
  return { ready, receive, finish, cancelAll };
}
