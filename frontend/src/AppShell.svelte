<script lang="ts">
  import type { Snippet } from 'svelte'
  import Icon from './Icon.svelte'

  let { page, projectLink, runLink, status, tone, children }: {
    page: 'home' | 'project' | 'run' | 'runtime' | 'ai'
    projectLink?: string
    runLink?: string
    status: string
    tone: string
    children: Snippet
  } = $props()

  const titles = { home: '项目首页', project: '项目工作台', run: '执行与结果', ai: 'AI 模型配置', runtime: '运行环境与存储' }
</script>

<svelte:head><title>{titles[page]} · CutPilot</title></svelte:head>

<div class="shell">
  <aside>
    <div class="brand" aria-label="CutPilot"><span class="mark"></span><span>CutPilot</span></div>
    <nav aria-label="主导航">
      <h2>创作空间</h2>
      <a href="#/" aria-label="项目首页" title="项目首页" aria-current={page === 'home' ? 'page' : undefined}>
        <Icon name="home" /><span>项目首页</span>
      </a>
      {#if projectLink}
        <a href={projectLink} aria-label="创作工作台" title="创作工作台" aria-current={page === 'project' ? 'page' : undefined}>
          <Icon name="spark" /><span>创作工作台</span>
        </a>
      {:else}
        <button disabled title="请先打开项目"><Icon name="spark" /><span>创作工作台</span><small>先选项目</small></button>
      {/if}
      {#if runLink}
        <a href={runLink} aria-label="执行与结果" title="执行与结果" aria-current={page === 'run' ? 'page' : undefined}>
          <Icon name="activity" /><span>执行与结果</span>
        </a>
      {:else}
        <button disabled title="请先打开项目中的制作任务"><Icon name="activity" /><span>执行与结果</span><small>先选任务</small></button>
      {/if}
      <h2>偏好设置</h2>
      <a href="#/settings/ai" title="AI 模型配置" aria-label="AI 模型配置" aria-current={page === 'ai' ? 'page' : undefined}>
        <Icon name="cloud" /><span>AI 模型配置</span>
      </a>
      <a href="#/settings/runtime" title="运行环境" aria-label="运行环境" aria-current={page === 'runtime' ? 'page' : undefined}>
        <Icon name="settings" /><span>运行环境</span>
      </a>
      <button disabled title="首次启动检查尚未接入"><Icon name="shield" /><span>首次启动检查</span><small>暂未接入</small></button>
    </nav>
    <footer>
      <div class="avatar" aria-hidden="true">C</div>
      <div><strong>本地工作空间</strong><br /><small>CutPilot Alpha</small></div>
    </footer>
  </aside>
  <div class="body">
    <header>
      <div><span>工作空间 &nbsp;/&nbsp; </span><strong>{titles[page]}</strong></div>
      <a href="#/settings/runtime" class="row" title="查看运行环境">
        <span class="chip {tone}" aria-live="polite">{status}</span><Icon name="settings" />
      </a>
    </header>
    <main tabindex="-1" aria-label={titles[page]}>
      <div class="workspace">{@render children()}</div>
    </main>
  </div>
</div>

<style>
  .shell { display: grid; grid-template-columns: var(--sidebar) minmax(0, 1fr); height: 100dvh; }
  aside {
    background: linear-gradient(177deg, white, #f8f8ff); border-right: 1px solid var(--border);
    padding: 31px 17px 22px; display: flex; flex-direction: column; overflow-y: auto; min-height: 0;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-size: 22px; font-weight: 760; letter-spacing: -.7px; padding: 0 14px 37px; }
  .mark {
    width: 35px; height: 35px; border-radius: var(--control); box-shadow: 0 6px 16px #7963e94a;
    background: linear-gradient(140deg, #468cff, #7854e9 68%, #bc7ffd); display: grid; place-items: center;
  }
  .mark::after { content: ''; border: 9px solid transparent; border-right: 0; border-left: 15px solid white; margin-left: 3px; }
  nav { display: grid; gap: 5px; padding-bottom: 24px; }
  nav h2 { color: var(--muted); letter-spacing: 1.5px; font-size: 11px; padding: 11px 14px; }
  nav h2:not(:first-child) { margin-top: 24px; }
  nav a, nav button {
    display: flex; align-items: center; gap: 13px; padding: 10px 12px 10px 16px; min-height: 43px;
    border-radius: var(--control); font-size: 13px; font-weight: 550; color: var(--muted);
  }
  nav a:hover { text-decoration: none; background: var(--subtle); }
  nav a[aria-current] { background: var(--tint); font-weight: 700; color: var(--accent); }
  nav small { margin-left: auto; font-size: 11px; font-weight: 400; }
  footer { margin-top: auto; border-top: 1px solid var(--border); padding: 26px 9px 4px; font-size: 12px; display: flex; gap: 10px; align-items: center; }
  .avatar { background: linear-gradient(135deg, #ffe0c9, #eab4a7); width: 33px; height: 33px; border-radius: 50%; display: grid; place-items: center; color: #893d30; font-size: 16px; font-weight: 800; }
  .body { display: grid; grid-template-rows: auto minmax(0, 1fr); min-height: 0; }
  header { min-height: var(--topbar); padding: 8px 36px; gap: 8px; background: #ffffffab; border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: var(--muted); }
  header strong { color: var(--ink); }
  header a { color: var(--muted); }
  header .chip::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  main { overflow: auto; padding: 31px 40px 36px; }
  .workspace { container: workspace / inline-size; max-width: 1360px; margin: auto; }
  @media (max-width: 1024px) {
    .shell { grid-template-columns: 72px minmax(0, 1fr); }
    aside { padding: 20px 10px; }
    .brand, footer, nav a, nav button { justify-content: center; padding-inline: 0; }
    .brand span + span, nav h2, nav span, nav small, footer div + div { display: none; }
    nav button { display: none; }
    main { padding: 24px; }
    header { padding-inline: 24px; }
  }
  @media (max-width: 580px) {
    .shell { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; }
    aside { grid-row: 2; padding: 6px; border-top: 1px solid var(--border); }
    .brand, footer, header div span { display: none; }
    nav { padding: 0; grid-auto-flow: column; grid-auto-columns: 1fr; }
    nav a { gap: 5px; font-size: 12px; }
    nav span { display: inline; }
    main, header { padding-inline: 16px; }
  }
</style>
