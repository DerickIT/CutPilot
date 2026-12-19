import { isDeepStrictEqual } from 'node:util';

// JSONL method names never come from model output. Only these fixed aliases cross
// the OpenAI-compatible tool boundary (which does not accept dots).
const aliases = Object.freeze({
  project_get: 'project.get',
  transcript_get: 'transcript.get',
  templates_list: 'templates.list',
  plan_submit: 'plan.submit',
  workflow_status: 'workflow.status',
});
export const toolNames = Object.freeze(Object.keys(aliases));
const methods = ['project.get', 'transcript.get', 'templates.list', 'plan.submit', 'workflow.status'];

export class PlanningError extends Error {
  constructor(code) { super(code); this.code = code; }
}
export function requireValid(value, code = 'E_SCHEMA_INVALID') {
  if (!value) throw new PlanningError(code);
}

function checkNames(names) {
  requireValid(Array.isArray(names) && names.length === methods.length &&
    names.every(name => typeof name === 'string' && Object.hasOwn(aliases, name)) &&
    methods.every(method => names.filter(name => aliases[name] === method).length === 1), 'E_MODEL_TOOLS');
}
export function checkTools(session, declared) {
  checkNames(session.getActiveToolNames?.());
  checkNames(session.getCallableToolNames?.());
  checkNames(session.getAllTools?.()?.map(tool => tool.name));
  if (declared) checkNames(declared.map(tool => tool.name));
}

const object = (properties, required = Object.keys(properties)) => ({
  type: 'object', additionalProperties: false, properties, required,
});
const integer = { type: 'integer', minimum: 0 };
const text = maxLength => ({ type: 'string', minLength: 1, maxLength });
const sceneID = { type: 'string', pattern: '^scene_[a-zA-Z0-9_-]+$' };
const dimension = { type: 'integer', enum: [1080, 1920] };
const run = { run_id: text(128) };
const plan = object({
  schema_version: { type: 'integer', const: 1 }, project_id: text(128), base_revision: integer,
  output: object({ width: dimension, height: dimension, fps: { type: 'integer', const: 30 } }),
  scenes: { type: 'array', maxItems: 8, items: object({
    id: sceneID, template_id: { type: 'string', const: 'chapter-title@1' }, start_ms: integer,
    duration_ms: { type: 'integer', minimum: 300, maximum: 15000 }, props: object({ title: text(40) }),
  }) },
  captions: object({ enabled: { type: 'boolean' }, style_id: { type: 'string', const: 'basic-ass' } }),
  audio: object({ preserve_original: { type: 'boolean', const: true }, bgm_asset_id: { type: 'null' } }),
});
const parameters = {
  project_get: object(run),
  transcript_get: object({ ...run, from_ms: integer, to_ms: integer, cursor: integer }, ['run_id']),
  templates_list: object(run),
  plan_submit: object({
    ...run, proposal_id: text(128), base_revision: integer, plan, summary: text(300),
    evidence: { type: 'array', maxItems: 8, items: object({
      scene_id: sceneID, segment_index: integer, reason: text(120),
    }) },
  }),
  workflow_status: object(run),
};
const descriptions = {
  project_get: '获取项目最小摘要和 base_revision。输出按横屏 1920×1080 或竖屏 1080×1920，30fps。',
  transcript_get: '读取口播数据，单页最多 5000 字。全局段号 segment_index 从零起；续页用返回的 next_cursor。',
  templates_list: '获取已验证的内置模板目录。没有可用模板时只建议基础字幕。',
  plan_submit: '提交唯一待审阅候选。必须先读取工程、转写和模板。不得批准或执行。',
  workflow_status: '读取当前阶段和状态，不执行操作。',
};
const natural = value => Number.isSafeInteger(value) && value >= 0;
const string = value => typeof value === 'string' && value.trim().length > 0;
const plain = value => string(value) && !/[<>\x00-\x1f]|:\/\/|[\\/]/u.test(value);

export function planningTools({ run_id, project_id, attempt_id, rpc, signal, emit }) {
  let project, catalog, receipt, submitted;
  const segments = new Map();
  const request = async (method, params) => {
    signal.throwIfAborted();
    const data = await rpc(method, params, signal);
    signal.throwIfAborted();
    requireValid(data && typeof data === 'object' && Buffer.byteLength(JSON.stringify(data)) <= 1 << 20);
    return data;
  };
  const handlers = {
    async project_get(args) {
      const { id, width, height, duration_ms, base_revision } = await request('project.get', args);
      requireValid(id === project_id && natural(base_revision) &&
        [width, height, duration_ms].every(n => natural(n) && n > 0));
      project = { id, width, height, duration_ms, base_revision };
      return project;
    },
    async transcript_get(args) {
      requireValid(args.to_ms === undefined || args.to_ms > (args.from_ms ?? 0));
      const page = await request('transcript.get', args);
      requireValid(Array.isArray(page.segments));
      let length = 0;
      const rows = page.segments.map(({ index, start_ms, end_ms, text }) => {
        requireValid(natural(index) && natural(start_ms) && natural(end_ms) && end_ms > start_ms && string(text));
        length += [...text].length;
        requireValid(length <= 5000);
        return { segment_index: index, start_ms, end_ms, text };
      });
      requireValid(page.next_cursor == null || natural(page.next_cursor));
      for (const row of rows) segments.set(row.segment_index, row);
      return { segments: rows, next_cursor: page.next_cursor ?? undefined };
    },
    async templates_list(args) {
      const result = await request('templates.list', args);
      const list = Array.isArray(result) ? result : result.templates;
      requireValid(Array.isArray(list));
      catalog = list.filter(t => t.id === 'chapter-title@1' && string(t.description))
        .map(({ id, description }) => ({ id, description }));
      return { templates: catalog };
    },
    async workflow_status(args) {
      const { stage, status } = await request('workflow.status', args);
      requireValid(string(stage) && string(status));
      return { stage, status };
    },
    async plan_submit(args) {
      if (submitted) {
        requireValid(isDeepStrictEqual(args, submitted) && receipt, 'E_CONFLICT');
        return receipt;
      }
      const { plan, summary, evidence, base_revision, proposal_id } = args;
      requireValid(project && catalog && segments.size && plan.project_id === project_id &&
        base_revision === project.base_revision && base_revision === plan.base_revision &&
        plain(summary) && plain(proposal_id) && (plan.captions.enabled || plan.scenes.length));
      requireValid(project.width !== project.height && plan.output.width !== plan.output.height &&
        (project.width > project.height) === (plan.output.width > plan.output.height) &&
        plan.scenes.length === evidence.length &&
        new Set(plan.scenes.map(s => s.id)).size === plan.scenes.length);
      for (const scene of plan.scenes) {
        const ref = evidence.find(item => item.scene_id === scene.id);
        const segment = segments.get(ref?.segment_index);
        const end = scene.start_ms + scene.duration_ms;
        requireValid(segment && plain(ref.reason) && plain(scene.props.title) &&
          catalog.some(t => t.id === scene.template_id) && end <= project.duration_ms &&
          end > segment.start_ms && scene.start_ms < segment.end_ms);
      }
      submitted = structuredClone(args);
      const ack = await request('plan.submit', { ...args, attempt_id });
      requireValid(ack.accepted === true && ack.proposal_id === proposal_id &&
        natural(ack.revision) && ack.revision === base_revision + 1, 'E_CONFLICT');
      receipt = { accepted: true, proposal_id, revision: ack.revision };
      return receipt;
    },
  };
  let failure, calls = 0;
  const customTools = toolNames.map(name => ({
    name, label: aliases[name], description: descriptions[name], parameters: parameters[name],
    async execute(_id, args) {
      const event = { tool: aliases[name], call_id: `call_${++calls}` };
      try {
        requireValid(!failure && !signal.aborted && calls <= 12, 'E_MODEL_TOOLS');
        requireValid(args.run_id === run_id && !Object.hasOwn(args, 'attempt_id'));
        emit('agent.tool.started', event);
        const data = await handlers[name](args);
        emit('agent.tool.finished', { ...event, ok: true });
        return { content: [{ type: 'text', text: JSON.stringify(data) }], details: {}, terminate: name === 'plan_submit' };
      } catch (error) {
        failure = error instanceof PlanningError ? error : new PlanningError('E_MODEL_TOOLS');
        emit('agent.tool.finished', { ...event, ok: false });
        throw failure;
      }
    },
  }));
  return { customTools, get receipt() { return receipt; }, get failure() { return failure; } };
}
