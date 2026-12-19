<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { closePreview, openOutputPreview } from '../bridge'
  import { duration, errorMessage } from './format'
  import Icon from './Icon.svelte'

  let { projectID, runID }: { projectID: string; runID: string } = $props()
  let player: HTMLVideoElement
  let retryButton = $state<HTMLButtonElement>()
  let pending = $state(false)
  let error = $state('')
  let loading = $state('正在打开已验证的成片…')
  let length = $state('')
  let position = $state('00:00')
  let disposed = false
  let activePath = ''

  function release() {
    if (!activePath) return
    const path = activePath
    activePath = ''
    void closePreview(path).catch(() => {})
  }

  async function load(retry = false) {
    if (pending || disposed) return
    pending = true
    error = ''
    length = ''
    loading = '正在打开已验证的成片…'
    await tick()
    if (disposed) return
    if (retry) player.focus()
    try {
      const path = await openOutputPreview(projectID, runID)
      if (!/^\/media\/[A-Za-z0-9_-]+\.mp4$/.test(path)) throw new Error('预览地址无效，请刷新任务状态。')
      activePath = path
      if (disposed) return release()
      loading = '正在读取成片信息…'
      player.src = path
    } catch (reason) {
      if (!disposed) fail(errorMessage(reason))
    } finally {
      pending = false
    }
  }

  function fail(message: string) {
    const focused = document.activeElement === player
    release()
    error = message
    loading = ''
    if (focused) void tick().then(() => retryButton?.focus())
  }

  function mediaError() {
    if (disposed || !player.error) return
    fail(player.error.code === MediaError.MEDIA_ERR_DECODE
      ? '无法解码成片。请检查输出编码，或使用系统播放器打开。'
      : '成片读取中断，文件可能已被移动或修改。请刷新后重试。')
  }

  onMount(() => {
    const video = player
    void load()
    return () => {
      disposed = true
      video.pause()
      video.removeAttribute('src')
      video.load()
      release()
    }
  })
</script>

<div role="group" aria-label="成片预览区">
<div class="preview">
  <!-- svelte-ignore a11y_media_has_caption (The export has no verified caption track.) -->
  <video bind:this={player} controls playsinline preload="metadata" hidden={!!error}
    aria-label="成片播放器" aria-describedby="output-playback-help"
    onloadedmetadata={() => { loading = ''; length = Number.isFinite(player.duration) ? duration(player.duration * 1000) : '' }}
    ontimeupdate={() => position = duration(player.currentTime * 1000)}
    onwaiting={() => loading = '正在缓冲…'} oncanplay={() => loading = ''} onplaying={() => loading = ''}
    onerror={mediaError}></video>
  {#if error}
    <div class="problem">
      <Icon name="video" size={32} />
      <strong>无法预览成片</strong>
      <div role="alert">{error}</div>
      <button class="button" bind:this={retryButton} onclick={() => load(true)} disabled={pending}>
        <Icon name="refresh" size={16} />重试预览
      </button>
    </div>
  {:else if loading}
    <span class="loading" role="status">{loading}</span>
  {/if}
</div>
{#if !error}
  <div class="help">
    <small id="output-playback-help">成片来自已完成并校验通过的导出。聚焦播放器后，空格播放或暂停，左右键快退或快进。</small>
    {#if length}<span><small>当前 {position}</small> · <small>时长 {length}</small></span>{/if}
  </div>
{/if}
</div>

<style>
  .preview { position: relative; display: grid; place-items: center; background: #1d2030; border-radius: 13px; text-align: center; color: white; min-height: clamp(200px, 33cqw, 397px); }
  video { width: 100%; min-width: 0; height: clamp(200px, 33cqw, 397px); object-fit: contain; border-radius: inherit; }
  video:focus-visible { outline-offset: 2px; }
  .loading { position: absolute; top: 16px; left: 16px; border-radius: 8px; padding: 6px 12px; background: #151825de; pointer-events: none; }
  .problem { display: grid; justify-items: center; gap: 12px; padding: 24px; }
  .help { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; margin-top: 12px; }
</style>
