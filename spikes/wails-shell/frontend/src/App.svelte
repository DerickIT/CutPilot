<script lang="ts">
  import {onMount} from 'svelte';
  import {Events} from '@wailsio/runtime';
  import {GreetService} from '../bindings/changeme';
  import {Time} from '../bindings/events';

  let name = $state('');
  let clock = $state('Waiting for Go event');
  let reply = $state('');

  onMount(() => Events.On(Time, event => { clock = event.data; }));

  async function greet() {
    reply = '';
    try {
      reply = await GreetService.Greet(name);
    } catch (error) {
      reply = String(error);
    }
  }
</script>

<main>
  <h1>Wails 3 · Svelte 5</h1>
  <label>Name <input class="input" bind:value={name} /></label>
  <button class="btn" onclick={greet}>Greet</button>
  <p>Go reply: <output>{reply}</output></p>
  <p>Go event: <time>{clock}</time></p>
</main>

<style>
  :global(body) { background: #fff; color: #191b2e; }
  main { margin: 3rem; font: 1rem system-ui; }
  input, button { font: inherit; padding: .4rem; }
</style>
