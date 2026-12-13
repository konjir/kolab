<script lang="ts" module>
  /** A link in the header's menu; a link to the page shown is marked as the current page. */
  export interface HeaderLink { href: string; text: string; accent?: boolean }
  /** A product in the switcher, by its name and where it leads. */
  export interface HeaderProduct { name: string; href: string }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { wordmarkSvg } from '@konjir/brand';
  import ThemeSwitch from './ThemeSwitch.svelte';

  interface Props {
    /** The product this page is part of, marked in the switcher: konnect, Kolab, or none for the site's own pages. */
    product?: string;
    /** The products the switcher offers. Without them, it shows `product` alone. */
    products?: HeaderProduct[];
    /** The path of the page shown, so its link says it is the current page. */
    path?: string | null;
    /** The section's own links, in the menu. */
    links?: HeaderLink[];
    /** Where the wordmark leads. */
    home?: string;
    /** More of the menu's links, after `links`. */
    children?: Snippet;
    /** What follows the theme switch at the menu's end (a sign-in, say). */
    end?: Snippet;
  }
  let { product, products = [], path = null, links = [], home = '/', children, end }: Props = $props();

  const mark = wordmarkSvg({ height: 40, label: 'Konjir' });
  // One link at most says "page": a section link to the page shown, else the product's own.
  const linked = $derived(links.some((l) => l.href === path));
  const shown = $derived(products.length ? products : product ? [{ name: product, href: home }] : []);
</script>

<!--
  The header every app and every page of the site shares: the wordmark, leading home; the product
  switcher, the current product marked; and a menu holding the section's links, the theme switch
  and whatever the page adds at its end. The menu is a <details>, so it opens and closes, and says
  so, with no script: from 1200px wide its links sit in the header's one row and its summary is
  hidden; below that the row is the wordmark, the switcher and the menu button, and the menu opens
  in a panel beneath it. A page that doesn't hydrate runs header.js to keep it open on a wide screen
  and close it on Escape, a click outside it or a link followed.
-->
<header class="kj-header">
  <nav aria-label="Main" class="hd">
    <div class="hd-brand">
      <a class="kj-home" href={home} aria-label="Konjir home" aria-current={path === home ? 'page' : undefined}>
        <!-- The brand's own SVG, built from constants: no input of anyone's reaches it. -->
        {@html mark}
      </a>
      {#if shown.length}
        <div role="group" aria-label="Products" class="products">
          {#each shown as p (p.href)}
            {@const here = p.name === product}
            <a
              href={p.href}
              class={['product', here && 'kj-product']}
              aria-current={here ? (p.href === path && !linked ? 'page' : 'true') : undefined}>{p.name}</a
            >
          {/each}
        </div>
      {/if}
    </div>
    <details class="menu" data-menu="">
      <summary class="kb line">
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path class="menu-bars" d="M3 5.5H17M3 10H17M3 14.5H17"></path><path class="menu-x" d="M5 5L15 15M15 5L5 15"></path></svg>
        <span class="menu-label">Menu</span>
      </summary>
      <div class="menu-panel">
        <div class="menu-links">
          {#each links as l (l.href)}
            <a href={l.href} class={[l.accent && 'accent', l.href === path && 'current']} aria-current={l.href === path ? 'page' : undefined}>{l.text}</a>
          {/each}
          {@render children?.()}
        </div>
        <div class="menu-end">
          <ThemeSwitch />
          {@render end?.()}
        </div>
      </div>
    </details>
  </nav>
</header>

<style>
  .kj-header { border-bottom: 1px solid var(--line); font-family: var(--font-sans); }
  .hd { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; max-width: 1200px; margin: 0 auto; padding: 16px clamp(16px, 4vw, 48px); box-sizing: border-box; }
  .hd-brand { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 14px; min-width: 0; }
  .kj-home { display: flex; align-items: center; }
  .products { display: inline-flex; align-items: center; box-sizing: border-box; height: 44px; padding: 0 4px; gap: 2px; border: 1px solid var(--line-strong); border-radius: 22px 6.16px 17.6px 22px; white-space: nowrap; font-size: 15px; }
  .product { display: inline-flex; align-items: center; height: 34px; padding: 0 10px; border-radius: 999px; }
  .product.kj-product { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
  .menu-links .accent { color: var(--accent); font-weight: 600; }
  .menu-links .current { font-weight: 600; }

  .menu > summary { list-style: none; gap: 8px; padding: 0 16px 0 14px; font-size: 15px; font-weight: 500; color: var(--ink); }
  .menu > summary::-webkit-details-marker { display: none; }
  .menu[open] > summary .menu-bars, .menu:not([open]) > summary .menu-x { display: none; }
  .menu-panel, .menu-end { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; }
  .menu-links { display: flex; flex-wrap: wrap; gap: 4px 20px; font-size: 15px; }
  @media (min-width: 1200px) {
    .menu { --menu: wide; flex: 1 1 auto; min-width: 0; }
    .menu > summary { display: none; }
    .menu-links { flex: 1 1 auto; }
    .menu::details-content { content-visibility: visible; }
  }
  @supports not selector(::details-content) {
    @media (min-width: 1200px) { .menu:not([open]) > summary { display: inline-flex; } }
  }
  @media not all and (min-width: 1200px) {
    .menu { --menu: narrow; margin-left: auto; }
    .menu[open] > summary { --kb-line: var(--ink-muted); }
    .menu-panel { position: absolute; z-index: 10; top: calc(100% - 8px); right: clamp(16px, 4vw, 48px); box-sizing: border-box; width: min(340px, calc(100% - 2 * clamp(16px, 4vw, 48px))); flex-direction: column; align-items: stretch; gap: 16px; padding: 8px 20px 20px; background: var(--surface-raised); border: 1px solid var(--line-strong); border-radius: 12px; box-shadow: 0 16px 40px rgba(0, 0, 0, 0.32); }
    .menu-links { flex-direction: column; gap: 0; }
    .menu-links:empty { display: none; }
    .menu-links :global(a) { display: flex; align-items: center; min-height: 44px; border-bottom: 1px solid var(--line); }
    .menu-links :global(a:last-child) { border-bottom: 0; }
    .menu-end :global(.kb.fill) { flex: 1 1 100%; }
  }
  @media not all and (min-width: 440px) {
    .menu > summary { width: 44px; padding: 0; }
    .menu-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
  @media not all and (min-width: 380px) {
    .hd { gap: 12px; }
    .hd-brand { gap: 8px; }
    .kj-home :global(svg) { width: 70px; height: 32px; }
  }
</style>
