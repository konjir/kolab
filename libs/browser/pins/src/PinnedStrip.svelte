<!--
  The pinned strip (docs/plans/konnect-pins.md, "The pinned strip"): a slim bar under a
  conversation's header, shown only while it has pins. It names the newest pin (its label, or its
  message's first line), which jumps to that message, and counts the others; the rest of the bar
  opens the Pins panel. × hides it for this conversation, in the browser, until something new is
  pinned there. A refusal from pinning or unpinning shows here too.
-->
<script lang="ts">
  import { pinsUi } from './context.svelte.ts';
  import Glyph from './Glyph.svelte';
  import { pinsQuery } from './queries.svelte.ts';
  import { hiddenKey, livePins, newestId, pinTitle, stripHidden } from './words.ts';

  interface Props {
    /** The conversation: `#general`, or a member. */
    to: string;
    /** Opens the Pins panel. */
    onOpen: () => void;
  }
  let { to, onOpen }: Props = $props();
  const ui = pinsUi();
  const list = pinsQuery(() => to);
  const pins = $derived(livePins(list.data?.pins ?? [], ui.now));
  const newest = $derived(pins[0]);
  const key = $derived(hiddenKey(ui.host.team, to));
  let hiddenAt = $state<string | null>(null);
  $effect(() => { try { hiddenAt = localStorage.getItem(key); } catch { hiddenAt = null; } });
  const hidden = $derived(stripHidden(pins, hiddenAt));
  function hide() {
    const at = newestId(pins);
    if (!at) return;
    hiddenAt = at;
    try { localStorage.setItem(key, at); } catch { /* private mode: hidden for this page only */ }
  }
  const jump = () => { const href = newest && ui.host.conversationHref(to, newest.message_id); if (href) ui.host.go(href, { replace: true }); };
</script>

{#if ui.problem}
  <div class="kp-strip problem" role="alert" data-testid="pin-problem">
    <span class="words">{ui.problem}</span>
    <button type="button" class="x" aria-label="Dismiss" title="Dismiss" onclick={() => { ui.problem = undefined; }}><Glyph name="close" size={16} /></button>
  </div>
{/if}
{#if newest && !hidden}
  <div class="kp-strip" data-testid="pinned-strip" data-count={pins.length}>
    <button type="button" class="open" aria-label="Pins of this conversation: {pins.length}" title="Show all pins" onclick={onOpen} data-testid="pinned-open"><Glyph name="pin" size={16} /></button>
    <button type="button" class="title" title="Go to this message" onclick={jump} data-testid="pinned-newest">{pinTitle(newest)}</button>
    <button type="button" class="more" onclick={onOpen} data-testid="pinned-more">
      {#if pins.length > 1}<span>+{pins.length - 1} more</span>{:else}<span class="all">All pins</span>{/if}<Glyph name="chevron" size={14} />
    </button>
    <button type="button" class="x" aria-label="Hide pins until something new is pinned" title="Hide until something new is pinned" onclick={hide} data-testid="pinned-hide"><Glyph name="close" size={16} /></button>
  </div>
{/if}

<style>
  /* One line high, under the header: it scrolls nothing away. */
  .kp-strip { display: flex; align-items: center; gap: 2px; min-height: 36px; padding: 0 6px 0 8px; border-bottom: 1px solid var(--line); background: var(--surface-raised); font-size: var(--fs-sm); color: var(--ink); }
  .kp-strip button { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; border: 0; border-radius: var(--r-sm); background: none; color: inherit; font: inherit; cursor: pointer; }
  .kp-strip button:hover { background: var(--accent-soft); }
  .kp-strip .open { justify-content: center; width: 32px; padding: 0; color: var(--accent); }
  .kp-strip .title { display: block; flex: 0 1 auto; min-width: 0; padding: 0 6px; font-weight: 600; line-height: 32px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
  .kp-strip .more { flex: none; margin-right: auto; padding: 0 4px 0 8px; color: var(--ink-muted); white-space: nowrap; }
  .kp-strip .x { flex: none; justify-content: center; width: 32px; padding: 0; color: var(--ink-muted); }
  .kp-strip .more:hover, .kp-strip .x:hover { color: var(--ink); }
  .problem { gap: 8px; padding-left: 16px; background: color-mix(in srgb, var(--boundary) 10%, var(--surface)); color: var(--boundary); }
  .problem .words { flex: 1; min-width: 0; }
  @media (hover: none) {
    .kp-strip { min-height: var(--tap); }
    .kp-strip button { min-height: var(--tap); }
    .kp-strip .open, .kp-strip .x { width: var(--tap); }
    .kp-strip .title { line-height: var(--tap); }
  }
</style>
