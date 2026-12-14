<script lang="ts">
  import type { Theme } from '../theme'
  let { theme, onToggle }: { theme: Theme; onToggle: () => void } = $props()
</script>

<header class="topbar">
  <a class="brand" href="#main" aria-label="CutPilot 首页">
    <span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>
    <span class="brand-copy"><strong>CutPilot</strong><small>口播创作工作台</small></span>
  </a>
  <div class="topbar-actions">
    <span class="topbar-status"><span class="status-dot" aria-hidden="true"></span>未保存 · 仅本页草稿</span>
    <button class="secondary-button theme-toggle" type="button" onclick={onToggle} aria-label={theme === 'dark' ? '切换到日间模式' : '切换到夜间模式'}><span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>{theme === 'dark' ? '日间' : '夜间'}</button>
  </div>
</header>
