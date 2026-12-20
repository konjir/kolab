<!--
  A reference drawn inline (docs/plans/konnect-references.md, "In a message"): the item's glyph and
  its live title, `# deploy`, `Deploy runbook`, `deploy-1214.log`. A click opens it as its kind
  says (an artifact in the desk's panel, an image in the lightbox, a channel at its page); a click
  with a modifier, or the middle button, follows the link as a link does. An image's chip shows a
  small preview while pointed at or focused.

  One the reader can't open is muted, with a lock and only the label the message wrote: "You
  can't open this". One deleted says "Deleted". `block`: on a line of its own, where a card would
  be, as wide as one. The markup is one line: whitespace between its tags would be drawn as a
  space beside the chip.
-->
<script lang="ts">
  import type { Component } from 'svelte';
  import type { Item } from '@konjir/items';
  import { itemsContext } from './context.svelte.ts';
  import { kindWord } from './format.ts';
  import Glyph from './Glyph.svelte';
  import { glyphOf } from './glyphs.ts';
  import type { Ref } from './references.ts';

  interface Props {
    ref: Ref;
    /** The item, when the reader can open it. */
    item?: Item;
    status: 'ok' | 'forbidden' | 'gone' | 'reading';
    block?: boolean;
  }
  let { ref, item, status, block = false }: Props = $props();
  const items = itemsContext();
  const label = $derived(ref.label?.trim() || (ref.kind === 'channel' ? ref.id : kindWord(ref.kind)));
  const href = $derived(item ? items.hrefOf(item) : undefined);
  const preview = $derived(item?.thumb && item.glyph === 'image' ? item.thumb : undefined);
  let overlay = $state<Component<{ item: Item; close: () => void }>>();

  function open(e: MouseEvent) {
    if (!item || !href || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const view = items.view(item.kind);
    const over = view?.overlay?.(item);
    if (over) { overlay = over; return; }
    if (view?.open?.(item, ref)) return;
    items.host.go(href);
  }
</script>

{#if status === 'ok' && item}<a class="ki-chip" class:block class:channel={item.kind === 'channel'} {href} onclick={open} data-testid="item-chip" data-kind={item.kind} data-item={item.id} data-state="ok" title={item.kind === 'channel' ? undefined : item.title}><span class="glyph"><Glyph name={glyphOf(item.glyph)} size={14} /></span><span class="title" data-testid="item-chip-title">{item.title}</span>{#if preview}<span class="preview" aria-hidden="true"><img src={preview} alt="" loading="lazy" /></span>{/if}</a>{:else if status === 'forbidden'}<span class="ki-chip locked" class:block data-testid="item-chip" data-kind={ref.kind} data-state="forbidden" title="You can't open this"><span class="glyph"><Glyph name="lock" size={14} /></span><span class="title">{label}</span>{#if block}<span class="note">You can't open this</span>{:else}<span class="sr">: you can't open this</span>{/if}</span>{:else if status === 'gone'}<span class="ki-chip gone" class:block data-testid="item-chip" data-kind={ref.kind} data-state="gone" title="{label}: deleted"><span class="glyph"><Glyph name="gone" size={14} /></span><span class="title was">{label}</span><span class="note">Deleted</span></span>{:else}<span class="ki-chip reading" class:block data-testid="item-chip" data-kind={ref.kind} data-state="reading" aria-busy="true"><span class="glyph"><Glyph name={ref.kind === 'channel' ? 'channel' : 'file'} size={14} /></span><span class="title">{label}</span></span>{/if}{#if overlay && item}{@const Over = overlay}<Over {item} close={() => { overlay = undefined; }} />{/if}

<style>
  /*
   * Inline, on the line's own baseline: a hair of the accent behind the glyph and title, rounded as
   * the brand's small controls are. Long titles stop at an ellipsis.
   */
  .ki-chip { position: relative; display: inline-flex; align-items: center; gap: 3px; max-width: min(100%, 28ch); box-sizing: border-box; margin: 0 1px; padding: 0 6px 0 4px; border: 1px solid transparent; border-radius: var(--r-sm); background: var(--accent-soft); color: var(--ink); font-size: 0.94em; font-weight: 600; line-height: 1.45; vertical-align: bottom; text-decoration: none; white-space: nowrap; }
  a.ki-chip { cursor: pointer; }
  a.ki-chip:hover { background: var(--accent-soft-strong); border-color: var(--accent); color: var(--ink); }
  a.ki-chip:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .glyph { display: inline-flex; flex: none; color: var(--accent); }
  .channel .glyph { color: var(--ink-muted); }
  .title { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .locked, .gone, .reading { background: var(--surface-sunken); color: var(--ink-muted); font-weight: 500; }
  .locked .glyph, .gone .glyph, .reading .glyph { color: var(--ink-muted); }
  .locked, .gone { border-color: var(--line-strong); border-style: dashed; }
  .was { text-decoration: line-through; text-decoration-color: var(--line-strong); }
  .note { flex: none; font-size: var(--fs-xs); font-weight: 600; }
  .gone .note::before, .locked.block .note::before { content: '·'; margin: 0 4px 0 2px; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  /* On a line of its own, where a card would be: as wide as a card, and as tall as a row. */
  .ki-chip.block { display: flex; gap: 8px; width: fit-content; max-width: 460px; min-height: 36px; margin: 6px 0 0; padding: 4px 12px 4px 10px; border-radius: var(--r-md); font-size: var(--fs-sm); line-height: 1.3; vertical-align: baseline; }
  .ki-chip.block .glyph :global(svg) { width: 16px; height: 16px; }
  /* An image's preview, above the chip while it's pointed at or focused. */
  .preview { position: absolute; left: 0; bottom: calc(100% + 6px); z-index: 4; display: none; width: 160px; height: 120px; padding: 3px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25); pointer-events: none; }
  .preview img { display: block; width: 100%; height: 100%; object-fit: contain; border-radius: calc(var(--r-md) - 2px); background: var(--surface-sunken); }
  a.ki-chip:hover .preview, a.ki-chip:focus-visible .preview { display: block; }
  @media (hover: none) { .preview { display: none !important; } }
</style>
