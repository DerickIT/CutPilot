<script lang="ts">
  import { onMount, tick } from 'svelte'
  import type { Project } from '../bridge'
  import { latestRun, runReadiness, startRun, type Readiness } from '../runBridge'
  import { presentConsent, dismissConsent, revokeConsent, type AIKind, type CloudNotice } from '../aiBridge'
  import ConsentDialog from './ConsentDialog.svelte'
  import { createdAt, duration } from './format'
  import Icon from './Icon.svelte'
  import LocalPreview from './LocalPreview.svelte'

  let { project }: { project: Project } = $props()
  let orientation = $derived(project.width === project.height ? '方形' : project.width > project.height ? '横屏' : '竖屏')
  let instruction = $state('')
  let readiness = $state.raw<Readiness>()
  let latest = $state('')
  let latestError = $state(false)
  let action = $state('正在检查分析条件…')
  let error = $state('')
  let notice = $state.raw<CloudNotice>()
  let confirm = $state(false)
  let confirmation = $state<HTMLHeadingElement>()
  let pending: { instruction: string; id: string } | undefined
  let mounted = false
  let projectID = ''
  let route = $derived(`#/project/${encodeURIComponent(project.id)}`)
  let locked = $derived(!!action || !!notice || confirm)
  let block = $derived(project.missing_source ? '源文件丢失，无法开始分析。' :
    !readiness?.ready ? readiness?.reason || '分析条件尚未就绪，请检查 AI 设置和运行环境。' :
    [...instruction].length > 2000 ? '创作意图不能超过 2000 个字符。' : '')

  // App keys the page by route. Also guard the interval between a hash change
  // and unmount, including late replies from the native consent service.
  function active() {
    return mounted && projectID === project.id && location.hash === route
  }
  let latestRequest = 0
  async function readLatest() {
    const request = ++latestRequest
    try {
      const id = await latestRun(projectID)
      if (active() && request === latestRequest) { latest = id; latestError = false }
    } catch { if (active() && request === latestRequest) latestError = true }
  }
  async function refresh(revoke?: AIKind) {
    if (!active()) return
    action = revoke ? '正在撤销授权…' : '正在检查分析条件…'
    error = ''
    try {
      if (revoke) await revokeConsent(projectID, revoke)
      if (!active()) return
      const result = await runReadiness(projectID)
      if (active()) readiness = result
    } catch {
      readiness = undefined
      error = revoke ? '无法核实撤销结果，请重新检查授权。' : '无法读取分析条件，请检查桌面服务后重试。'
    } finally { action = '' }
  }
  async function prepare(approved?: AIKind) {
    if (!active() || locked || block) return
    action = '正在核对分析授权…'
    error = ''
    try {
      const result = await runReadiness(projectID)
      if (!active()) return
      readiness = result
      if (!result.ready) return
      if ((approved === 'asr' && !result.asr_consent) || (approved === 'llm' && !result.llm_consent)) {
        error = '授权状态已变更，请重新检查。'
        return
      }
      const kind = !result.asr_consent ? 'asr' : !result.llm_consent ? 'llm' : undefined
      if (kind) {
        const next = await presentConsent(projectID, kind)
        const data = kind === 'asr' ? 'extracted-mono-flac' : 'instruction+transcript+project-summary+template-summary'
        if (!active() || !next.token || next.scope.project_id !== projectID || next.scope.source_hash !== project.source_hash ||
            next.scope.purpose !== 'analysis' || next.scope.data !== data) {
          if (next.token) void dismissConsent(next.token).catch(() => {})
          error = '授权范围与当前项目不符，请重新打开项目。'
          return
        }
        notice = next
        return
      }
      confirm = true
      await tick()
      if (active()) confirmation?.focus()
    } catch { error = '无法核对云服务授权，请检查 AI 配置和本地素材。' }
    finally { action = '' }
  }
  function approved() {
    if (!active() || !notice) return
    const kind = notice.scope.data === 'extracted-mono-flac' ? 'asr' : 'llm'
    notice = undefined
    void prepare(kind)
  }
  async function start() {
    if (!active() || action || notice || !confirm || block) return
    action = '正在提交分析请求…'
    error = ''
    try {
      const result = await runReadiness(projectID)
      if (!active()) return
      readiness = result
      if (block || !result.ready || !result.asr_consent || !result.llm_consent) {
        error = '分析条件或授权已变化，请重新核对后再开始。'
        return
      }
      // Retain this exact payload and key across ambiguous failures. No automatic retries.
      if (pending?.instruction !== instruction) pending = { instruction, id: crypto.randomUUID() }
      const id = await startRun(projectID, pending.instruction, pending.id)
      if (active()) location.hash = `${route}/run/${encodeURIComponent(id)}`
    } catch {
      if (!active()) return
      error = '未能确认分析是否已启动。请先查看最近任务；原样重试会复用请求编号，修改需求可能再次计费。'
      await readLatest()
    } finally { confirm = false; action = '' }
  }
  function shortcut(event: KeyboardEvent) {
    if (event.ctrlKey && event.key === 'Enter' && !event.isComposing && !event.repeat) {
      event.preventDefault()
      void prepare()
    }
  }
  onMount(() => {
    mounted = true
    projectID = project.id
    void readLatest()
    void refresh()
    return () => { mounted = false }
  })
</script>

<div class="page-head">
  <div>
    <div class="kicker">VIDEO WORKSPACE</div>
    <h1><bdi>{project.name}</bdi></h1>
    <p>{project.missing_source ? '源文件丢失 · 导入时信息' : '原视频已导入'} · {duration(project.duration_ms)} · {project.width} × {project.height}</p>
  </div>
  <div class="actions">
    <a href="#/" class="button">返回项目首页</a>
    {#if latest}<a class="button outline" href={`${route}/run/${encodeURIComponent(latest)}`}>查看最近任务</a>{/if}
    <button class="button primary" disabled={locked || !!block} onclick={() => prepare()} aria-describedby="analysis-note">分析并获取建议 <Icon name="arrow" /></button>
  </div>
</div>

<div class="two-cols workbench">
  <section class="card panel media">
    <div class="section-head"><h2>原始视频</h2><span class="chip">{orientation}</span></div>
    {#if project.missing_source}
      <div class="notice warn" role="alert">
        <strong>找不到原始视频</strong>
        <div>暂不支持重新定位。请把原文件放回下方路径，再返回项目首页刷新。</div>
        <button class="button" disabled>重新定位</button>
      </div>
    {:else}
      {#key project.id}
        <LocalPreview projectID={project.id} />
      {/key}
    {/if}
    <dl>
      <dt>源文件</dt><dd><bdi>{project.source_path}</bdi></dd>
      <dt>创建时间</dt><dd>{createdAt(project.created_at)}</dd>
      <dt>文件指纹</dt><dd><code>{project.source_hash}</code></dd>
      <dt>项目 ID</dt><dd><code>{project.id}</code></dd>
    </dl>
  </section>
  <div class="stack">
    <section class="card panel stack">
      <h2 class="row"><span class="icon-tile"><Icon name="spark" /></span>AI 视频导演</h2>
      <p>根据口播转写提出剪辑建议。你可以选择标题和字幕，确认方案后才会制作。</p>
      <div>
        <label for="intent">创作意图（选填，最多 2000 个字符）</label>
        <textarea id="intent" rows="5" bind:value={instruction} disabled={locked} onkeydown={shortcut}
          aria-describedby="analysis-note" placeholder="留空也可以获取建议"></textarea>
      </div>
      <div id="analysis-note" role="status">
        {#if action}<p>{action}</p>
        {:else if block}<p class="notice warn">{block}</p>
        {:else if !confirm}<p>点击分析或按 Ctrl+Enter 核对授权。云服务可能计费，不会立即开始分析。</p>{/if}
      </div>
      {#if error}<p class="notice error" role="alert">{error}</p>{/if}
      {#if latestError}<p class="notice warn">无法读取最近任务，重新分析前请先重试检查。</p>{/if}
      {#if confirm}
        <div class="notice stack">
          <h3 tabindex="-1" bind:this={confirmation}>确认开始云端分析？</h3>
          <p>语音识别服务将收到提取的音频；大语言模型将收到创作意图、必要转写及最小工程和模板摘要。两项服务均可能计费。原视频与画面不会上传。</p>
          <div class="actions">
            <button class="button" disabled={!!action} onclick={() => confirm = false}>暂不分析</button>
            <button class="button primary" disabled={!!action || !!block} onclick={start}
              onkeydown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.repeat)) event.preventDefault() }}>
              确认分析（可能计费）
            </button>
          </div>
        </div>
      {:else}
        <div class="actions">
          <button class="button" disabled={locked} onclick={() => { void refresh(); void readLatest() }}>重新检查</button>
          <button class="button primary" disabled={locked || !!block} onclick={() => prepare()} aria-describedby="analysis-note">分析并获取建议</button>
        </div>
      {/if}
      <div>
        <h3>本项目的分析授权 · <a href="#/settings/ai">AI 模型配置</a></h3>
        {#if readiness}
          <div class="grant">语音识别：{readiness.asr_consent ? '已授权' : '未授权'}
            {#if readiness.asr_consent}<button class="link" disabled={locked} onclick={() => refresh('asr')}>撤销语音识别授权</button>{/if}
          </div>
          <div class="grant">大语言模型：{readiness.llm_consent ? '已授权' : '未授权'}
            {#if readiness.llm_consent}<button class="link" disabled={locked} onclick={() => refresh('llm')}>撤销模型授权</button>{/if}
          </div>
        {:else}<p>暂未获取授权状态。</p>{/if}
      </div>
    </section>
    <section class="card panel stack">
      <h2>可用动效模板</h2>
      {#if readiness?.chapter_title}
        <div><strong>章节标题</strong> · <code>chapter-title@1</code><p>在口播转折处显示简短标题。暂不提供动效预览。</p></div>
      {:else}
        <p>{readiness ? '当前没有可用的章节标题模板。' : '暂未获取模板状态。'}</p>
      {/if}
    </section>
  </div>
</div>

{#if notice}
  {#key notice.token}
    <ConsentDialog {notice} onapproved={approved}
      onclose={() => { notice = undefined; if (active()) void refresh() }}
      onsettings={() => { notice = undefined; if (active()) location.hash = '#/settings/ai' }} />
  {/key}
{/if}

<style>
  .grant { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; font-size: 13px; margin-top: 8px; }
  @container workspace (width >= 1120px) {
    .workbench { grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr); gap: 22px; }
  }
  .media { padding: 18px; }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); margin-top: 18px; gap: 10px 18px; font-size: 13px; }
  dt { color: var(--muted); }
  code { user-select: all; font-size: 12px; }
  .notice .button { margin-top: 12px; }
  textarea { resize: none; }
</style>
