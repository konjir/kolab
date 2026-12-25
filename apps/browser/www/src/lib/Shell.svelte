<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Header, type HeaderLink } from '@konjir/browser-ui';
  import Footer from './Footer.svelte';
  import { PRODUCTS } from './pages.ts';

  interface Props {
    section: string;
    /** The page's path, or null for the 404 page. */
    path: string | null;
    links: HeaderLink[];
    /** The section's own footer, HTML from its source, or null for the shared one. */
    footer: string | null;
    children?: Snippet;
  }
  let { section, path, links, footer, children }: Props = $props();
  const product = $derived(PRODUCTS.find((p) => p.section === section)?.name);
</script>

<!-- Every page: the root that holds the theme's rules, the shared header, the page, its section's footer. -->
<div class="kj">
  <Header {product} products={PRODUCTS} {path} {links} />

  {@render children?.()}

  {#if footer}
    <!-- The section's footer, from its footer.html. -->
    {@html footer}
  {:else}
    <Footer />
  {/if}
</div>

<style>
  .kj { background: var(--surface); color: var(--ink); font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; font-size: 16px; line-height: 26px; min-width: 0; }
</style>
