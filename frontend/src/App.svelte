<script lang="ts">
  import { applyTheme, readTheme, saveTheme, type Theme } from './theme'
  import WorkbenchHeader from './components/WorkbenchHeader.svelte'
  import WorkflowSteps, { type WorkflowStep } from './components/WorkflowSteps.svelte'
  import PreparationPanel from './components/PreparationPanel.svelte'
  import { unavailableProjectApi, type ProjectApi, type SaveStatus } from './project-api'

  let { projectApi = unavailableProjectApi, registerCloseGuard }: {
    projectApi?: ProjectApi
    registerCloseGuard?: (waitForStartedSave: () => Promise<void>) => () => void
  } = $props()
  let theme = $state<Theme>(readTheme())
  let saveStatus = $state<SaveStatus>('loading')
  $effect(() => applyTheme(theme))
  const steps: WorkflowStep[] = [
    { id: 'prepare', label: '准备素材', state: 'current', detail: '当前步骤' },
    { id: 'align', label: '口播对齐', state: 'upcoming', detail: '待接入' },
    { id: 'review', label: '校对内容', state: 'upcoming', detail: '待接入' },
    { id: 'visuals', label: '生成视觉', state: 'upcoming', detail: '待接入' },
    { id: 'export', label: '预览导出', state: 'upcoming', detail: '待接入' },
  ]

  function toggleTheme() {
    theme = theme === 'dark' ? 'light' : 'dark'
    saveTheme(theme)
  }
</script>

<svelte:head>
  <title>CutPilot · 口播创作工作台</title>
  <meta name="theme-color" content={theme === 'light' ? '#f5f7fb' : '#101724'} />
</svelte:head>

<div class="app-shell">
  <WorkbenchHeader {theme} {saveStatus} onToggle={toggleTheme} />
  <main id="main" class="main-content">
    <div class="workspace-title">
      <div><p class="eyebrow">从文稿到讲解视频</p><h1 id="page-title">让讲解更清楚</h1></div>
      <p class="intro-copy">按步骤完成素材、对齐、视觉和导出；现在先准备你的文稿与口播视频。</p>
    </div>
    <WorkflowSteps {steps} />
    <section class="stage-heading" aria-labelledby="stage-title">
      <div><span class="step-label">第 1 步 · 准备素材</span><h2 id="stage-title">先加入你已经准备好的内容</h2></div>
      <span class="local-badge">本地自动保存项目</span>
    </section>
    <PreparationPanel api={projectApi} {registerCloseGuard} onStatusChange={(status) => { saveStatus = status }} />
  </main>
  <footer class="app-footer"><span>CutPilot <span class="footer-separator">/</span> 准备素材</span><span>项目内容保存在本机；下一步功能尚未接入</span></footer>
</div>
