<script lang="ts">
  export type WorkflowStep = {
    id: string
    label: string
    state: 'current' | 'upcoming'
    detail: string
  }

  let { steps }: { steps: WorkflowStep[] } = $props()
</script>

<nav class="workflow-nav" aria-label="创作流程">
  <ol class="workflow-steps">
    {#each steps as step, index (step.id)}
      <li class:current={step.state === 'current'} aria-current={step.state === 'current' ? 'step' : undefined}>
        <span class="step-number" aria-hidden="true">{step.state === 'current' ? index + 1 : '·'}</span>
        <span class="step-copy"><strong>{step.label}</strong><small>{step.detail}</small></span>
      </li>
    {/each}
  </ol>
</nav>
