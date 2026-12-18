<!--
  One item as a row of a listbox: its glyph or an image's thumbnail, its title, and
  `Document · #general · bo · 3d`; with `to`, who can open it when that is fewer than read the
  conversation written in (hintOf). The composer's `#` picker (ItemPicker) and the app's finder
  both draw it. With `href` it is a link, so a ⌘-click opens it in a new tab; otherwise a button.
  The field keeps the focus: a press never takes it, and pointing at a row makes it the active one.
  `children`, when given, is drawn in place of the item's own words (the picker's Create #name).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Item } from '@konjir/items';
  import { itemsContext } from './context.svelte.ts';
  import { hintOf, metaOf } from './format.ts';
  import Glyph from './Glyph.svelte';
  import { glyphOf } from './glyphs.ts';

  interface Props {
    item: Item;
    /** Its id, for the field's aria-activedescendant. */
    id: string;
    selected: boolean;
    /** The conversation written in, for the hint of who can open it. */
    to?: string;
    /** Where it opens: drawn as a link. */
    href?: string;
    testid?: string;
    /** Its name as it is read aloud; by default its words. */
    label?: string;
    class?: string;
    onpick?: (item: Item, e: MouseEvent) => void;
    onhover?: () => void;
    children?: Snippet;
  }
  let { item, id, selected, to, href, testid = 'item-option', label, class: cls = '', onpick, onhover, children }: Props = $props();
  const items = itemsContext();
  const hint = $derived(hintOf(item, to));
  const title = $derived(item.kind === 'channel' ? `#${item.title}` : item.title);
  const meta = $derived(item.kind === 'channel' ? '' : metaOf(item, items.host.nameOf));
</script>

<svelte:element this={href ? 'a' : 'button'} type={href ? undefined : 'button'} {href} role="option" {id} class="ki-option {cls}" aria-selected={selected}
  aria-label={label}
  data-testid={testid} data-kind={item.kind} data-item={item.id} tabindex="0"
  onpointerdown={(e: PointerEvent) => e.preventDefault()} onpointermove={() => onhover?.()} onclick={(e: MouseEvent) => onpick?.(item, e)}>
  {#if children}
    {@render children()}
  {:else}
    <span class="mark" class:thumb={!!item.thumb}>
      {#if item.thumb}<img src={item.thumb} alt="" loading="lazy" />{:else}<Glyph name={glyphOf(item.glyph)} size={18} />{/if}
    </span>
    <span class="text">
      <span class="title">{title}</span>
      {#if meta}<span class="meta">{meta}</span>{/if}
      {#if hint}<span class="hint" data-testid="item-hint">{hint}</span>{/if}
    </span>
  {/if}
</svelte:element>

<style>
  .ki-option { display: flex; align-items: center; gap: 10px; box-sizing: border-box; width: 100%; min-height: var(--tap); padding: 5px 8px; border: 0; border-radius: var(--r-sm); background: none; color: var(--ink); font: inherit; text-align: left; text-decoration: none; cursor: pointer; }
  .ki-option[aria-selected='true'] { background: var(--accent-soft); box-shadow: inset 2px 0 var(--accent); }
  .ki-option :global(.mark) { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 32px; height: 32px; overflow: hidden; border-radius: var(--r-sm); background: var(--surface-sunken); color: var(--accent); }
  .ki-option :global(.mark img) { width: 100%; height: 100%; object-fit: cover; }
  .ki-option :global(.text) { display: flex; flex: 1; flex-direction: column; min-width: 0; }
  .ki-option :global(:is(.title, .meta, .hint)) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ki-option :global(.title) { font-size: var(--fs-sm); font-weight: 600; }
  .ki-option :global(.meta) { font-size: var(--fs-xs); color: var(--ink-muted); }
  .hint { font-size: var(--fs-xs); color: var(--stale); font-weight: 600; }
</style>
