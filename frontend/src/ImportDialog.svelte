<script lang="ts">
  import { tick } from 'svelte'
  import { pickVideo, createProject, type Media, type Project } from '../bridge'
  import { duration, errorMessage } from './format'
  import Icon from './Icon.svelte'

  let { importing = $bindable(), created, onerror }: {
    importing: boolean
    created: (project: Project, open: boolean) => void
    onerror: (message: string) => void
  } = $props()

  let dialog: HTMLDialogElement
  let selectButton: HTMLButtonElement
  let input = $state<HTMLInputElement>()
  let picking = $state(false)
  let media = $state<Media | null>(null)
  let name = $state('')
  let error = $state('')
  let busy = $derived(picking || importing)
  let valid = $derived(!!media?.token && !!name.trim() && [...name.trim()].length <= 120)
  let generation = 0

  export function open() {
    if (dialog.open || importing) return
    generation++
    media = null
    name = ''
    error = ''
    dialog.showModal()
    selectButton.focus()
  }

  async function select() {
    if (busy) return
    const session = generation
    picking = true
    error = ''
    try {
      const picked = await pickVideo()
      if (!picked || !dialog.open || session !== generation) return
      if (!picked.token || !picked.filename || !(picked.duration_ms > 0 && picked.width > 0 && picked.height > 0)) {
        throw new Error('未能读取完整的视频信息，请重新选择文件。')
      }
      name = picked.filename.replace(/\.mp4$/i, '')
      media = picked
    } catch (reason) {
      if (session !== generation) return
      media = null
      name = ''
      error = `视频检查失败：${errorMessage(reason)}`
    } finally {
      picking = false
      await tick()
      if (dialog.open) (media && input ? input : selectButton).focus()
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (busy || !media || !valid) return
    importing = true
    error = ''
    try {
      const project = await createProject(media.token, name.trim())
      if (!project.id) throw new Error('未收到项目 ID，请刷新项目列表。')
      const visible = dialog.open
      dialog.close()
      created(project, visible)
    } catch (reason) {
      media = null
      name = ''
      error = `项目创建失败：${errorMessage(reason)} 请重新选择文件。`
      if (!dialog.open) onerror(error)
    } finally {
      importing = false
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="import-title" aria-describedby="import-info">
  <form onsubmit={submit}>
    <div class="row">
      <div>
        <h2 id="import-title">创建一个新项目</h2>
        <p id="import-info">CutPilot 会在本机检查视频。导入不会上传或修改原文件。</p>
      </div>
      <button type="button" class="button close" aria-label="关闭导入窗口" onclick={() => dialog.close()}>
        <Icon name="close" size={16} />
      </button>
    </div>
    <div class="picker">
      <span class="icon-tile"><Icon name={media ? 'video' : 'upload'} size={30} /></span>
      <div aria-live="polite">
        {#if picking}
          <strong>正在选择并检查视频…</strong>
        {:else if media}
          <strong><bdi>{media.filename}</bdi></strong>
          <p>检查通过 · {duration(media.duration_ms)} · {media.width} × {media.height}</p>
          {#each media.warnings as warning}<p class="notice warn">{warning}</p>{/each}
        {:else}
          <strong>从本机选择口播视频</strong>
          <p>仅支持 30–60 秒的 MP4 文件（H.264 视频、AAC 音频）</p>
        {/if}
      </div>
      <button type="button" class="button" class:primary={!media} bind:this={selectButton} onclick={select} disabled={busy}>
        {media ? '重新选择文件' : '选择视频文件'}
      </button>
    </div>
    {#if media}
      <div>
        <label for="project-name">项目名称</label>
        <input id="project-name" bind:this={input} bind:value={name} required disabled={busy}
          aria-invalid={!valid} aria-describedby={!valid ? 'name-error' : undefined} />
        {#if !valid}<p id="name-error">请输入 1–120 个字符的项目名称，不能只包含空格。</p>{/if}
      </div>
    {/if}
    {#if error}<p class="notice error" role="alert">{error}</p>{/if}
    {#if importing}<p role="status">正在创建项目，关闭窗口不会中止创建。</p>{/if}
    <footer class="actions">
      <button type="button" class="button" onclick={() => dialog.close()}>{importing ? '关闭' : '取消'}</button>
      <button class="button primary" type="submit" disabled={busy || !valid}>
        {importing ? '创建中…' : '创建项目'} <Icon name="arrow" size={16} />
      </button>
    </footer>
  </form>
</dialog>

<style>
  dialog {
    width: min(610px, 100vw - 32px); max-width: none; max-height: calc(100dvh - 32px);
    padding: 28px 32px; color: var(--ink); border: 1px solid var(--border); border-radius: var(--modal);
    box-shadow: 0 36px 100px #11162d3f;
  }
  dialog::backdrop { background: #1c21385c; backdrop-filter: blur(5px); }
  form { display: grid; gap: 20px; grid-template-columns: minmax(0, 1fr); }
  .row { justify-content: space-between; }
  .close { padding: 10px 13px; }
  h2 { font-size: 20px; margin-bottom: 6px; }
  .picker {
    border: 1.5px dashed #b7a9fc; background: linear-gradient(#fcfbff, #f8f7ff); border-radius: 15px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
    padding: 26px; min-height: 250px; text-align: center;
  }
  .picker strong { font-size: 16px; }
  .picker p { margin-top: 4px; }
  .icon-tile { width: 62px; height: 62px; border-radius: 19px; }
  footer { padding-top: 20px; border-top: 1px solid var(--border); }
  @media (max-width: 580px), (max-height: 650px) {
    dialog { padding: 20px; }
    .picker { min-height: 0; padding: 16px; }
    .icon-tile { display: none; }
  }
</style>
