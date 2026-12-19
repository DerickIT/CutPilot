<script lang="ts">
  import { onMount } from 'svelte'
  import { getPublicAIConfig, saveLLMProfile, saveASRProfile, setAISecret, deleteAISecret, type AIKind, type AIProfile, type PublicAIConfig } from '../aiBridge'
  import { errorMessage } from './format'

  let config = $state<PublicAIConfig | null>(null)
  let llm = $state<AIProfile | null>(null)
  let loading = $state(true)
  let busy = $state(false)
  let error = $state('')
  let message = $state('')
  let deleting = $state<AIKind | null>(null)
  let active = $state<'llm' | 'asr' | 'privacy'>('llm')
  let llmKey = $state<HTMLInputElement>()
  let asrKey = $state<HTMLInputElement>()
  const sections = [{ id: 'llm', label: '大语言模型' }, { id: 'asr', label: '语音识别 ASR' }, { id: 'privacy', label: '隐私与费用' }] as const

  function profile(p: AIProfile): AIProfile {
    return { provider: p.provider, protocol: p.protocol, base_url: p.base_url, model: p.model, language: p.language }
  }
  async function load() {
    loading = true
    error = ''
    try {
      config = await getPublicAIConfig()
      llm = profile(config.llm)
    } catch (reason) { error = `无法加载 AI 配置：${errorMessage(reason)}` }
    finally { loading = false }
  }
  onMount(() => { void load() })
  async function perform(operation: () => Promise<void>, success: string, secret = false) {
    if (busy) return
    busy = true
    message = error = ''
    deleting = null
    try {
      await operation()
      message = success
      config = await getPublicAIConfig()
    } catch (reason) {
      error = message ? '操作已完成，但无法刷新配置，请重新加载。' : secret ? '凭据操作失败，请检查 Key 格式和本机安全存储。' : errorMessage(reason)
    } finally { busy = false }
  }
  function updateSecret(kind: AIKind) {
    const input = kind === 'llm' ? llmKey : asrKey
    if (busy || !input || !input.reportValidity()) return
    // No reactive secret state or browser persistence. Clear input after hand-off.
    const request = setAISecret(kind, input.value)
    input.value = ''
    void perform(() => request, '密钥已保存到本机安全存储。', true)
  }
  function jump(id: typeof active) {
    active = id
    document.getElementById(`ai-${id}`)?.focus()
  }
</script>

<header class="page-head">
  <div><div class="kicker">AI CONFIGURATION</div><h1>AI 模型配置</h1><p>模型参数保存在本机。密钥由 Windows 安全存储保护，不写入项目数据库。</p></div>
  <button class="button primary" disabled={!llm || busy || loading} onclick={() => llm && perform(() => saveLLMProfile(profile(llm!)), '大语言模型配置已保存。')}>保存模型配置</button>
</header>
<nav aria-label="AI 配置分区">
  {#each sections as section}<button class:active={active === section.id} disabled={!config} onclick={() => jump(section.id)}>{section.label}</button>{/each}
</nav>
{#if error}<p class="notice error" role="alert">{error}</p>{/if}
{#if message}<p class="notice" role="status">{message}</p>{/if}
{#if loading}
  <p role="status">正在读取本机配置…</p>
{:else if config && llm}
  <div class="two-cols">
    <section class="card panel stack" id="ai-llm" tabindex="-1" aria-labelledby="llm-title">
      <header class="section-head"><h2 id="llm-title">Agent 模型设置</h2><span class="chip warn">未验证 Tool Calling</span></header>
      <label>服务商名称<input bind:value={llm.provider} maxlength="100" disabled={busy} /></label>
      <label>协议<input value={llm.protocol} readonly /></label>
      <label>Base URL<input type="url" bind:value={llm.base_url} maxlength="2048" placeholder="请填写 HTTPS 接口地址" disabled={busy} /></label>
      <label>Model ID<input bind:value={llm.model} maxlength="256" disabled={busy} /></label>
      {@render credential('llm', config.llm.key_configured)}
      <div class="actions"><button class="button outline" disabled>测试模型连接</button></div>
      <p>文本响应和工具调用往返测试尚未接入，不能据此启用云端规划。</p>
    </section>
    <div class="stack">
      <section class="card panel stack" id="ai-asr" tabindex="-1" aria-labelledby="asr-title">
        <header class="section-head"><h2 id="asr-title">语音识别 ASR</h2><span class="chip">固定预设</span></header>
        <label>服务商与协议<input value={`${config.asr.provider} / ${config.asr.protocol}`} readonly /></label>
        <label>模型<input value={config.asr.model} readonly /></label>
        <p>端点：<bdi>{config.asr.base_url}</bdi><br />语言：{config.asr.language} · 分段时间戳</p>
        {@render credential('asr', config.asr.key_configured)}
        <div class="actions"><button class="button" disabled={busy} onclick={() => perform(() => saveASRProfile(profile(config!.asr)), '语音识别预设已保存。')}>保存 ASR 预设</button><button class="button outline" disabled>测试 ASR</button></div>
        <p>合成样本识别与时间戳测试尚未接入，未发送测试请求。</p>
      </section>
      <section class="card panel stack" id="ai-privacy" tabindex="-1" aria-labelledby="privacy-title">
        <h2 id="privacy-title">隐私与费用</h2>
        <p>保存设置不会授权云服务。分析授权按项目、素材、接收方、端点、模型和数据范围分别确认，不代表同意制作。</p>
        <p>ASR 仅接收抽取音频。大语言模型仅接收用户要求、必要转写和最小工程及模板摘要。原视频、画面和本机路径不上传。</p>
        <p>云服务可能收费。当前无项目授权查询与预算控制入口；缺少密钥时仍可查看本地项目。</p>
      </section>
    </div>
  </div>
{:else}<button class="button" onclick={load}>重新加载</button>{/if}

{#snippet credential(kind: AIKind, configured: boolean)}
  <div class="credential">
    <label for={`key-${kind}`}>API Key · {configured ? '已配置（不可回读）' : '未配置'}</label>
    <div class="row">
      {#if kind === 'llm'}<input id="key-llm" bind:this={llmKey} type="password" autocomplete="new-password" required maxlength="1024" disabled={busy} placeholder={configured ? '输入新密钥以更新' : '输入密钥'} />
      {:else}<input id="key-asr" bind:this={asrKey} type="password" autocomplete="new-password" required maxlength="1024" disabled={busy} placeholder={configured ? '输入新密钥以更新' : '输入密钥'} />{/if}
      <button class="button" disabled={busy} onclick={() => updateSecret(kind)}>{configured ? '更新' : '保存密钥'}</button>
      {#if configured}<button class="button" disabled={busy} onclick={() => deleting = kind}>删除</button>{/if}
    </div>
    {#if deleting === kind}<div class="notice warn" role="alert">确认删除本机 {kind.toUpperCase()} 密钥？删除后需重新配置才能使用该服务。<div class="actions"><button class="button" onclick={() => deleting = null}>取消</button><button class="button" onclick={() => perform(() => deleteAISecret(kind), '本机密钥已删除。', true)}>确认删除</button></div></div>{/if}
  </div>
{/snippet}

<style>
  nav { display: flex; gap: 24px; flex-wrap: wrap; margin: 0 0 22px; border-bottom: 1px solid var(--border); }
  nav button { color: var(--muted); font-size: 13px; font-weight: 650; padding-bottom: 12px; border-bottom: 2px solid transparent; }
  nav .active { color: var(--accent); border-bottom-color: var(--primary); }
  .panel > .section-head, label { margin: 0; }
  label input { display: block; margin-top: 6px; font-weight: 400; }
  input[readonly] { color: var(--muted); background: var(--subtle); }
  .credential .row { margin-top: 6px; flex-wrap: wrap; }
  .credential input { flex: 1 1 140px; }
  .notice { margin-bottom: 16px; }
  .credential .notice { margin-top: 10px; }
  .notice .actions { margin-top: 10px; }
</style>
