// Go integration-test entry only. The Worker, Pi, HTTP adapter, tool bridge and
// renderer are production modules. No real model request can leave this process.
const reads = ['project_get', 'transcript_get', 'templates_list'];
const text = content => typeof content === 'string' ? content : content.map(block => block.text).join('');

function stream(calls) {
  const tool_calls = calls.map(([name, args], index) => ({
    index, id: `call_${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) },
  }));
  const chunk = { id: 'chatcmpl-offline', object: 'chat.completion.chunk', created: 1, model: 'offline-model',
    // Synthetic counts exercise the provider → Pi → Go usage event path.
    usage: { prompt_tokens: 17, completion_tokens: 6, total_tokens: 23 },
    choices: [{ index: 0, delta: { role: 'assistant', tool_calls }, finish_reason: 'tool_calls' }] };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

globalThis.fetch = async (url, init) => {
  if (String(url) !== 'https://offline.invalid/v1/chat/completions' || init?.method !== 'POST' ||
    new Headers(init.headers).get('authorization') !== 'Bearer synthetic-key') throw new Error('Offline only');
  init.signal?.throwIfAborted();
  const { messages, model, tools, stream: streaming } = JSON.parse(init.body);
  if (model !== 'offline-model' || !streaming || ![...reads, 'plan_submit'].every(name =>
    tools.some(t => t.function.name === name))) throw new Error('Unexpected offline request');
  const { run_id, project_id } = JSON.parse(text(messages.find(m => m.role === 'user').content));
  if (!run_id || !project_id) throw new Error('Missing project scope');
  const results = messages.filter(m => m.role === 'tool');
  if (!results.length) return stream(reads.map(name => [name, { run_id }]));
  const [project, transcript, catalog] = reads.map(name =>
    JSON.parse(text(results.find(m => m.tool_call_id === `call_${name}`).content)));
  if (results.length !== reads.length || project.id !== project_id || project.base_revision !== 0 ||
    !transcript.segments.some(s => s.segment_index === 0 && s.start_ms < 3000 && s.end_ms > 2000) ||
    !catalog.templates.some(t => t.id === 'chapter-title@1')) throw new Error('Unexpected offline fixture');
  return stream([['plan_submit', {
    run_id, proposal_id: 'proposal_offline', base_revision: 0,
    summary: '建议保留原音和字幕，在首段口播处加入章节标题。',
    evidence: [{ scene_id: 'scene_a', segment_index: 0, reason: '用章节标题提示第一段口播的开始。' }],
    plan: { schema_version: 1, project_id, base_revision: 0,
      output: { width: 1920, height: 1080, fps: 30 },
      scenes: [{ id: 'scene_a', template_id: 'chapter-title@1', start_ms: 2000, duration_ms: 1000,
        props: { title: '第一章' } }],
      captions: { enabled: true, style_id: 'basic-ass' }, audio: { preserve_original: true, bgm_asset_id: null } },
  }]]);
};

await import('../dist/main.mjs');
