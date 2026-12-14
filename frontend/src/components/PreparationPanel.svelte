<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { FileUpload } from '@skeletonlabs/skeleton-svelte'
  import { readManuscriptFile } from '../manuscript-file'

  let manuscript = $state('')
  let videoName = $state('')
  let fileError = $state('')
  let manuscriptInput: HTMLInputElement
  let importButton: HTMLButtonElement
  let manuscriptError = $state('')
  let readingManuscript = $state(false)
  let manuscriptRevision = 0
  let readRequest = 0
  let pendingManuscript = $state<{ text: string; revision: number } | null>(null)
  onMount(() => {
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !pendingManuscript) return
      event.preventDefault()
      closeReplaceDialog()
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  })

  async function importManuscript(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const request = ++readRequest
    const revision = manuscriptRevision
    pendingManuscript = null
    manuscriptError = ''
    readingManuscript = true
    try {
      const text = await readManuscriptFile(file)
      if (request !== readRequest) return
      if (revision !== manuscriptRevision) {
        manuscriptError = '读取期间文稿已修改，未覆盖草稿，请重新导入。'
      } else if (manuscript.trim()) {
        pendingManuscript = { text, revision }
      } else {
        manuscript = text
        manuscriptRevision++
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
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  function closeReplaceDialog() {
    if (!pendingManuscript) return
    pendingManuscript = null
    void tick().then(() => importButton?.focus())
  }

  function replaceManuscript() {
    if (!pendingManuscript) return
    if (pendingManuscript.revision !== manuscriptRevision) {
      manuscriptError = '文稿已修改，未覆盖草稿，请重新导入。'
    } else {
      manuscript = pendingManuscript.text
      manuscriptRevision++
    }
    closeReplaceDialog()
  }
</script>

<section class="prepare-card card" aria-label="准备素材表单">
  <div class="field manuscript-field">
    <div class="manuscript-heading">
      <label for="manuscript">讲解文稿 <span class="optional">可先写，再添加视频</span></label>
      <button bind:this={importButton} class="secondary-button" type="button" disabled={readingManuscript} onclick={() => manuscriptInput.click()}>{readingManuscript ? '读取中…' : '导入文稿'}</button>
      <input class="file-input" type="file" accept=".txt,.md" aria-label="选择文稿文件" bind:this={manuscriptInput} onchange={importManuscript} />
    </div>
    <textarea id="manuscript" bind:value={manuscript} oninput={() => manuscriptRevision++} rows="6" placeholder="在这里粘贴或撰写讲解文稿…" aria-describedby="manuscript-help manuscript-file-help"></textarea>
    <p id="manuscript-file-help" class="field-note">支持 UTF-8 的 .txt / .md，最多 1 MiB；仅作为普通文本读取到本页，不上传。</p>
    {#if manuscriptError}<p role="alert" class="notice">{manuscriptError} 原有草稿保持不变。</p>{/if}
    <div class="field-foot"><span id="manuscript-help">按内容分段书写；当前内容尚未保存，关闭页面会丢失。</span><span class="char-count">{Array.from(manuscript).length} 字符</span></div>
  </div>

  <FileUpload class="field video-field" accept={['video/*', '.mp4', '.mov', '.webm']} maxFiles={1}
    onFileAccept={({ files }) => { if (files[0]) videoName = files[0].name; fileError = '' }}
    onFileReject={() => { fileError = '请选择视频文件，原选择保持不变。' }}>
    <FileUpload.Label>口播视频</FileUpload.Label>
    <div class="file-picker">
      <span class="file-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m10 9 5 3-5 3V9Z"/></svg></span>
      <div class="file-copy"><strong title={videoName}>{videoName || '选择本地口播视频'}</strong><small>{videoName ? '文件已选择 · 尚未检查媒体信息' : 'MP4、MOV 或 WebM 视频文件'}</small></div>
      <FileUpload.Trigger class="btn secondary-button" type="button">{videoName ? '更换视频' : '浏览文件'}</FileUpload.Trigger>
    </div>
    <FileUpload.HiddenInput aria-label="选择口播视频" />
    <p class="field-note">仅记录所选文件名，尚未探测、导入、播放或上传。</p>
    {#if fileError}<p role="alert" class="notice">{fileError}</p>{/if}
  </FileUpload>

  <div class="card-footer">
    <div>
      <p id="alignment-unavailable" class="readiness" role="status">项目保存、视频检查与口播对齐尚未接通。</p>
      <p class="field-note">当前输入只保留在本页，关闭应用会丢失。</p>
    </div>
    <button class="btn primary-button" type="button" disabled aria-describedby="alignment-unavailable">继续下一步 <span aria-hidden="true">→</span></button>
  </div>
</section>

<section class="empty-workspace" aria-label="视频预览状态">
  <div class="empty-symbol" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><rect x="7" y="9" width="34" height="30" rx="6"/><path d="m20 18 11 6-11 6V18Z"/></svg></div>
  <div><strong>{videoName ? '视频尚未检查' : '还没有视频预览'}</strong><p>预览功能待接入；选择文件不会开始处理或上传。</p></div>
</section>

{#if pendingManuscript}
  <div class="dialog-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeReplaceDialog() }}></div>
  <div class="dialog-positioner">
    <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="replace-title" aria-describedby="replace-description" tabindex="-1" onkeydown={(event) => { if (event.key === 'Tab') trapDialogFocus(event) }}>
      <h2 id="replace-title" class="dialog-title">替换当前文稿？</h2>
      <p id="replace-description" class="dialog-description">导入将替换当前页面中的文稿，原草稿尚未保存。视频选择不受影响。</p>
      <div class="dialog-actions">
        <button class="secondary-button" type="button" onclick={closeReplaceDialog}>保留原稿</button>
        <button class="secondary-button" type="button" onclick={replaceManuscript}>替换文稿</button>
      </div>
    </div>
  </div>
{/if}
