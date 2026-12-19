<script lang="ts">
  import { acceptConsent, dismissConsent, type CloudNotice } from '../aiBridge'
  import { errorMessage } from './format'
  import Icon from './Icon.svelte'

  let { notice, onapproved, onclose, onsettings }: {
    notice: CloudNotice
    onapproved: () => void
    onclose: () => void
    onsettings: () => void
  } = $props()
  let dialog: HTMLDialogElement
  let check: HTMLInputElement
  let agreed = $state(false)
  let busy = $state(false)
  let error = $state('')
  let completed = ''
  $effect(() => {
    const token = notice.token
    completed = ''
    agreed = false
    error = ''
    if (!dialog.open) dialog.showModal()
    check.focus()
    return () => {
      if (completed !== token) void dismissConsent(token).catch(() => {})
      dialog.close()
    }
  })
  async function leave(settings = false) {
    if (busy) return
    busy = true
    const token = notice.token
    try {
      await dismissConsent(token)
      completed = token
      dialog.close()
      if (settings) onsettings()
      else onclose()
    } catch (reason) { error = `未能关闭授权请求：${errorMessage(reason)}` }
    finally { busy = false }
  }
  async function approve() {
    if (busy || !agreed) return
    busy = true
    error = ''
    const token = notice.token
    try {
      await acceptConsent(token)
      completed = token
      dialog.close()
      onapproved()
    } catch (reason) {
      agreed = false
      error = `授权未保存：${errorMessage(reason)} 请关闭窗口后重新发起。`
    } finally { busy = false }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="consent-title" aria-describedby="consent-description" oncancel={(event) => { event.preventDefault(); void leave() }}>
  <div class="stack">
    <header class="row"><h2 id="consent-title">开始前确认数据使用方式</h2><button class="button" aria-label="关闭授权窗口" disabled={busy} onclick={() => leave()}><Icon name="close" size={16} /></button></header>
    <p id="consent-description">本次仅确认下列服务的数据授权，不会批准制作。云服务可能收费；不上传原视频、画面或本机路径。</p>
    <section class="notice">
      <h3>{notice.scope.purpose === 'test' ? '连接测试' : notice.scope.data === 'extracted-mono-flac' ? '语音识别服务' : '大语言模型服务'} · <bdi>{notice.scope.recipient}</bdi></h3>
      {#if notice.scope.purpose === 'test'}<p>仅使用独立合成测试样本，不读取项目素材。确认后开始文本、受控 echo 工具往返与 JSON 结构验证，最多发送 4 次请求，可能产生费用。</p>
      {:else if notice.scope.data === 'extracted-mono-flac'}<p>仅发送从本项目视频抽取的单声道音频，用于识别语音和生成分段时间戳。</p>
      {:else}<p>仅发送用户要求、必要转写文本和最小工程及模板摘要，用于生成剪辑建议。</p>{/if}
      <p>模型：<bdi>{notice.scope.model}</bdi><br />端点：<bdi>{notice.scope.endpoint}</bdi></p>
    </section>
    <p>变更接收方、端点、模型或数据范围需重新授权。语音识别与规划分别确认，连接测试不沿用分析授权。</p>
    <label><input type="checkbox" bind:this={check} bind:checked={agreed} disabled={busy} />我已了解本次云端处理方式，并同意上述数据传输</label>
    {#if error}<p class="notice error" role="alert">{error}</p>{/if}
    <footer class="actions"><button class="button" disabled={busy} onclick={() => leave()}>不同意</button><button class="button" disabled={busy} onclick={() => leave(true)}>返回设置</button><button class="button primary" disabled={!agreed || busy} onclick={approve}>{busy ? '处理中…' : '确认授权'}</button></footer>
  </div>
</dialog>

<style>
  dialog { width: min(610px, 100vw - 32px); max-width: none; max-height: calc(100dvh - 32px); padding: 28px 32px; color: var(--ink); border: 1px solid var(--border); border-radius: var(--modal); box-shadow: 0 36px 100px #11162d3f; }
  dialog::backdrop { background: #1c21385c; backdrop-filter: blur(5px); }
  header { justify-content: space-between; }
  h2 { font-size: 20px; }
  h3 { color: var(--ink); margin-bottom: 6px; }
  section.notice { background: #f5f3ff; border: 1px solid var(--tint); }
  section p + p { margin-top: 8px; }
  label { display: flex; align-items: flex-start; gap: 8px; margin: 0; }
  input[type=checkbox] { width: 16px; height: 16px; flex: none; accent-color: var(--primary); }
  @media (max-width: 580px), (max-height: 650px) { dialog { padding: 20px; } }
</style>
