<script lang="ts">
  import type { RuntimeItem } from '../bridge'
  import Icon from './Icon.svelte'

  let { components, checking, runtimeError, checkRuntime }: {
    components: RuntimeItem[]
    checking: boolean
    runtimeError: string
    checkRuntime: () => void
  } = $props()
</script>

<div class="page-head">
  <div>
    <div class="kicker">SYSTEM &amp; STORAGE</div>
    <h1>运行环境与存储</h1>
    <p>查看本机组件的检测结果。当前版本暂不支持导出诊断报告。</p>
  </div>
  <button class="button" disabled>导出诊断报告</button>
</div>

<div class="two-cols">
  <section class="card panel">
    <div class="section-head">
      <h2>本地运行组件</h2>
      <button class="button outline" onclick={checkRuntime} disabled={checking}>
        <Icon name="refresh" size={15} />{checking ? '检查中…' : '重新检查'}
      </button>
    </div>
    {#if checking}
      <p role="status">正在检测本机组件…</p>
    {:else if runtimeError}
      <p role="alert" class="notice error">环境检测失败：{runtimeError}</p>
    {:else if !components.length}
      <p>没有收到组件信息。请重新检查。</p>
    {:else}
      <ul>
        {#each components as item}
          <li>
            <strong>{item.name}</strong>
            <span class="detail">{item.detail || '未提供详情'}</span>
            <span class="chip" class:good={item.available} class:warn={!item.available}>
              {#if item.available}<Icon name="check" size={14} />可用{:else}不可用{/if}
            </span>
          </li>
        {/each}
      </ul>
      {#if components.some(item => !item.available)}
        <p class="notice warn">部分组件不可用。请根据检测信息检查本地文件，修复后重新检查。</p>
      {/if}
    {/if}
  </section>
  <div class="stack">
    <section class="card panel stack">
      <h2 class="row"><span class="icon-tile"><Icon name="folder" /></span>项目存储</h2>
      <div class="row storage">
        <div><h3>项目默认目录</h3><p>暂未接入目录查询和修改。</p></div>
        <button class="button" disabled>浏览</button>
      </div>
      <div class="row storage">
        <div><h3>缓存使用情况</h3><p>暂未接入用量统计和安全清理。</p></div>
        <button class="button" disabled>清理可重建缓存</button>
      </div>
    </section>
    <section class="card panel stack">
      <h2 class="row"><span class="icon-tile"><Icon name="shield" /></span>本地优先与数据安全</h2>
      <div><h3>原始素材保留在本机</h3><p>导入时只在本机检查视频，不上传原始文件。</p></div>
      <div><h3>中断恢复</h3><p>已批准的本地制作中断后，可在任务页手动继续。打开项目不会自动重发语音识别或模型请求。</p></div>
    </section>
  </div>
</div>

<style>
  ul { list-style: none; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto; gap: 16px; align-items: center; font-size: 13px; padding: 15px 0; border-bottom: 1px solid var(--border); }
  .detail { color: var(--muted); font-size: 12px; }
  .storage { justify-content: space-between; flex-wrap: wrap; }
  .storage + .storage { padding-top: 18px; border-top: 1px solid var(--border); }
  .notice { margin-top: 16px; }
  @container workspace (width < 570px) {
    li { grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
    .detail { grid-area: 2 / 1 / auto / -1; }
  }
</style>
