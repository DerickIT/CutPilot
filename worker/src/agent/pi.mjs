import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Agent } from '@earendil-works/pi-agent-core';
import { createProvider, getCurrentTools, InMemoryCredentialStore } from '@earendil-works/pi-ai';
import { AgentSession, convertToLlm, createExtensionRuntime, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { checkTools, planningTools, PlanningError, requireValid, toolNames } from './tools.mjs';

const providerID = 'cutpilot';
const director = new URL('./prompts/cutpilot-video-director.zh-CN.v1.md', import.meta.url);

async function resources() {
  const prompt = await readFile(director, 'utf8');
  requireValid(prompt.startsWith('# cutpilot-video-director · zh-CN · v1'), 'E_MODEL_CONFIG');
  const extensions = { extensions: [], errors: [], runtime: createExtensionRuntime() };
  return {
    getExtensions: () => extensions,
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => prompt + '\n实际工具使用固定别名：project_get、transcript_get、templates_list、workflow_status、plan_submit。首轮合并读取工程、转写与模板；检查依据后单独调用 plan_submit。最多四轮、十二个工具调用。',
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
    extendResources() { throw new PlanningError('E_MODEL_CONFIG'); },
    async reload() {},
  };
}

async function openAIChat({ model_id, base_url, apiKey, max_output_tokens }) {
  requireValid(typeof apiKey === 'string' && apiKey.trim() && !/[\r\n]/.test(apiKey), 'E_AUTH');
  requireValid(typeof base_url === 'string' && URL.canParse(base_url), 'E_MODEL_CONFIG');
  const url = new URL(base_url);
  requireValid(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash, 'E_MODEL_CONFIG');
  const baseUrl = url.href.replace(/\/+$/, '');
  const model = {
    id: model_id, name: model_id, provider: providerID, api: 'openai-completions', baseUrl,
    input: ['text'], reasoning: false, contextWindow: 0, maxTokens: max_output_tokens,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: { supportsDeveloperRole: false, maxTokensField: 'max_tokens', supportsStore: false },
  };
  const api = await import('@earendil-works/pi-ai/api/openai-completions');
  return createProvider({
    id: providerID, models: [model], api,
    auth: { apiKey: {
      name: 'CutPilot',
      // No environment lookup, OAuth, key command expansion or auth.json.
      resolve: async () => ({ auth: { apiKey } }),
    } },
  });
}

async function scopedRuntime(provider) {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(), modelsPath: null,
    refreshOnCreate: false, allowModelNetwork: false,
  });
  // Pi 1.10 invokes this.refresh() unscoped during registerNativeProvider.
  // Even its offline availability probe would visit ambient cloud credentials.
  const refresh = runtime.refresh.bind(runtime);
  runtime.refresh = () => refresh({ allowNetwork: false, providers: [providerID] });
  runtime.registerNativeProvider(provider);
  return runtime;
}

// Keep only the explicitly authorized endpoint and headers. In particular, the
// underlying HTTP client may have picked up organization/project IDs from env.
function endpointFetch(model, authorize) {
  return async (url, init) => {
    requireValid(String(url) === `${model.baseUrl}/chat/completions` && init?.method === 'POST', 'E_MODEL_CONFIG');
    const headers = new Headers(init.headers);
    const authorization = headers.get('authorization');
    requireValid(authorization?.startsWith('Bearer '), 'E_AUTH');
    // Host-side permission check on every outbound request, including retries.
    // No prompt, capability declaration or previous turn can grant consent.
    await authorize();
    init.signal?.throwIfAborted();
    return fetch(url, { ...init, redirect: 'error', headers: {
      authorization, 'content-type': 'application/json', accept: 'text/event-stream',
    } });
  };
}

/** Called only after the Go host has authorized this operation. RPC and AbortSignal
 * belong to the current attempt. An optional native provider is for in-process,
 * offline SDK tests only; the transport must not spread request data into options. */
export async function runPiPlanning(options, testProvider) {
  const { run_id, project_id, attempt_id, instruction = '', model_id, max_output_tokens = 4096,
    rpc, signal: caller, onEvent = () => {} } = options;
  const timeout = AbortSignal.timeout(120_000);
  const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
  let session, unsubscribe, failure, ended, settled, turns = 0, calls = 0;
  const abort = () => { void session?.abort().catch(() => {}); };
  try {
    signal.throwIfAborted();
    requireValid([run_id, project_id, attempt_id, model_id].every(v => typeof v === 'string' && v.trim() && v.length <= 128) &&
      typeof instruction === 'string' && typeof rpc === 'function' && typeof onEvent === 'function');
    requireValid(Number.isSafeInteger(max_output_tokens) && max_output_tokens > 0 && max_output_tokens <= 16384, 'E_MODEL_CONFIG');
    const provider = testProvider ?? await openAIChat({ ...options, max_output_tokens });
    requireValid(provider.id === providerID, 'E_MODEL_CONFIG');
    const runtime = await scopedRuntime(provider);
    const model = runtime.getModel(providerID, model_id);
    requireValid(model?.id === model_id && model.provider === providerID, 'E_MODEL_CONFIG');
    const fetchWithConsent = endpointFetch(model, async () => {
      try {
        signal.throwIfAborted();
        const status = await rpc('workflow.status', { run_id }, signal);
        signal.throwIfAborted();
        requireValid(status?.cloud_authorized === true, 'E_AUTH');
      } catch {
        // The SDK converts provider exceptions to message events. Retain only
        // the safe public classification and never the provider's raw error.
        failure = new PlanningError('E_AUTH');
        throw failure;
      }
    });
    const loader = await resources();
    const tools = planningTools({ run_id, project_id, attempt_id, rpc, signal, emit: onEvent });
    // A private, nonexistent path: no project/home directory or writable session.
    const cwd = join(tmpdir(), `cutpilot-pi-${randomUUID()}`);
    const agent = new Agent({
      initialState: { model, thinkingLevel: 'off' }, toolExecution: 'sequential',
      convertToLlm, identity: { attribution: null },
      streamFn(requestModel, context, streamOptions) {
        signal.throwIfAborted();
        requireValid(!failure && !tools.failure && ++turns <= 4 && requestModel === model, 'E_MODEL_TOOLS');
        const declarations = getCurrentTools(context.messages);
        checkTools(session, declarations);
        // Pi's customPrompt still appends cwd and other structured sections.
        // Rebuild the head at the actual provider boundary on every turn.
        const messages = [{ role: 'system', content: loader.getSystemPrompt(), toolsAdded: declarations,
          timestamp: 0 }, ...context.messages.filter(m => m.role !== 'system')];
        return runtime.streamSimple(model, { messages }, {
          ...streamOptions, signal: AbortSignal.any([signal, streamOptions.signal]),
          maxTokens: max_output_tokens, maxRetries: 0, cacheRetention: 'none', fetch: fetchWithConsent,
        });
      },
    });
    // The SDK's convenience factory constructs coding tools even for tools: [].
    // AgentSession exposes baseToolsOverride so they are never constructed here.
    session = new AgentSession({
      agent, cwd, modelRuntime: runtime, resourceLoader: loader,
      sessionManager: SessionManager.inMemory(cwd),
      settingsManager: SettingsManager.inMemory({
        images: { blockImages: true }, cacheWarming: 'off', compaction: { enabled: false },
        retry: { enabled: false, provider: { maxRetries: 0 } },
      }),
      scopedModels: [{ model, thinkingLevel: 'off' }], baseToolsOverride: {}, usesDefaultTools: false,
      initialActiveToolNames: [...toolNames], allowedToolNames: [...toolNames], customTools: tools.customTools,
    });
    checkTools(session);
    // Pi validates JSON Schema with coercion enabled. Never silently turn a
    // different wire type (e.g. "false" or a single scene) into a valid plan.
    const beforeToolCall = agent.beforeToolCall;
    agent.beforeToolCall = (ctx, token) => {
      requireValid(isDeepStrictEqual(ctx.toolCall.arguments, ctx.args));
      return beforeToolCall?.(ctx, token);
    };
    unsubscribe = session.subscribe(event => {
      if (event.type === 'message_end' && event.message.role === 'assistant') {
        const { usage, content, stopReason } = event.message;
        const batch = content.filter(block => block.type === 'toolCall');
        calls += batch.length;
        if (calls > 12 || batch.some(call => !toolNames.includes(call.name)) ||
            (batch.length > 1 && batch.some(call => call.name === 'plan_submit')) ||
            !['stop', 'toolUse'].includes(stopReason)) {
          failure ??= new PlanningError('E_MODEL_TOOLS');
          agent.abort();
        }
        if (usage?.totalTokens > 0) onEvent('agent.usage', {
          input_tokens: usage.input, output_tokens: usage.output, total_tokens: usage.totalTokens,
          ...(usage.cost?.totalFromProvider ? { cost: usage.cost.total } : {}),
        });
      }
      if (event.type === 'tool_execution_end' && event.isError) {
        failure = tools.failure ?? new PlanningError('E_MODEL_TOOLS');
        agent.abort();
      }
      if (event.type === 'agent_end') ended = !event.willRetry;
      if (event.type === 'agent_settled') settled = !event.aborted;
    });
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    await session.prompt(JSON.stringify({ run_id, project_id, instruction }), { expandPromptTemplates: false });
    signal.throwIfAborted();
    if (tools.failure || failure) throw tools.failure ?? failure;
    requireValid(ended && settled && tools.receipt, 'E_MODEL_TOOLS');
    const { proposal_id, revision } = tools.receipt;
    return { attempt_id, ok: true, proposal_id, revision };
  } catch (error) {
    if (signal.aborted) throw new PlanningError('E_CANCELLED');
    throw error instanceof PlanningError ? error : new PlanningError('E_MODEL_TOOLS');
  } finally {
    signal.removeEventListener('abort', abort);
    unsubscribe?.();
    session?.dispose();
  }
}
