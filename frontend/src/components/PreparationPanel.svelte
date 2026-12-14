<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import { readManuscriptFile } from '../manuscript-file'
  import { PreparationProjectState } from '../preparation-state'
  import { unavailableProjectApi, type ProjectApi, type SaveStatus } from '../project-api'

  let { api = unavailableProjectApi, registerCloseGuard, onStatusChange }: {
    api?: ProjectApi
    registerCloseGuard?: (waitForStartedSave: () => Promise<void>) => () => void
    onStatusChange?: (status: SaveStatus) => void
  } = $props()

  const controller = new PreparationProjectState(untrack(() => api), () => { view = controller.snapshot(); onStatusChange?.(controller.status) })
  let view = $state(controller.snapshot())
  const statusLabel: Record<SaveStatus, string> = {
    loading: '正在加载当前项目…', unsaved: '未保存', saving: '保存中', saved: '已保存',
    failed: '保存失败', conflict: '项目版本冲突',
  }
  let fileError = $state('')
  let selectingVideo = $state(false)
  let manuscriptInput: HTMLInputElement
  let importButton: HTMLButtonElement
  let manuscriptError = $state('')
  let readingManuscript = $state(false)
  let readRequest = 0
  let pendingManuscript = $state<{ text: string; generation: number } | null>(null)
  let reloadConfirmation = $state(false)
  let copyMessage = $state('')

  onMount(() => {
    void controller.load()
    const unregisterCloseGuard = registerCloseGuard?.(() => controller.prepareToClose())
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (pendingManuscript) { event.preventDefault(); closeReplaceDialog() }
      reloadConfirmation = false
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (view.initialized && view.status !== 'saved') { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      unregisterCloseGuard?.()
      window.removeEventListener('keydown', onKeydown)
      window.removeEventListener('beforeunload', onBeforeUnload)
      readRequest++
      controller.dispose()
    }
  })

  function setManuscript(text: string) {
    copyMessage = ''
    controller.editManuscript(text)
  }

  async function pickVideo() {
    selectingVideo = true
    fileError = ''
    try {
      const response = await api.selectSourceVideo()
      if (!response.cancelled) controller.stageCandidate(response.source_video)
    } catch {
      fileError = '无法选择视频，原引用保持不变，请重试。'
    } finally { selectingVideo = false }
  }

  async function importManuscript(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const request = ++readRequest
    const generation = controller.generation
    pendingManuscript = null
    manuscriptError = ''
    readingManuscript = true
    try {
      const text = await readManuscriptFile(file)
      if (request !== readRequest) return
      if (generation !== controller.generation) {
        manuscriptError = '读取期间文稿已修改，未覆盖草稿，请重新导入。'
      } else if (view.manuscript.trim()) {
        pendingManuscript = { text, generation }
      } else {
        setManuscript(text)
      }
    } catch (error) {
      if (request === readRequest) manuscriptError = error instanceof Error ? error.message : '文稿读取失败。'
    } finally {
      if (request === readRequest) readingManuscript = false
    }
  }

  function trapDialogFocus(event: KeyboardEvent) {
    const buttons = document.querySelectorAll<HTMLButtonElement>('.confirm-dialog button')
    const first = buttons[0]
    const last = buttons[buttons.length - 1]
    if (!first || !last) return
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }

  function closeReplaceDialog() {
    if (!pendingManuscript) return
    pendingManuscript = null
    void tick().then(() => importButton?.focus())
  }

  function replaceManuscript() {
    if (!pendingManuscript) return
    if (pendingManuscript.generation !== controller.generation) {
      manuscriptError = '文稿已修改，未覆盖草稿，请重新导入。'
    } else {
      setManuscript(pendingManuscript.text)
    }
    closeReplaceDialog()
  }

  async function reloadProject() {
    reloadConfirmation = false
    readRequest++
    readingManuscript = false
    pendingManuscript = null
    manuscriptError = ''
    copyMessage = ''
    await controller.reload()
  }

  async function copyDraft() {
    try {
      if (!navigator.clipboard) throw new Error('clipboard_unavailable')
      await navigator.clipboard.writeText(view.manuscript)
      copyMessage = '草稿已复制。'
    } catch { copyMessage = '无法复制，请在文稿框中全选并手动复制。' }
  }
</script>

<section class="prepare-card card" aria-label="准备素材表单">
  <div class="field manuscript-field">
    <div class="manuscript-heading">
      <label for="manuscript">讲解文稿 <span class="optional">可先写，再添加视频</span></label>
      <button bind:this={importButton} class="secondary-button" type="button" disabled={readingManuscript || !view.initialized || view.status === 'loading'} onclick={() => manuscriptInput.click()}>{readingManuscript ? '读取中…' : '导入文稿'}</button>
      <input class="file-input" type="file" accept=".txt,.md" aria-label="选择文稿文件" disabled={!view.initialized || view.status === 'loading'} bind:this={manuscriptInput} onchange={importManuscript} />
    </div>
    <textarea id="manuscript" value={view.manuscript} disabled={!view.initialized || view.status === 'loading'} oninput={(event) => setManuscript(event.currentTarget.value)} rows="6" placeholder="在这里粘贴或撰写讲解文稿…" aria-describedby="manuscript-help manuscript-file-help"></textarea>
    <p id="manuscript-file-help" class="field-note">支持 UTF-8 的 .txt / .md，最多 1 MiB；仅作为普通文本读取，不上传。</p>
    {#if manuscriptError}<p role="alert" class="notice">{manuscriptError} 原有草稿保持不变。</p>{/if}
    <div class="field-foot"><span id="manuscript-help">停止编辑 500ms 后自动保存；请确认下方保存状态。</span><span class="char-count">{Array.from(view.manuscript).length} 字符</span></div>
  </div>

  <div class="field video-field">
    <span class="field-label">口播视频</span>
    <div class="file-picker">
      <span class="file-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m10 9 5 3-5 3V9Z"/></svg></span>
      <div class="file-copy">
        <strong title={view.selectedSource?.display_name}>{view.selectedSource?.display_name || '选择本地口播视频'}</strong>
        <small>{view.sourceVideoStatus === 'missing' ? '原文件不可用，请重新选择' : view.selectedSource ? '已保存文件引用 · 尚未检查媒体信息' : 'MP4、MOV 或 WebM 视频文件'}</small>
      </div>
      <button class="btn secondary-button" type="button" disabled={selectingVideo || !view.initialized || view.status === 'loading'} onclick={pickVideo}>{selectingVideo ? '正在打开…' : view.selectedSource ? '更换视频' : '浏览文件'}</button>
    </div>
    {#if view.candidateForProbe}<p class="field-note">待检查候选：{view.candidateForProbe.display_name}；检查完成前不会替换已保存引用。</p>{/if}
    {#if view.pendingCandidate}<p class="field-note">媒体检查完成，正在保存候选：{view.pendingCandidate.display_name}。</p>{/if}
    {#if view.sourceVideoStatus === 'missing'}<p role="alert" class="notice">源视频文件已缺失或身份已变化，请重新选择；文稿已恢复。</p>{/if}
    <div class="probe-actions">
      <button class="secondary-button" type="button" disabled={!view.initialized || view.status === 'loading' || selectingVideo || view.probeStatus === 'running' || (!view.candidateForProbe && !view.selectedSource)} onclick={() => controller.startProbe()}>{view.probeStatus === 'failed' || view.probeStatus === 'cancelled' ? '重试媒体检查' : view.probeStatus === 'running' ? '正在检查…' : '检查媒体'}</button>
      {#if view.probeStatus === 'running'}<button class="secondary-button" type="button" onclick={() => controller.cancelProbe()}>取消检查</button>{/if}
      {#if view.probeStatus === 'completed'}<span class="field-note" role="status">媒体检查完成；结果仅暂存于本次运行。</span>{/if}
      {#if view.probeStatus === 'failed'}<p class="notice" role="alert">{view.probeError || '媒体检查失败，请重试。'}</p>{/if}
      {#if view.probeStatus === 'cancelled'}<p class="field-note" role="status">媒体检查已取消。</p>{/if}
    </div>
    <p class="field-note">候选视频先只读检查；检查完成后才提交候选引用。检查摘要不写入项目。</p>
    {#if fileError}<p role="alert" class="notice">{fileError}</p>{/if}
  </div>

  <div class="card-footer">
    <div>
      <p id="project-save-status" class="readiness" role="status">{view.status === 'saved' && !view.selectedSource && view.manuscript === '' ? '尚无项目内容' : !view.initialized && view.status === 'failed' ? '加载失败' : statusLabel[view.status]}</p>
      {#if view.error}<p role="alert" class="notice">{view.error}</p>{/if}
      {#if view.status === 'failed'}<button class="secondary-button" type="button" onclick={() => controller.retry()}>{view.initialized ? '重试保存' : '重试加载'}</button>{/if}
      {#if view.status === 'conflict'}
        <button class="secondary-button" type="button" onclick={() => { reloadConfirmation = true }}>重新加载项目</button>
        <button class="secondary-button" type="button" onclick={copyDraft}>复制草稿</button>
      {/if}
      {#if copyMessage}<p class="field-note" role="status">{copyMessage}</p>{/if}
      <p class="field-note">未保存的草稿在关闭应用时可能丢失，尤其是最后 500ms 的编辑。关闭前请确认已保存。</p>
      <p id="alignment-unavailable" class="field-note">视频检查与口播对齐尚未接入。</p>
    </div>
    <button class="btn primary-button" type="button" disabled aria-describedby="alignment-unavailable">继续下一步 <span aria-hidden="true">→</span></button>
  </div>
</section>

<section class="empty-workspace" aria-label="视频预览状态">
  <div class="empty-symbol" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><rect x="7" y="9" width="34" height="30" rx="6"/><path d="m20 18 11 6-11 6V18Z"/></svg></div>
  <div><strong>{view.selectedSource ? '视频尚未检查' : '还没有视频预览'}</strong><p>预览功能待接入；选择文件不会开始处理或上传。</p></div>
</section>

{#if pendingManuscript || reloadConfirmation}
  <div class="dialog-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) { closeReplaceDialog(); reloadConfirmation = false } }}></div>
  <div class="dialog-positioner">
    <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="replace-title" aria-describedby="replace-description" tabindex="-1" onkeydown={(event) => { if (event.key === 'Tab') trapDialogFocus(event) }}>
      <h2 id="replace-title" class="dialog-title">{reloadConfirmation ? '重新加载当前项目？' : '替换当前文稿？'}</h2>
      <p id="replace-description" class="dialog-description">{reloadConfirmation ? '加载成功后将放弃本地草稿及待保存的视频候选，请先复制需要保留的草稿。' : '导入将替换当前文稿并自动保存。视频选择不受影响。'}</p>
      <div class="dialog-actions">
        <button class="secondary-button" type="button" onclick={() => { closeReplaceDialog(); reloadConfirmation = false }}>保留原稿</button>
        <button class="secondary-button" type="button" onclick={reloadConfirmation ? reloadProject : replaceManuscript}>{reloadConfirmation ? '放弃草稿并重新加载' : '替换文稿'}</button>
      </div>
    </div>
  </div>
{/if}
