<script lang="ts">
  import Head from '#lib/Head.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const c = $derived(data.content);
</script>

<Head title={c.title} description={c.description} url={c.url} og={c.og} />

<!-- The page's <main>, from its source: written by the site's authors, checked by site-sources.ts. -->
{@html c.main}
