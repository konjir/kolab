<script lang="ts">
  import '@konjir/browser-ui/brand.css';
  import '@konjir/browser-ui/base.css';
  import '#fonts/fonts.css';
  import '../app.css';
  import '../article.css';
  import '#site-sources.css';
  import headerJs from '@konjir/browser-ui/header.js?url';
  import { page } from '$app/state';
  import Shell from '#lib/Shell.svelte';
  import type { ShellProps } from '#lib/content.ts';

  let { children } = $props();
  // Each page's load says what its shell holds: its section, path, header links and footer.
  const shell = $derived(page.data.shell as ShellProps);
</script>

<svelte:head>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <!-- In the <head>, not deferred, so the stored theme is set before the body paints. -->
  <script src={headerJs}></script>
</svelte:head>

<!-- Here rather than in each page, so its styles are in the one style sheet every page loads. -->
<Shell {...shell}>
  {@render children()}
</Shell>
