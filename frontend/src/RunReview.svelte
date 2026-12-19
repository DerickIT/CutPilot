<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import type { Review, ReviewAction } from '../runBridge'
  import { duration } from './format'

  let { review, editable, busy, refreshing, submit, listen, previous }: {
    review: Review
    editable: boolean
    busy: boolean
    refreshing: boolean
    submit: (revision: number, action: ReviewAction) => void
    listen: ((ms: number) => Promise<boolean>) | undefined
    previous?: Review
  } = $props()

  // The parent keys this editor by revision. Refreshing the same version must not
  // replace a local draft or turn a pending change into an approval.
  let selected = $state(untrack(() => [...review.scene_ids]))
  let captions = $state(untrack(() => review.captions_enabled))
  let instruction = $state('')
  let playbackError = $state('')
  let heading: HTMLHeadingElement
  let plan = $derived(review.effective_plan)
  let scenes = $derived(review.candidate.scenes)
  let orderedIDs = $derived(scenes.filter(scene => selected.includes(scene.id)).map(scene => scene.id))
  let dirty = $derived(captions !== review.captions_enabled ||
    orderedIDs.length !== review.scene_ids.length || orderedIDs.some((id, i) => id !== review.scene_ids[i]))
  let empty = $derived(!captions && !orderedIDs.length)
  // Refocusing the window refreshes the snapshot. Keep local draft inputs
  // interactive during the read, but never submit until it completes.
  let draftLocked = $derived(!editable || busy)
  let blocked = $derived(draftLocked || refreshing)
  let canConfirm = $derived(!blocked && !dirty && !empty && !instruction.trim())
  let selectionLocked = $derived(draftLocked || !!instruction.trim())
  let changes = $derived.by(() => {
    const before = dirty ? review : previous
    if (!before || before.proposal_id !== review.proposal_id) return []
    const diff = scenes.filter(s => selected.includes(s.id) !== before.scene_ids.includes(s.id))
      .map(s => `${selected.includes(s.id) ? '加入' : '移除'}「${s.props.title}」`)
    if (before.captions_enabled !== captions) diff.push(captions ? '开启字幕' : '关闭字幕')
    return diff
  })

  function timestamp(ms: number) {
    return `${duration(ms)}.${String(ms % 1000).padStart(3, '0')}`
  }
  async function replay(ms: number) {
    if (!listen) return
    playbackError = (await listen(ms)) ? '' : '原片尚未就绪或无法定位，请先检查原始视频播放器。'
  }
  function discard() {
    selected = [...review.scene_ids]
    captions = review.captions_enabled
    instruction = ''
  }
  onMount(() => { if (editable) heading.focus() })
</script>

<section class="card panel stack" aria-labelledby="review-title" aria-busy={busy}>
  <div class="section-head">
    <h2 id="review-title" tabindex="-1" bind:this={heading}>{editable ? '选择制作建议' : '制作方案'} · 第 {review.revision} 版</h2>
    {#if review.approved_revision === review.revision}
      <span class="chip good">已采用</span>
    {:else}
      <span class="chip warn">未确认</span>
    {/if}
  </div>
  <div>
    <h3>AI 概括 · 依据口播转写</h3>
    <p><bdi>{review.summary}</bdi></p>
    <small>未分析画面。转写可能有误，请回听核对数字、专名与否定词。</small>
  </div>
  {#if editable && instruction.trim()}<p>正在编辑新需求，清除需求后可修改选择。</p>{/if}
  {#each scenes as scene, i (scene.id)}
    {@const quote = review.evidence[i]}
    <article class:chosen={selected.includes(scene.id)}>
      {#if editable}
        <label><input type="checkbox" value={scene.id} bind:group={selected} disabled={selectionLocked} />
          <bdi>{scene.props.title}</bdi>
        </label>
      {:else}
        <h3>{selected.includes(scene.id) ? '已选' : '未选'} · <bdi>{scene.props.title}</bdi></h3>
      {/if}
      <small>{scene.template_id} · {timestamp(scene.start_ms)} – {timestamp(scene.start_ms + scene.duration_ms)}</small>
      <p>建议理由：<bdi>{quote.reason}</bdi></p>
      <blockquote>
        <small>转写原句 · 段号 {quote.segment_index} · {timestamp(quote.start_ms)} – {timestamp(quote.end_ms)}</small>
        <div><bdi>{quote.text}</bdi></div>
        <button class="link" disabled={!listen} onclick={() => replay(quote.start_ms)}>定位并回听原片</button>
      </blockquote>
    </article>
  {:else}
    <p>本次没有建议添加动效标题。</p>
  {/each}
  {#if playbackError}<p class="notice warn" role="alert">{playbackError}</p>{/if}
  {#if editable}
    <label><input type="checkbox" bind:checked={captions} disabled={selectionLocked} />添加全片字幕 · {plan.captions.style_id}</label>
    <div class="actions">
      <button class="button" disabled={busy || (!dirty && !instruction)} onclick={discard}>放弃草稿</button>
      <button class="button outline" disabled={blocked || !dirty || empty || !!instruction.trim()}
        onclick={() => submit(review.revision, { action: 'select', scene_ids: orderedIDs, captions_enabled: captions })}>
        保存选择（不调用模型）
      </button>
    </div>
  {/if}
  <div class="notice">
    <h3>{dirty ? '选择草稿 · 尚未保存' : `第 ${review.revision} 版 · 制作清单`}</h3>
    {#each (dirty ? scenes.filter(s => selected.includes(s.id)) : plan.scenes) as scene (scene.id)}
      <div><bdi>{scene.props.title}</bdi> · {scene.template_id} · {timestamp(scene.start_ms)} – {timestamp(scene.start_ms + scene.duration_ms)}</div>
    {:else}
      <div>不添加动效</div>
    {/each}
    <div>{captions ? `全片字幕 · ${plan.captions.style_id}` : '不添加字幕'} · 保留原声</div>
    <div>输出 {plan.output.width} × {plan.output.height} · {plan.output.fps} fps</div>
    {#if changes.length}<div>与上次选择相比：<bdi>{changes.join('、')}</bdi></div>{/if}
  </div>
  {#if editable}
    <div role="status">
      {#if empty}<p class="notice warn">请至少选择一个标题，或保留全片字幕。</p>
      {:else if instruction.trim()}<p>有未提交的需求，请重新获取建议或清除需求后再确认。</p>
      {:else if dirty}<p>请先保存选择，再确认更新后的版本。</p>
      {:else}<p>确认后将按上方清单开始制作。此操作不会覆盖原视频。</p>{/if}
    </div>
    <button class="button primary" disabled={!canConfirm}
      onkeydown={event => { if (event.ctrlKey && event.key === 'Enter') event.preventDefault() }}
      onclick={() => { if (canConfirm) submit(review.revision, { action: 'confirm' }) }}>
      确认制作 · 第 {review.revision} 版
    </button>
    <div class="new-request">
      <label for="new-intent">重新描述完整需求（选填）</label>
      <textarea id="new-intent" rows="3" maxlength="2000" bind:value={instruction} disabled={draftLocked || dirty}
        aria-describedby="charge-note"></textarea>
      <p id="charge-note">{dirty ? '请先保存或放弃选择。' : '填写新需求后可重新获取建议。'}将替换当前方案并再次请求模型，可能再次计费。</p>
      <button class="button" disabled={blocked || dirty || !instruction.trim()}
        onclick={() => submit(review.revision, { action: 'regenerate', instruction: instruction.trim() })}>重新获取建议</button>
    </div>
  {/if}
</section>

<style>
  .section-head { margin: 0; }
  h2 { scroll-margin-top: 20px; }
  h3, blockquote { color: var(--ink); }
  article { border: 1px solid var(--border); border-radius: var(--control); padding: 14px 16px; }
  .chosen { border-color: #cfc5fc; background: #faf9ff; }
  label { margin: 0; display: flex; align-items: center; gap: 10px; font-size: 14px; }
  input { width: 17px; height: 17px; flex: none; accent-color: var(--accent); }
  article p { margin: 8px 0; }
  blockquote { margin: 8px 0 0; padding-left: 12px; border-left: 3px solid var(--border); font-size: 13px; }
  .new-request { padding-top: 16px; border-top: 1px solid var(--border); }
  textarea { margin-top: 8px; resize: vertical; }
  .new-request .button { margin-top: 12px; }
</style>
