<!--
  A conversation's messages, oldest at the top and newest at the bottom, virtualized (TanStack
  Virtual's core, end-anchored, through virtualizer.svelte.ts): rows of any height, measured as they
  render; older pages added above keep the row on screen where it was, and so do newer pages added
  below while newer ones remain; at the newest end, a message that arrives shows at the bottom if
  the list was there. Opened at a message (`at`), it is centred and marked, and pages are read past
  either end of what is loaded only once it is (so a list that opens near its end doesn't read every
  newer page first). Ported from apps/konnect-mobile/app/[team]/c/[kind]/[name].tsx's FlashList.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { Msg } from '@konjir/kolab-client';
  import { createVirtualizer } from './virtualizer.svelte.ts';

  interface Props {
    messages: Msg[];
    /** The message the conversation is opened at: centred once, and marked. */
    at?: string;
    /** What the list is a view of: another (a conversation, or the same opened elsewhere) starts afresh. */
    view: string;
    hasOlder: boolean;
    hasNewer: boolean;
    loadingOlder: boolean;
    loadingNewer: boolean;
    loadOlder: () => void;
    loadNewer: () => void;
    /** "Jump to the newest": the parent leaves the message, if the list is opened at one; else the list scrolls there. */
    jumpToNewest: () => void;
  }
  let { messages, at, view, hasOlder, hasNewer, loadingOlder, loadingNewer, loadOlder, loadNewer, jumpToNewest }: Props = $props();

  let scroller = $state<HTMLElement | null>(null);
  // Whether newer pages remained at the render before: the one that brings the last of them keeps its place too.
  let hadNewer = false;
  // Where the list is in its view: placed (at the message, or the newest) once its first rows are here.
  let placedFor = $state<string>();
  const placed = $derived(placedFor === view);
  $effect(() => { hadNewer = hasNewer; });

  const list = createVirtualizer(() => ({
    count: messages.length,
    getScrollElement: () => scroller,
    estimateSize: () => 72,
    getItemKey: (i: number) => messages[i]?.id ?? i,
    overscan: 6,
    anchorTo: 'end',
    // Follows what arrives at the bottom only at the conversation's true newest end, once placed there.
    followOnAppend: placed && !hasNewer && !untrack(() => hadNewer),
    scrollEndThreshold: 24,
  }));

  $effect(() => {
    const v = view;
    if (!scroller || !messages.length || untrack(() => placedFor) === v) return;
    const i = at ? messages.findIndex((m) => m.id === at) : -1;
    const done = () => { placedFor = v; };
    if (i >= 0) list.instance.scrollToIndex(i, { align: 'center', onSettled: done });
    else list.instance.scrollToEnd({ onSettled: done });
  });

  // Near either end of what is loaded, the next page that way.
  $effect(() => {
    if (!placed) return;
    const rows = list.items;
    if (!rows.length) return;
    if (hasOlder && !loadingOlder && rows[0]!.index < 5) loadOlder();
    if (hasNewer && !loadingNewer && rows.at(-1)!.index > messages.length - 6) loadNewer();
  });

  const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const head = (i: number) => {
    const m = messages[i]!;
    const before = messages[i - 1];
    return !before || before.from !== m.from || Date.parse(m.sent_at) - Date.parse(before.sent_at) > 60_000;
  };

  const away = $derived(hasNewer || (placed && !list.atEnd));
  const toNewest = () => {
    if (at || hasNewer) jumpToNewest();
    else list.instance.scrollToEnd();
  };
</script>

<div class="frame">
  <div class="scroller" bind:this={scroller} data-testid="message-list" data-placed={placed} data-count={messages.length}>
    <div class="sizer" style:height="{list.totalSize}px">
      {#each list.items as row (row.key)}
        {@const m = messages[row.index]!}
        <article
          class="row"
          class:head={head(row.index)}
          class:marked={m.id === at}
          data-index={row.index}
          data-id={m.id}
          data-testid="message"
          style:transform="translateY({row.start}px)"
          {@attach list.measure}
        >
          {#if head(row.index)}<header><strong>{m.from}</strong> <time datetime={m.sent_at}>{time(m.sent_at)}</time></header>{/if}
          <p>{m.message}</p>
        </article>
      {/each}
    </div>
  </div>
  {#if loadingOlder}<p class="loading top" role="status">Loading older messages…</p>{/if}
  {#if loadingNewer}<p class="loading bottom" role="status">Loading newer messages…</p>{/if}
  {#if away}
    <button type="button" class="jump" onclick={toNewest} data-testid="jump-newest">Jump to the newest</button>
  {/if}
</div>

<style>
  .frame { position: relative; flex: 1; min-height: 0; display: flex; }
  .scroller { flex: 1; overflow-y: auto; overflow-anchor: none; contain: strict; border: 1px solid var(--line); border-radius: 6px; }
  .sizer { position: relative; width: 100%; }
  .row { position: absolute; top: 0; left: 0; width: 100%; box-sizing: border-box; padding: 0.15rem 0.75rem; }
  .row.head { padding-top: 0.6rem; }
  .row header { font-size: 0.85rem; }
  .row time { color: var(--ink-soft, inherit); opacity: 0.7; margin-left: 0.25rem; }
  .row p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .row.marked { background: var(--accent-soft); outline: none; }
  .loading { position: absolute; left: 50%; transform: translateX(-50%); margin: 0; padding: 0.2rem 0.6rem; border-radius: 1rem; background: var(--accent-soft); font-size: 0.8rem; z-index: 1; pointer-events: none; }
  .loading.top { top: 0.5rem; }
  .loading.bottom { bottom: 0.5rem; }
  .jump { position: absolute; right: 1rem; bottom: 1rem; }
</style>
