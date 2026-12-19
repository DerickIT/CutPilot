<script lang="ts">
  import type { Project } from '../bridge'
  import { createdAt, duration } from './format'
  import Icon from './Icon.svelte'

  let { projects, link, loading, loadError, refreshProjects, importing, importBlock, onimport }: {
    projects: Project[]
    link: (id: string) => string
    loading: boolean
    loadError: string
    refreshProjects: () => void
    importing: boolean
    importBlock: string
    onimport: () => void
  } = $props()

  let showAll = $state(false)
  let empty = $derived(!loading && !loadError && !projects.length)
  let visible = $derived(showAll ? projects : projects.slice(0, 3))
</script>

<div class="page-head">
  <div>
    <div class="kicker">YOUR CREATIVE STUDIO</div>
    <h1>从一段口播，开始你的创作</h1>
    <p>在本机管理视频项目，随时回到工作台查看素材。</p>
  </div>
  {#if projects.length}
    <button class="button primary" onclick={onimport} disabled={importing || !!importBlock}><Icon name="plus" />创建新项目</button>
  {/if}
</div>

<section class="hero">
  <div>
    <div class="kicker">AI VIDEO DIRECTOR</div>
    <h2>{empty ? '导入你的第一个口播视频' : '导入视频，创建本地项目'}</h2>
    <p>选择带声音的 MP4 文件，检查时长和画幅。原视频保留在本机。</p>
    {#if importBlock}<p role="status">{importBlock} <a href="#/settings/runtime">运行环境</a></p>{/if}
    <button class="button primary" onclick={onimport} disabled={importing || !!importBlock}><Icon name="plus" />导入口播视频</button>
  </div>
  <svg width="132" height="136" viewBox="0 0 132 136" aria-hidden="true">
    <g transform="rotate(-13 66 72)">
      <rect x="16" y="48" width="100" height="75" rx="4" fill="#636881" />
      <path fill="#41475e" d="M16 41H116V57H16Z" />
      <g transform="rotate(-12 16 41)">
        <rect x="16" y="24" width="100" height="16" rx="2" fill="#51576e" />
        <path fill="#f2f3ff" d="M25 24H36L48 40H37ZM51 24H62L74 40H63ZM77 24H88L100 40H89Z" />
      </g>
      <path fill="#f2f3ff" d="M37 41H48L36 57H25ZM63 41H74L62 57H51ZM89 41H100L88 57H77Z" />
      <path stroke="#e2e4fa" stroke-width="2" d="M24 72H108M24 86H108M24 100H108M51 100V116M81 100V116" />
      <circle cx="22" cy="49" r="3" fill="#c5c8de" />
    </g>
  </svg>
</section>

<section aria-labelledby="recent">
  <div class="section-head">
    <h2 id="recent">{showAll ? '全部项目' : '最近项目'}
      {#if !loading && !loadError}<span>({projects.length})</span>{/if}
    </h2>
    <div class="actions">
      <button class="link" onclick={refreshProjects} disabled={loading || importing}>
        <Icon name="refresh" size={15} />{loadError ? '重新读取' : '刷新'}
      </button>
      {#if projects.length > 3}
        <button class="link" aria-expanded={showAll} onclick={() => showAll = !showAll}>
          {showAll ? '只看最近项目' : '查看全部项目'} <Icon name="arrow" size={15} />
        </button>
      {/if}
    </div>
  </div>
  {#if loading}
    <p role="status">正在读取本地项目…</p>
  {:else if loadError}
    <p role="alert" class="notice error">无法读取项目列表：{loadError}</p>
  {:else if empty}
    <p class="card empty">还没有项目。{importBlock ? '导入视频后，项目会显示在这里。' : '点击上方「导入口播视频」创建项目。'}</p>
  {:else}
    <div class="three-cols">
      {#each visible as project (project.id)}
        <article class="card project">
          <div class="row">
            <span class="icon-tile"><Icon name="video" size={22} /></span>
            <div>
              <h3><bdi>{project.name}</bdi></h3>
              <small>{duration(project.duration_ms)} · {project.width} × {project.height}</small>
            </div>
          </div>
          <small>创建于 {createdAt(project.created_at)}</small>
          <div class="row bottom">
            <span class="chip" class:warn={project.missing_source}>{project.missing_source ? '找不到源文件' : '本地项目'}</span>
            <a class="link" href={link(project.id)} aria-label={`打开项目：${project.name}`}>打开项目 <Icon name="arrow" size={16} /></a>
          </div>
          {#if project.missing_source}
            <small>暂不支持重新定位。请将原视频放回原路径后刷新。</small>
          {/if}
        </article>
      {/each}
    </div>
  {/if}
</section>

<section aria-labelledby="guide">
  <div class="section-head"><h2 id="guide">快捷开始</h2></div>
  <div class="three-cols">
    {#if !empty}
      <button class="card row shortcut" onclick={onimport} disabled={importing || !!importBlock}>
        <span class="icon-tile"><Icon name="plus" /></span>
        <span><strong>导入视频</strong><small>从本机选择拍摄好的口播素材</small></span>
      </button>
    {:else}
      <div class="card row shortcut">
        <span class="icon-tile"><Icon name="video" /></span>
        <span><strong>准备视频</strong><small>限 30–60 秒，H.264 视频、AAC 音频</small></span>
      </div>
    {/if}
    <div class="card row shortcut">
      <span class="icon-tile"><Icon name="spark" /></span>
      <span><strong>获取剪辑建议</strong><small>在工作台配置 AI 并授权分析，审阅建议后再确认制作。</small></span>
    </div>
    <div class="card row shortcut">
      <span class="icon-tile"><Icon name="activity" /></span>
      <span><strong>查看制作进度</strong><small>打开项目，点击「查看最近任务」跟进进度。</small></span>
    </div>
  </div>
</section>

<style>
  .hero {
    display: flex; align-items: center; justify-content: space-between; gap: 20px; min-height: 174px;
    padding: 12px 38px; border-radius: 19px;
    background: radial-gradient(circle at 83% 50%, #bac5ff, #e8e9ff 23%, transparent 53%), linear-gradient(120deg, #eae6ff, #f5f4ff 65%);
  }
  .hero h2 { font-size: 22px; margin: 8px 0 4px; }
  .hero p { margin-bottom: 14px; color: #535873; }
  .hero > svg { filter: drop-shadow(0 14px 16px #6366a340); margin-right: 5%; }
  h2 span { color: var(--muted); font-weight: 400; }
  .empty { padding: 32px 20px; text-align: center; }
  .project { display: flex; flex-direction: column; gap: 14px; padding: 20px; }
  .bottom { margin-top: auto; justify-content: space-between; flex-wrap: wrap; }
  .shortcut { padding: 18px; text-align: left; font-size: 13px; }
  .shortcut small { display: block; margin-top: 3px; }
  .shortcut:hover:enabled, .project:focus-within { border-color: var(--primary); }
  .icon-tile { width: 43px; height: 43px; }
  @container workspace (width < 700px) {
    .hero { padding: 20px; background: #eae6ff; }
    .hero > svg { display: none; }
  }
</style>
