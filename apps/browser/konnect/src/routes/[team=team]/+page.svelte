<!--
  The Home tab. At a desk's width Home's list is the sidebar, so with nothing open the pane beside
  it says so, and never lists everything twice.
-->
<script lang="ts">
  import { wordmarkSvg } from '@konjir/brand';
  import { desk } from '#lib/desk.svelte.ts';
  import Home from '#lib/Home.svelte';

  let { data } = $props();
  const mark = wordmarkSvg({ height: 56, label: 'Konjir' });
</script>

<svelte:head><title>{data.team} · konnect</title></svelte:head>

{#if desk.current}
  <div class="empty" data-testid="nothing-open">
    <!-- The brand's own SVG, built from constants. -->
    {@html mark}
    <p>Choose a conversation on the left.</p>
  </div>
{:else}
  <Home team={data.team} />
{/if}

<style>
  .empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; height: 100%; padding: 24px; box-sizing: border-box; }
  p { margin: 0; color: var(--ink-muted); font-size: var(--fs-md); }
</style>
