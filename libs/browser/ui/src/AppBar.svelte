<script lang="ts">
  import type { Snippet } from 'svelte';
  import { wordmarkSvg } from '@konjir/brand';
  import ThemeSwitch from './ThemeSwitch.svelte';
  import type { HeaderProduct } from './Header.svelte';

  interface Props {
    /** The product this app is, marked in the switcher. */
    product: string;
    /** The products the switcher offers, this one among them; without them, it shows `product` alone. */
    products?: HeaderProduct[];
    /** Where the wordmark leads. */
    home?: string;
    /** What follows the wordmark and the switcher, on the bar's left (a picker, say). */
    children?: Snippet;
    /** What sits on the right, before the theme switch (who is signed in, say). */
    end?: Snippet;
    /** What follows the theme switch, at the bar's end (sign out, say). */
    after?: Snippet;
  }
  let { product, products = [], home = '/', children, end, after }: Props = $props();

  const mark = wordmarkSvg({ height: 30, label: 'Konjir' });
  const shown = $derived(products.length ? products : [{ name: product, href: home }]);
</script>

<!--
  An app's bar (Kolab's web interface's, as apps/web drew it): sticky on a wide screen, scrolling
  away on a phone; the wordmark leading home, the product switcher, what the app puts on the left
  and right, the theme switch, and the horizon's five bands beneath. The site's pages use Header.
-->
<header class="kj-bar">
  <div class="kj-bar-in">
    <a class="kj-bar-brand" href={home} aria-label="Konjir, home">
      <!-- The brand's own SVG, built from constants: no input of anyone's reaches it. -->
      {@html mark}
    </a>
    <div role="group" aria-label="Products" class="kj-bar-products">
      {#each shown as p (p.href)}
        {@const here = p.name === product}
        <a href={p.href} class={['kj-bar-product', here && 'kj-product']} aria-current={here ? 'true' : undefined} data-testid={here ? undefined : `to-${p.name.toLowerCase()}`}>{p.name}</a>
      {/each}
    </div>
    {@render children?.()}
    <span class="kj-bar-spacer"></span>
    {@render end?.()}
    <ThemeSwitch />
    {@render after?.()}
  </div>
  <div class="kj-bar-horizon" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
</header>

<style>
  .kj-bar { position: sticky; top: env(safe-area-inset-top, 0px); z-index: 10; background: var(--surface); border-bottom: 1px solid var(--line); font-family: var(--font-sans); }
  .kj-bar-in { position: relative; display: flex; align-items: center; gap: 16px; flex-wrap: wrap; padding: 10px 20px; max-width: 1240px; margin: 0 auto; box-sizing: border-box; }
  .kj-bar-brand { display: flex; align-items: center; color: var(--ink); text-decoration: none; }
  .kj-bar-brand :global(svg) { height: 30px; width: auto; display: block; }
  .kj-bar-products { display: inline-flex; align-items: center; box-sizing: border-box; height: 36px; padding: 0 3px; gap: 2px; border: 1px solid var(--line-strong); border-radius: 18px 5px 14.4px 18px; white-space: nowrap; font-size: 13px; }
  .kj-bar-product { display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border-radius: 999px; color: var(--ink-muted); text-decoration: none; }
  .kj-bar-product:hover { color: var(--ink); }
  .kj-bar-product.kj-product { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
  .kj-bar-spacer { flex: 1; }
  /* The shared theme switch, at the bar's height. */
  .kj-bar-in :global(.kj-theme.kj-theme) { --kb-h: 36px; padding: 0 3px; }
  .kj-bar-in :global(.kj-theme .tt) { width: 30px; height: 30px; }
  .kj-bar-in :global(.kj-theme svg) { width: 20px; height: 20px; }
  .kj-bar-horizon { display: grid; grid-template-rows: 3px 2px 1px 2px 3px; }
  .kj-bar-horizon i { display: block; }
  .kj-bar-horizon i:nth-child(1) { background: var(--sky-zenith); }
  .kj-bar-horizon i:nth-child(2) { background: var(--sky-veil); }
  .kj-bar-horizon i:nth-child(3) { background: var(--sky-glow); }
  .kj-bar-horizon i:nth-child(4) { background: var(--sky-horizon); }
  .kj-bar-horizon i:nth-child(5) { background: var(--sky-field); }
  @media (max-width: 860px) {
    /* The bar scrolls away on a phone, so it never takes a fifth of the screen. */
    .kj-bar { position: static; }
    .kj-bar-in { padding: 8px 16px; gap: 8px 12px; }
  }
  /* On a phone the bar keeps to two rows: the switcher gives way (the app links to the other product elsewhere). */
  @media (max-width: 560px) {
    .kj-bar-products { display: none; }
  }
</style>
