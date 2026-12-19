<script lang="ts">
  import type { Project } from '../bridge'
  import { createdAt, duration } from './format'
  import Icon from './Icon.svelte'

  let { project }: { project: Project } = $props()
  let orientation = $derived(project.width === project.height ? '方形' : project.width > project.height ? '横屏' : '竖屏')
</script>

<div class="page-head">
  <div>
    <div class="kicker">VIDEO WORKSPACE</div>
    <h1><bdi>{project.name}</bdi></h1>
    <p>{project.missing_source ? '源文件丢失 · 导入时信息' : '原视频已导入'} · {duration(project.duration_ms)} · {project.width} × {project.height}</p>
  </div>
  <div class="actions">
    <a href="#/" class="button">返回项目首页</a>
    <button class="button primary" disabled aria-describedby="analysis-note">分析并获取建议 <Icon name="arrow" /></button>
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
      <div class="preview">
        <Icon name="video" size={38} />
        <strong>原视频预览暂不可用</strong>
        <span>播放器尚未接入，请在本机打开下方源文件。</span>
      </div>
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
      <p id="analysis-note">AI 分析与方案审阅尚未接入。导入只检查本地素材，不会发起云请求或开始制作。</p>
      <div>
        <label for="intent">创作意图（选填）</label>
        <textarea id="intent" rows="5" disabled aria-describedby="analysis-note"></textarea>
      </div>
      <small>分析后先查看建议，由你选择并确认方案，再开始制作。</small>
    </section>
    <section class="card panel stack">
      <h2>可用动效模板</h2>
      <p>模板目录尚未接入，暂时无法查看已验证的内置动效。</p>
    </section>
  </div>
</div>

<style>
  @container workspace (width >= 1120px) {
    .workbench { grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr); gap: 22px; }
  }
  .media { padding: 18px; }
  .preview {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
    padding: 24px; min-height: clamp(200px, 33cqw, 397px); border-radius: 13px; text-align: center;
    color: #fff; background: #1d2030;
  }
  .preview span { color: #c8cbda; font-size: 13px; }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); margin-top: 18px; gap: 10px 18px; font-size: 13px; }
  dt { color: var(--muted); }
  code { user-select: all; font-size: 12px; }
  .notice .button { margin-top: 12px; }
  textarea { resize: none; }
</style>
