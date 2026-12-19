<script lang="ts">
  import { Dialog } from 'bits-ui';
  import { PanelsTopLeft } from '@lucide/svelte';

  let draft = $state('');
</script>

<section class="card">
  <h1>组件验证</h1>
  <label for="draft">本地输入</label>
  <input id="draft" bind:value={draft} />
  <div class="actions">
    <button type="button" onclick={() => draft = ''} disabled={!draft}>清空输入</button>
    <Dialog.Root>
      <Dialog.Trigger class="primary">
        <PanelsTopLeft size={18} aria-hidden="true" />打开弹窗
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay class="overlay" />
        <Dialog.Content class="modal">
          <Dialog.Title>键盘与焦点验证</Dialog.Title>
          <Dialog.Description>按 Tab 切换焦点，按 Esc 返回输入区。</Dialog.Description>
          <Dialog.Close class="primary">关闭</Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </div>
</section>
