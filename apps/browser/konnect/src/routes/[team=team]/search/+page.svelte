<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { teamHref } from '#lib/routes.ts';

  let { data } = $props();
  const q = $derived(page.url.searchParams.get('q') ?? '');
  let typed = $state('');
  $effect.pre(() => { typed = q; });
</script>

<svelte:head><title>Search · {data.team} · konnect</title></svelte:head>
<h1>Search</h1>
<form onsubmit={(e) => { e.preventDefault(); goto(teamHref(data.team, 'search', typed ? { q: typed } : {}), { replace: true, reset: false }); }}>
  <input name="q" bind:value={typed} aria-label="Search" />
  <button type="submit">Search</button>
</form>
{#if q}<p data-testid="searched">Results for “{q}”</p>{/if}
