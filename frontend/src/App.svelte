<script lang="ts">
  import { FileUpload } from '@skeletonlabs/skeleton-svelte'

  let manuscript = $state('')
  let videoName = $state('')
  let fileError = $state('')
</script>

<svelte:head>
  <title>CutPilot · 口播创作工作台</title>
  <meta name="theme-color" content="#101724" />
</svelte:head>

<div class="app-shell">
  <header class="topbar">
    <a class="brand" href="#main" aria-label="CutPilot 首页">
      <span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="brand-copy"><strong>CutPilot</strong><small>口播创作工作台</small></span>
    </a>
    <span class="topbar-status"><span class="status-dot" aria-hidden="true"></span>未保存 · 仅本页草稿</span>
  </header>

  <main id="main" class="main-content">
    <section class="intro" aria-labelledby="page-title">
      <p class="eyebrow">从文稿到讲解视频</p>
      <h1 id="page-title">先准备好你的内容</h1>
      <p class="intro-copy">写下讲解文稿，加入录制好的口播视频。这是创作的第一步。</p>
    </section>

    <section class="prepare-card card" aria-labelledby="prepare-heading">
      <div class="card-heading">
        <div><span class="step-label">准备内容</span><h2 id="prepare-heading">一个项目，两项素材</h2></div>
        <span class="local-badge">临时页面草稿</span>
      </div>
      <div class="field manuscript-field">
        <label for="manuscript">讲解文稿 <span class="optional">可先写，再添加视频</span></label>
        <textarea id="manuscript" bind:value={manuscript} rows="8" placeholder="在这里粘贴或撰写讲解文稿…" aria-describedby="manuscript-help"></textarea>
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
        <p id="alignment-unavailable" class="readiness" role="status">对齐功能尚未接通，不会上传或开始处理。</p>
        <button class="btn primary-button" type="button" disabled aria-describedby="alignment-unavailable">开始对齐 <span aria-hidden="true">→</span></button>
      </div>
    </section>

    <section class="empty-workspace" aria-label="工作区空状态">
      <div class="empty-symbol" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><rect x="7" y="9" width="34" height="30" rx="6"/><path d="m20 18 11 6-11 6V18Z"/></svg></div>
      <div><strong>预览功能待接入</strong><p>这里不会显示示例视频或模拟画面。文件选择不代表已完成导入。</p></div>
    </section>
  </main>
  <footer class="app-footer"><span>CutPilot <span class="footer-separator">/</span> 内容准备</span><span>当前页面草稿不会自动保存</span></footer>
</div>
