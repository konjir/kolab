<!--
  Activity's grid (docs/plans/konnect-activity-grid.md): one row for each moment the person was
  addressed, newest at the top, each a strip of its conversation's messages (ActivityRow). The page
  scrolls down through the rows, virtualized (virtualizer.svelte.ts): only the rows near the screen
  are in the page, each keeping where it was scrolled to while it is out. Rows don't snap, so a long
  jump is one fling; on a phone, `scroll-snap-type: y proximity` settles the nearest row's top.

  A screen reader hears the ARIA feed pattern: the grid is a feed, each row an article labelled with
  where, who and when, its cards a list. The keyboard: the grid is one Tab stop (a roving tabindex
  over the cards); ↑ and ↓ (or K and J) go between rows, ← and → between cards, older and newer;
  Home and End to a row's oldest and newest card shown; Escape back to its mention; Enter opens the
  conversation at the card; R answers it.

  A card's Reply opens a composer under the grid (ActivityReply), one for the whole grid; what is sent
  comes in at its row's newest end, and takes the focus there if the row reaches it.

  New rows that come while the person is scrolled down wait above, behind a pill ("1 new mention
  ↑"), so the view never jumps; at the top they show at once. Where the grid was scrolled to is kept
  for coming back to it.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { tick, untrack } from 'svelte';
  import type { ActivityRow, Member } from '@konjir/types';
  import ActivityRowView, { type RowApi } from './ActivityRow.svelte';
  import type { Msg } from '@konjir/konnect-client';
  import type { GridRow } from './activity-grid.ts';
  import type { ReplyTo } from './activity-reply.svelte.ts';
  import type { ActivityStore } from './activity-store.svelte.ts';
  import ActivityReply from './ActivityReply.svelte';
  import { replies } from './replies.svelte.ts';
  import { conversationHref } from './routes.ts';
  import { createVirtualizer } from './virtualizer.svelte.ts';

  interface Props {
    team: string;
    rows: readonly ActivityRow[];
    store: ActivityStore;
    members: readonly Member[] | undefined;
    me: string | undefined;
    hasMore: boolean;
    loadingMore: boolean;
    loadMore: () => void;
  }
  let { team, rows, store, members, me, hasMore, loadingMore, loadMore }: Props = $props();

  let scroller = $state<HTMLElement | null>(null);

  // Rows newer than the top one shown while scrolled down wait behind the pill, as they did when the grid was left.
  let held = $state<string | undefined>(untrack(() => store.held));
  const shown = $derived(held === undefined ? rows : rows.filter((r) => r.id <= held!));
  const waiting = $derived(rows.length - shown.length);
  const atTop = () => (scroller?.scrollTop ?? 0) < 24;

  const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 599px)').matches;
  const list = createVirtualizer(() => ({
    count: shown.length,
    getScrollElement: () => scroller,
    estimateSize: () => (phone ? Math.round(window.innerHeight * 0.45) : 248),
    overscan: 3,
    getItemKey: (i: number) => shown[i]?.id ?? i,
    initialOffset: untrack(() => store.scrollTop),
    initialMeasurementsCache: untrack(() => store.measurements),
  }));
  // Whatever its measures, the grid is kept as it was left for coming back to.
  $effect(() => () => { store.measurements = list.instance.measurementsCache; });
  // Coming back, the row that was at the top is there again, as far into it, though rows came or
  // went above it meanwhile (initialOffset, the old number, only stands in until then).
  let restored = false;
  $effect(() => {
    if (restored || !scroller || !shown.length) return;
    restored = true;
    const top = untrack(() => store.topRow);
    const i = top ? untrack(() => shown.findIndex((r) => r.id === top.id)) : -1;
    const at = i >= 0 ? list.instance.getOffsetForIndex(i, 'start') : undefined;
    if (at) scroller.scrollTop = Math.max(0, at[0] + top!.dx);
  });

  // The next page, once the last rows loaded come near the screen.
  $effect(() => {
    const last = list.items.at(-1);
    if (last && last.index >= shown.length - 4 && hasMore && !loadingMore) loadMore();
  });

  // Scrolled down with rows loaded: what comes after waits; back at the top, it shows.
  function onScroll() {
    if (!scroller) return;
    const y = scroller.scrollTop;
    store.scrollTop = y;
    const top = list.instance.getVirtualItems().find((v) => v.end > y);
    store.topRow = top ? { id: String(top.key), dx: y - top.start } : undefined;
    if (atTop()) held = undefined;
    else if (held === undefined && rows.length) held = rows[0]!.id;
    store.held = held;
  }
  const showNew = () => {
    held = undefined;
    store.held = undefined;
    scroller?.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };

  // Which loaded row marks a message, for another row's faint mark that leads there.
  const rowByMessage = $derived(new Map(rows.flatMap((r) => r.marked.map((id) => [id, r.id] as const))));
  const rowOf = (message: string) => rowByMessage.get(message);
  const indexOf = (rowId: string) => shown.findIndex((r) => r.id === rowId);

  // The keyboard: one Tab stop, the card last focused (else the first row's mention).
  let stop = $state<{ row: string; card: string }>();
  const tabRow = $derived(stop && shown.some((r) => r.id === stop!.row) ? stop.row : shown[0]?.id);
  const tabCard = $derived(stop && stop.row === tabRow ? stop.card : shown[0]?.anchor);
  const apis = new Map<string, RowApi>();
  const register = (row: string, api: RowApi | undefined) => { if (api) apis.set(row, api); else apis.delete(row); };

  /** The row's API, once its DOM is drawn (scrolled to it first). */
  async function rowApi(i: number): Promise<RowApi | undefined> {
    const r = shown[i];
    if (!r) return undefined;
    list.instance.scrollToIndex(i, { align: 'auto' });
    for (let n = 0; n < 10 && !apis.has(r.id); n++) { await tick(); await new Promise((res) => requestAnimationFrame(res)); }
    return apis.get(r.id);
  }
  async function toRow(i: number, card?: (api: RowApi) => string) {
    const api = await rowApi(i);
    if (!api) return;
    const id = card ? card(api) : api.current();
    stop = { row: shown[i]!.id, card: id };
    await api.focus(id);
  }
  const goToRow = (rowId: string) => { const i = indexOf(rowId); if (i >= 0) void toRow(i, () => shown[i]!.anchor); };

  // Answering a card: the composer takes some of the grid's height, so its card is brought above it.
  async function reply(r: GridRow, m: Msg) {
    stop = { row: r.id, card: m.id };
    store.reply.open({ row: r.id, conversation: r.conversation, m });
    await tick();
    // The card answered already, say after Escape: back to its words.
    dock?.focus();
    const card = scroller?.querySelector(`[data-row="${CSS.escape(r.id)}"][data-card="${CSS.escape(m.id)}"]`);
    if (!card || !scroller) return;
    const under = card.getBoundingClientRect().bottom + 12 - scroller.getBoundingClientRect().bottom;
    if (under <= 0) return;
    // A phone's rows snap by their tops: anywhere between, the grid would go back to one, perhaps with the card under the composer.
    if (phone) scroller.scrollTop = card.closest<HTMLElement>('.slot')!.offsetTop;
    else scroller.scrollTop += under;
  }
  /** The focus to a card of a row that is drawn: none is scrolled to. */
  function focusCard(row: string, card: string) {
    const api = apis.get(row);
    if (!api?.ids().includes(card)) return false;
    stop = { row, card };
    void api.focus(card);
    return true;
  }
  // From the composer, back to the card it answers, scrolled to if its row was let go; a row that
  // left the grid (its channel deleted), to the first row drawn.
  function backTo(to: ReplyTo) {
    const i = indexOf(to.row);
    if (i >= 0) void toRow(i, () => to.m.id);
    else if (list.items[0]) void toRow(list.items[0].index);
  }
  let dock = $state<ReturnType<typeof ActivityReply>>();
  async function replied(to: ReplyTo, sent: Msg) {
    await store.sent(to.conversation, sent);
    await tick();
    // The composer went with the focus in it: to what was sent, or what it answers. Elsewhere by now, it is left there.
    if (document.activeElement && document.activeElement !== document.body) return;
    if (!focusCard(to.row, sent.id)) focusCard(to.row, to.m.id);
  }

  function onKey(e: KeyboardEvent) {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-card]');
    if (!card || card !== e.target) return;
    const rowId = card.dataset.row!;
    const i = indexOf(rowId);
    const api = apis.get(rowId);
    if (i < 0 || !api) return;
    const ids = api.ids();
    const at = ids.indexOf(card.dataset.card!);
    const cardTo = (j: number) => { const id = ids[Math.max(0, Math.min(ids.length - 1, j))]; if (id && id !== ids[at]) { stop = { row: rowId, card: id }; void api.focus(id); } };
    switch (e.key) {
      case 'ArrowDown': case 'j': case 'J': if (i < shown.length - 1) void toRow(i + 1); break;
      case 'ArrowUp': case 'k': case 'K': if (i > 0) void toRow(i - 1); break;
      case 'ArrowLeft': cardTo(at + 1); break;
      case 'ArrowRight': cardTo(at - 1); break;
      case 'Home': cardTo(ids.length - 1); break;
      case 'End': cardTo(0); break;
      case 'Escape': stop = { row: rowId, card: shown[i]!.anchor }; void api.back(true); break;
      case 'Enter': {
        const r = shown[i]!;
        const id = card.dataset.card!;
        void goto(r.conversation.kind === 'channel' ? conversationHref(team, 'channel', r.conversation.name, { message: id }) : conversationHref(team, 'dm', r.conversation.with, { message: id }));
        break;
      }
      case 'r': case 'R': if (e.metaKey || e.ctrlKey || e.altKey) return; api.reply(card.dataset.card!); break;
      default: return;
    }
    e.preventDefault();
  }
</script>

<div class="frame">
  <div class="scroller" class:phone bind:this={scroller} onscroll={onScroll} data-testid="activity-grid" data-count={shown.length}>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="sizer" role="feed" aria-label="Activity" aria-busy={loadingMore} style:height="{list.totalSize}px" onkeydown={onKey}>
      {#each list.items as v (v.key)}
        {@const r = shown[v.index]!}
        <div class="slot" data-index={v.index} style:top="{v.start}px" {@attach list.measure}>
          <ActivityRowView {team} row={r} {store} {members} {me} index={v.index} setsize={hasMore ? -1 : shown.length}
            tabStop={r.id === tabRow ? tabCard : undefined} {rowOf} onCardFocus={(row, card) => { stop = { row, card }; }}
            onToRow={goToRow} onReply={(r, m) => void reply(r, m)} onReplies={(r, m) => replies.open({ conversation: r.conversation, m })} answering={store.reply.to?.row === r.id ? store.reply.to.m.id : undefined} {register} />
        </div>
      {/each}
    </div>
    {#if loadingMore}<p class="k-hint more" role="status">Reading more…</p>{/if}
  </div>
  {#if waiting > 0}
    <button type="button" class="pill" onclick={showNew} data-testid="new-mentions">{waiting} new mention{waiting === 1 ? '' : 's'} ↑</button>
  {/if}
  <ActivityReply bind:this={dock} {team} reply={store.reply} {members} {me} onSent={(to, sent) => void replied(to, sent)} onBack={backTo} />
</div>

<style>
  .frame { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .scroller { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; overflow-anchor: none; -webkit-overflow-scrolling: touch; }
  .scroller.phone { scroll-snap-type: y proximity; }
  .sizer { position: relative; width: 100%; }
  .slot { position: absolute; left: 0; width: 100%; }
  .more { text-align: center; }
  .pill { position: absolute; top: 10px; left: 50%; transform: translateX(-50%); z-index: 3; display: inline-flex; align-items: center; gap: 6px; min-height: var(--tap); padding: 0 16px; border: 1px solid var(--accent); border-radius: var(--r-full); background: var(--accent); color: var(--on-accent); font-size: var(--fs-sm); font-weight: 700; cursor: pointer; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25); }
  .pill:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  @media (prefers-reduced-motion: no-preference) { .pill { animation: k-rise 160ms var(--ease); } }
</style>
