<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { listProjects, runtimeStatus, type Project, type RuntimeItem } from '../bridge'
  import { errorMessage } from './format'
  import AppShell from './AppShell.svelte'
  import Home from './Home.svelte'
  import ImportDialog from './ImportDialog.svelte'
  import Workbench from './Workbench.svelte'
  import Runtime from './Runtime.svelte'
  import AISettings from './AISettings.svelte'
  import RunPage from './RunPage.svelte'

  const link = (id: string) => `#/project/${encodeURIComponent(id)}`
  let route = $state(location.hash || '#/')
  let runRoute = $derived(/^(#\/project\/[^/]+)\/run\/([A-Za-z0-9_-]+)$/.exec(route))
  let page = $derived<'home' | 'project' | 'run' | 'runtime' | 'ai'>(
    route === '#/settings/runtime' ? 'runtime' : route === '#/settings/ai' ? 'ai' :
    runRoute ? 'run' : route.startsWith('#/project/') ? 'project' : 'home'
  )
  let projects = $state<Project[]>([])
  let current = $derived(projects.find(p => link(p.id) === (runRoute?.[1] ?? route)))
  let lastProject = $state('')
  let lastRun = $state<{ projectID: string; href: string }>()
  let projectLink = $derived(projects.some(p => p.id === lastProject) ? link(lastProject) : undefined)
  let runLink = $derived(projectLink && lastRun?.projectID === lastProject ? lastRun.href : undefined)

  function rememberRoute() {
    if (!current) return
    lastProject = current.id
    if (runRoute) lastRun = { projectID: current.id, href: route }
  }
  let loading = $state(true)
  let loadError = $state('')
  let importDialog!: ImportDialog
  let importing = $state(false)
  let notice = $state('')
  let request = 0

  let components = $state<RuntimeItem[]>([])
  let checking = $state(false)
  let runtimeError = $state('')
  let missingImport = $derived(['SQLite', 'ffprobe'].filter(name => !components.some(c => c.name === name && c.available)))
  let importBlock = $derived(checking ? '正在检查导入组件…' : runtimeError ||
    (missingImport.length ? `${missingImport.join('、')} 不可用，暂时无法导入。` : ''))
  let count = $derived(components.filter(item => item.available).length)
  let status = $derived(checking ? '正在检测本机组件' : runtimeError ? '环境检测失败' :
    components.length ? `本机组件 ${count} / ${components.length} 可用` : '暂无组件信息')
  let tone = $derived(checking ? '' : components.length && count === components.length && !runtimeError ? 'good' : 'warn')

  async function refreshProjects() {
    const id = ++request
    loading = true
    loadError = ''
    try {
      const result = await listProjects()
      // A successful import can supersede an older list request.
      if (id !== request) return
      projects = result ?? []
      rememberRoute()
    } catch (error) {
      if (id === request) loadError = errorMessage(error)
    } finally {
      if (id === request) loading = false
    }
  }

  async function checkRuntime() {
    if (checking) return
    checking = true
    runtimeError = ''
    components = []
    try {
      components = (await runtimeStatus()) ?? []
    } catch (error) {
      runtimeError = errorMessage(error)
    } finally {
      checking = false
    }
  }

  function created(project: Project, open: boolean) {
    ++request
    loading = false
    loadError = ''
    projects = [project, ...projects.filter(p => p.id !== project.id)]
    lastProject = project.id
    if (open) location.hash = link(project.id)
    else notice = `项目「${project.name}」已创建，可从项目首页打开。`
  }

  async function navigate() {
    route = location.hash || '#/'
    rememberRoute()
    if (page === 'home') void refreshProjects()
    await tick()
    const main = document.querySelector('main')
    main?.scrollTo(0, 0)
    main?.focus({ preventScroll: true })
  }

  onMount(() => {
    void refreshProjects()
    void checkRuntime()
  })
</script>

<svelte:window onhashchange={navigate} />

<AppShell {page} {projectLink} {runLink} {status} {tone}>
  {#if importing || notice}
    <div class="notice row" role="status">
      {importing ? '正在本机创建项目，请稍候…' : notice}
      {#if !importing}<button class="link" onclick={() => notice = ''}>关闭提示</button>{/if}
    </div>
  {/if}
  {#key route}
    <div class="page">
      {#if page === 'runtime'}
        <Runtime {components} {checking} {runtimeError} {checkRuntime} />
      {:else if page === 'ai'}
        <AISettings />
      {:else if page === 'project' || page === 'run'}
        {#if loading}
          <p role="status">正在读取项目…</p>
        {:else if current && runRoute}
          <RunPage project={current} runID={runRoute[2]} />
        {:else if current}
          <Workbench project={current} />
        {:else}
          <section class="card panel stack">
            <h1>无法打开项目</h1>
            <p role="alert">{loadError || '本地列表中没有这个项目，请确认项目仍在当前工作空间。'}</p>
            <div class="row"><a href="#/">返回项目首页</a><button class="button" onclick={refreshProjects}>重新读取</button></div>
          </section>
        {/if}
      {:else}
        <Home {projects} {link} {loading} {loadError} {refreshProjects} {importing} {importBlock}
          onimport={() => { notice = ''; importDialog.open() }} />
      {/if}
    </div>
  {/key}
</AppShell>

<ImportDialog bind:this={importDialog} bind:importing {created} onerror={message => notice = message} />

<style>
  .notice { margin-bottom: 16px; justify-content: space-between; }
</style>
