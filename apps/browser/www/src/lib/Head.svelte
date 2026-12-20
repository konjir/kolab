<script lang="ts">
  interface Props {
    title: string;
    description: string;
    /** The page's canonical URL; without one the page is noindex (the 404 page). */
    url?: string;
    og?: { url: string; alt: string };
  }
  let { title, description, url, og }: Props = $props();
</script>

<!-- A page's title, description, canonical URL, and Open Graph and Twitter tags, as deploy/site/build.mjs wrote them. -->
<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  {#if url && og}
    <link rel="canonical" href={url} />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Konjir" />
    <meta property="og:title" content={title} />
    <meta property="og:description" content={description} />
    <meta property="og:url" content={url} />
    <meta property="og:image" content={og.url} />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content={og.alt} />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content={title} />
    <meta name="twitter:description" content={description} />
    <meta name="twitter:image" content={og.url} />
  {:else}
    <meta name="robots" content="noindex" />
  {/if}
</svelte:head>
