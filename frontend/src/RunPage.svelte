<script lang="ts">
  import { onMount } from 'svelte'
  import type { Project } from '../bridge'
  import { getSnapshot, reviewPlan, stages, statuses, listRunEvents, onRunChanged, cancelRun, resumeRun,
    type Review, type ReviewAction, type ReviewCommand, type RunSnapshot, type RunEvent } from '../runBridge'
  import { describeEvent } from '../runEvents'
  import OutputPreview from './OutputPreview.svelte'
  import { duration } from './format'
  import LocalPreview from './LocalPreview.svelte'
  import RunReview from './RunReview.svelte'

  let { project, runID }: { project: Project; runID: string } = $props()
  let snapshot = $state.raw<RunSnapshot>()
  let previous = $state.raw<Review>()
  let loading = $state(true)
  let saving = $state(false)
  let stale = $state(false)
  let message = $state('')
  let preview = $state<HTMLDivElement>()
  let timer: ReturnType<typeof setTimeout>
  let disposed = false
  let pending: ReviewCommand | undefined
  let events = $state.raw<RunEvent[]>([])
  let eventError = $state(false)
  let eventBusy = false
  let eventCursor = 0
  let refreshing = false
  let refreshAgain = false
  let unsubscribe: (() => void) | undefined
  let review = $derived(snapshot?.review)
  let editable = $derived(snapshot?.status === 'awaiting_confirmation')
  let working = $derived(snapshot?.status === 'running' || snapshot?.status === 'created')
  let failed = $derived(snapshot?.status === 'failed' || snapshot?.status === 'interrupted')
  let exported = $derived(snapshot?.status === 'completed' && snapshot.stage === 'verify' &&
    snapshot.output_path && !/\.partial(?:\.|$)/i.test(snapshot.output_path) ? snapshot.output_path : '')
  let frames = $derived.by(() => {
    const p = snapshot?.progress
    if (snapshot?.status !== 'running' || snapshot.stage !== 'render' || !p ||
        !Number.isSafeInteger(p.total_frames) || p.total_frames < 1 ||
        !Number.isSafeInteger(p.rendered_frames) || p.rendered_frames < 0 || p.rendered_frames > p.total_frames ||
        !review?.scene_ids.includes(p.scene_id)) return
    return p
  })

  async function catchUp(target = 0) {
    if (eventBusy || disposed) return
    eventBusy = true
    try {
      // Sequences are project-global: gaps within one run are normal.
      for (let pageNumber = 0; pageNumber < 32 && !disposed; pageNumber++) {
        const page = await listRunEvents(runID, eventCursor)
        if (disposed) return
        if (page.length) {
          eventCursor = page[page.length - 1].seq
          events = [...events, ...page]
        }
        if (page.length < 256 && eventCursor >= target) { eventError = false; return }
        if (!page.length) break
      }
      eventError = true
    } catch { eventError = true }
    finally { eventBusy = false }
  }
  async function refresh() {
    if (disposed) return
    if (refreshing) { refreshAgain = true; return }
    refreshing = true
    clearTimeout(timer)
    loading = true
    try {
      const next = await getSnapshot(project.id, runID)
      if (disposed) return
      if (snapshot && next.last_seq < snapshot.last_seq) throw new Error('stale snapshot')
      if (snapshot?.review?.revision !== next.review?.revision) previous = snapshot?.review ?? undefined
      snapshot = next
      stale = false
      if (!editable || pending?.revision !== next.review?.revision) pending = undefined
      await catchUp(next.last_seq)
      if (!unsubscribe && !disposed) {
        // Subscribe, then read once more to cover the registration window.
        unsubscribe = onRunChanged(runID, () => { void refresh() })
        await catchUp(next.last_seq)
      }
      // A transition can commit after the snapshot but before either page read.
      if (eventCursor > next.last_seq) refreshAgain = true
    } catch {
      stale = true
    } finally {
      loading = false
      refreshing = false
      if (!disposed) {
        const again = refreshAgain
        refreshAgain = false
        // Polling is a fallback for missed notifications and real frame progress.
        if (again || working || stale || eventError) timer = setTimeout(refresh, again ? 100 : 1500)
      }
    }
  }
  async function control(action: 'cancel' | 'resume') {
    if (disposed || saving || loading || stale) return
    saving = true
    message = ''
    try {
      if (action === 'cancel') await cancelRun(runID)
      else await resumeRun(runID)
    } catch {
      message = action === 'cancel' ? '未能确认取消成功，请刷新状态。' : '无法继续此任务。仅可恢复已批准的本地制作，不会自动重新调用云服务。'
    } finally { saving = false; await refresh() }
  }

  async function submit(revision: number, action: ReviewAction) {
    if (disposed || stale || loading || saving || !editable || review?.revision !== revision || project.missing_source) return
    saving = true
    message = ''
    clearTimeout(timer)
    try {
      // Do not auto-replay any command. A second explicit click after a lost
      // acknowledgement reuses the key only for the identical request.
      const command = { run_id: runID, revision, ...action, request_id: pending?.request_id ?? crypto.randomUUID() }
      if (pending && JSON.stringify(pending) !== JSON.stringify(command)) command.request_id = crypto.randomUUID()
      pending = command
      await reviewPlan(command)
      pending = undefined
    } catch (reason) {
      const error = reason instanceof Error ? reason.message : String(reason)
      if (error.includes('E_CONFLICT')) {
        pending = undefined
        message = '方案版本或输入已变化，请核对最新状态。不会自动重新提交。'
      } else if (error.includes('E_AUTH')) {
        pending = undefined
        message = '未获授权，请在 AI 设置中检查云服务配置和授权。'
      } else {
        message = '未收到有效回执。请核对最新状态后再操作，系统不会自动重试。'
      }
    } finally {
      await refresh()
      saving = false
    }
  }

  async function listen(ms: number) {
    // Reuse the source player's active preview capability, never open a second URL.
    const player = preview?.querySelector('video')
    if (!player || player.hidden || player.readyState < 1 || ms < 0 || ms >= project.duration_ms) return false
    try {
      player.currentTime = ms / 1000
      await player.play()
      return true
    } catch { return false }
  }

  onMount(() => {
    void refresh()
    let focusTimer: ReturnType<typeof setTimeout>
    const reconnect = () => {
      clearTimeout(focusTimer)
      unsubscribe?.()
      unsubscribe = undefined
      void refresh()
    }
    // WebView2 can focus the window between pointer-down and click. Starting
    // a read synchronously disables the very button the user just pressed.
    // Keep the current subscription until refocus settles. Commands still
    // require an exact revision and are checked again in Go.
    const refocus = () => {
      clearTimeout(focusTimer)
      focusTimer = setTimeout(reconnect, 200)
    }
    window.addEventListener('focus', refocus)
    window.addEventListener('online', reconnect)
    return () => {
      disposed = true
      clearTimeout(timer)
      clearTimeout(focusTimer)
      unsubscribe?.()
      window.removeEventListener('focus', refocus)
      window.removeEventListener('online', reconnect)
    }
  })
</script>

<div class="page-head">
  <div>
    <div class="kicker">EXECUTION CENTER</div>
    <h1>{editable ? '请确认制作方案' : working ? 'AI 正在处理你的作品' : '执行与结果'}</h1>
    <p><bdi>{project.name}</bdi> · <bdi>{runID}</bdi></p>
  </div>
  <div class="actions">
    {#if snapshot}
      <span class="chip" class:warn={failed || stale} class:good={!!exported} role="status">
        {stale ? '上次状态 · ' : ''}{statuses[snapshot.status]}
      </span>
    {/if}
    <a class="button" href={`#/project/${encodeURIComponent(project.id)}`}>返回工作台</a>
    <button class="button" disabled={loading || saving} onclick={() => { message = ''; void refresh() }}>刷新状态</button>
    {#if working || editable}<button class="button" disabled={loading || saving || stale} aria-describedby="cancel-note" onclick={() => control('cancel')}>取消任务</button>{/if}
  </div>
</div>

<div class="stack">
  {#if stale}
    <div class="notice error" role="alert">无法读取当前项目的最新任务快照。请检查项目和任务是否匹配，刷新后再操作。</div>
  {:else if !snapshot}
    <p role="status">正在读取本地任务…</p>
  {/if}
  {#if message}<div class="notice warn" role="alert">{message}</div>{/if}
  {#if saving}<p role="status">正在提交并核对最新版本…</p>{/if}
  {#if snapshot}
    {#if failed}
      <section class="notice error" role="alert">
        <h2>{snapshot.status === 'interrupted' ? '发现中断任务' : '任务失败'} · {stages[snapshot.stage]}</h2>
        {#if snapshot.error_code && /^E_[A-Z0-9_]+$/.test(snapshot.error_code)}<div>错误码：{snapshot.error_code}</div>{/if}
        {#if snapshot.status === 'interrupted' && !review?.approved_revision}
          <div>分析没有完成，已发送的请求可能计费。不会自动重试。可放弃此次任务，返回工作台重新发起分析。</div>
          <button class="button" disabled={loading || saving || stale} onclick={() => control('cancel')}>放弃此任务</button>
        {:else}
          <div>仅可手动继续已批准、已中断且无人执行的本地制作。不会重新调用语音识别或模型；校验失败的动效将重新渲染。</div>
        {/if}
        <button class="button" disabled={loading || saving || stale || snapshot.status !== 'interrupted' || !review?.approved_revision} onclick={() => control('resume')}>继续已批准的本地制作</button>
      </section>
    {:else if snapshot.status === 'cancelled'}
      <p class="notice">此任务已取消。未验证的中间文件不会作为成片展示。</p>
    {:else if snapshot.status === 'completed'}
      <section class="card panel stack">
        {#if exported && !stale}
          <h2>成片导出记录</h2>
          <div>输出位置：<bdi>{exported}</bdi></div>
        {:else}
          <p class="notice warn">未取得已验证的成片位置，请刷新状态。</p>
        {/if}
        {#if exported && !stale}<OutputPreview projectID={project.id} {runID} />{/if}
        <div class="actions"><button class="button" disabled title="目录打开尚未接入">打开输出目录</button></div>
      </section>
    {/if}
    <div class="two-cols execution">
      <section class="card panel media">
        <div class="section-head"><h2>原始视频</h2><small>仅供回听核对，不是成片</small></div>
        <div bind:this={preview}>
          {#if project.missing_source}
            <div class="notice warn">找不到原视频，暂不能回听或提交方案。请将原片放回原位置后重新打开项目。</div>
          {:else}
            <LocalPreview projectID={project.id} />
          {/if}
        </div>
        <dl>
          <div><dt>原始时长</dt><dd>{duration(project.duration_ms)}</dd></div>
          <div><dt>计划动效</dt><dd>{review?.effective_plan.scenes.length ?? '—'}</dd></div>
          <div><dt>方案版本</dt><dd>{review?.revision ?? '—'}</dd></div>
        </dl>
        {#if working && !stale}
          <div class="notice">
            <strong>{stages[snapshot.stage]}</strong>
            {#if frames}
              <div>{frames.scene_id} · {frames.rendered_frames} / {frames.total_frames} 帧</div>
              <progress aria-label="当前动效成图进度" value={frames.rendered_frames} max={frames.total_frames}></progress>
              {#if frames.rendered_frames === frames.total_frames}<div>成图完成，仍需等待片段编码与验证。</div>{/if}
            {:else if snapshot.stage === 'compose' && snapshot.composed_ms && snapshot.composed_ms > 0 && snapshot.composed_ms <= project.duration_ms}
              <div>已合成 {duration(snapshot.composed_ms)} / {duration(project.duration_ms)}</div>
              <progress aria-label="视频合成进度" value={snapshot.composed_ms} max={project.duration_ms}></progress>
            {:else}
              <div>{snapshot.status === 'created' ? '等待开始' : '正在处理，暂无可用的进度数值。'}</div>
            {/if}
          </div>
        {/if}
        {#if working || editable}<p id="cancel-note">取消将停止本地执行及新增请求；已发送的云请求仍可能计费。离开页面不会取消任务。</p>{/if}
        {#if editable}<p>等待你的确认，不会自动开始制作。</p>{/if}
      </section>
      <div class="stack">
        {#if review}
          {#key `${review.revision}:${editable}`}
            <RunReview {review} {editable} {previous} refreshing={loading} busy={saving || stale || project.missing_source}
              {submit} listen={project.missing_source ? undefined : listen} />
          {/key}
        {/if}
        <section class="card panel">
          <div class="section-head"><h2>AI 导演执行过程</h2><span class="chip">本地快照 · #{snapshot.last_seq}</span></div>
          <ol>
            {#each Object.entries(stages) as [stage, name], i}
              {@const active = stage === snapshot.stage}
              <li class:active aria-current={active ? 'step' : undefined}>
                <span class="number">{i + 1}</span><strong>{name}</strong>
                {#if active}<span class="chip">{statuses[snapshot.status]}</span>{/if}
              </li>
            {/each}
          </ol>
          <h3>制作记录</h3>
          <p>{stages[snapshot.stage]} · {statuses[snapshot.status]}</p>
          {#if review?.approved_revision}<p>已采用第 {review.approved_revision} 版方案</p>{/if}
          <h3>可靠事件记录</h3>
          {#if eventError}<p class="notice warn" role="status">事件尚未补齐，保留已读取记录；刷新可继续读取。</p>{/if}
          {#if events.length}
            <ul class="history" aria-label="已持久化的任务事件">
              {#each events as event (event.seq)}
                <li><small>#{event.seq}</small><div>{describeEvent(event)}{#if event.stage && Object.hasOwn(stages, event.stage)} · {stages[event.stage as keyof typeof stages]}{/if}</div></li>
              {/each}
            </ul>
          {:else}<p>暂无已读取的任务事件。</p>{/if}
          <small>仅展示公开工具和供应商提供的用量，不包含私有推理。帧进度不作为可靠检查点。</small>
        </section>
      </div>
    </div>
  {/if}
</div>

<style>
  @container workspace (width >= 1120px) {
    .execution { grid-template-columns: minmax(0, .95fr) minmax(0, 1.05fr); gap: 22px; }
    .media { position: sticky; top: 16px; }
  }
  .execution { align-items: start; }
  .media { padding: 19px; }
  dl { display: flex; flex-wrap: wrap; gap: 12px; margin: 16px 0; }
  dl div { display: flex; flex-direction: column-reverse; flex: 1 1 92px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--control); }
  dt { font-size: 12px; color: var(--muted); }
  dd { font-size: 20px; font-weight: 700; }
  progress { display: block; width: 100%; margin: 6px 0; accent-color: var(--primary); }
  ol { list-style: none; padding: 0; margin: 0 0 20px; }
  li { display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--border); padding: 15px 0; font-size: 13px; }
  .number { display: grid; place-items: center; border-radius: 50%; background: var(--subtle); width: 24px; height: 24px; }
  .active .number, .active .chip { background: var(--tint); color: var(--accent); }
  li .chip { margin-left: auto; }
  .history { list-style: none; padding: 0; max-height: 360px; overflow: auto; }
  .history li { align-items: start; padding: 9px 0; }
  #cancel-note, .notice .button { margin-top: 12px; }
</style>
