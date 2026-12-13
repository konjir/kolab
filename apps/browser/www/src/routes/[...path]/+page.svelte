<script lang="ts">
  import demoJs from '#lib/demo.js?url';
  import Head from '#lib/Head.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const c = $derived(data.content);
</script>

<Head title={c.title} description={c.description} url={c.url} og={c.og} />
<svelte:head>
  {#if c.demo}<script src={demoJs} defer></script>{/if}
</svelte:head>

<!-- The page's <main>, from its source: written by the site's authors, checked by site-sources.ts. -->
{@html c.main}
