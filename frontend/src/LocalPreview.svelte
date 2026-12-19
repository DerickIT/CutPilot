<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { openPreview, closePreview } from '../bridge'
  import { duration, errorMessage } from './format'
  import Icon from './Icon.svelte'

  let { projectID }: { projectID: string } = $props()
  let player: HTMLVideoElement
  let retryButton = $state<HTMLButtonElement>()
  let pending = $state(false)
  let error = $state('')
  let loading = $state('正在打开原始视频…')
  let length = $state('')
  let position = $state('00:00')
  let disposed = false
  let activePath = ''

  function release() {
    if (!activePath) return
    const path = activePath
    activePath = ''
    // Best effort on navigation or shutdown. Never log the capability URL.
    void closePreview(path).catch(() => {})
  }

  async function load(retry = false) {
    if (pending || disposed) return
    pending = true
    error = ''
    length = ''
    loading = '正在打开原始视频…'
    await tick()
    if (disposed) return
    if (retry) player.focus()
    try {
      const path = await openPreview(projectID)
      if (!/^\/media\/[A-Za-z0-9_-]+\.mp4$/.test(path)) {
        throw new Error('预览地址无效，请重新打开项目。')
      }
      activePath = path
      if (disposed) return release()
      loading = '正在读取视频信息…'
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
    switch (player.error.code) {
      case MediaError.MEDIA_ERR_DECODE:
        fail('无法解码视频。请检查文件是否损坏，或使用系统播放器打开原文件。')
        break
      case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
        fail('无法读取视频或当前播放器不支持该编码。请检查本地原文件后重试。')
        break
      default:
        fail('视频读取中断，请检查源文件是否仍在原位置。')
    }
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

<div role="group" aria-label="原片预览区">
<div class="preview">
  <!-- svelte-ignore a11y_media_has_caption (The user's original media has no verified caption track at import.) -->
  <video bind:this={player} controls playsinline preload="metadata" hidden={!!error}
    aria-label="原始视频播放器" aria-describedby="playback-help"
    onloadedmetadata={() => { loading = ''; length = Number.isFinite(player.duration) ? duration(player.duration * 1000) : '' }}
    ontimeupdate={() => position = duration(player.currentTime * 1000)}
    onwaiting={() => loading = '正在缓冲…'}
    oncanplay={() => loading = ''}
    onplaying={() => loading = ''}
    onerror={mediaError}></video>
  {#if error}
    <div class="problem">
      <Icon name="video" size={32} />
      <strong>无法预览原始视频</strong>
      <div role="alert">{error}</div>
      <button class="button" bind:this={retryButton} onclick={() => load(true)}>
        <Icon name="refresh" size={16} />重试预览
      </button>
    </div>
  {:else if loading}
    <span class="loading" role="status">{loading}</span>
  {/if}
</div>
{#if !error}
  <div class="help">
    <small id="playback-help">聚焦播放器后，空格播放或暂停，左右键快退或快进，上下键调节音量。</small>
    {#if length}<span><small>当前 {position}</small> · <small>时长 {length}</small></span>{/if}
  </div>
{/if}
</div>

<style>
  .preview {
    position: relative; display: grid; place-items: center; background: #1d2030;
    border-radius: 13px; text-align: center; color: white; min-height: clamp(200px, 33cqw, 397px);
  }
  video { width: 100%; min-width: 0; height: clamp(200px, 33cqw, 397px); object-fit: contain; border-radius: inherit; }
  video:focus-visible { outline-offset: 2px; }
  .loading { position: absolute; top: 16px; left: 16px; border-radius: 8px; padding: 6px 12px; background: #151825de; pointer-events: none; }
  .problem { display: grid; justify-items: center; gap: 12px; padding: 24px; }
  .help { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; margin-top: 12px; }
</style>
