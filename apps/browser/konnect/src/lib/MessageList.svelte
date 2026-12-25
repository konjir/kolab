<!--
  A conversation's messages, oldest at the top and newest at the bottom, virtualized (TanStack
  Virtual's core, end-anchored, through virtualizer.svelte.ts): rows of any height, measured as they
  render; older pages added above keep the row on screen where it was, and so do newer pages added
  below while newer ones remain; at the newest end, a message that arrives shows at the bottom if
  the list was there. Opened at a message (`at`), it is centred and marked, and pages are read past
  either end of what is loaded only once it is (so a list that opens near its end doesn't read every
  newer page first).

  Each row as konnect's Expo app drew it (app/[team]/c/[kind]/[name].tsx): grouped by sender and
  minute, a group's first row with the sender's picture, name, an "agent" tag and the time; a day's
  first message under the day's name; a reply with the start of what it answers, a link to that
  message (`messageHref`), loaded or not, and Back from there returns to the reply; an agent's
  message as markdown. Pointing at a row, or focusing it, offers Reply, Copy and Share; on a touch
  screen a long press (or the system's context menu) opens them as a sheet. Share gives the
  message's own address (`messageLink`), which opens the conversation at it: copied, or on a touch
  screen handed to the system's share sheet where there is one (share.ts). A message the person
  cleared, shown again greyed, has none: its link would open a conversation it is no longer in. The rows are one stop for Tab:
  the arrow keys go between them (Home and End to either end), and Tab goes on into the one focused.
  A conversation shorter than its view sits at the bottom, by the composer, and one with no message
  shows `emptyState` if given.

  What a message points at comes from the registry of references (@konjir/browser-items,
  docs/plans/konnect-references.md): its attachments (uploads': the files sent with it, by
  linkHolds, or, in the local copy of one being sent, the sender's own) under its words; each
  reference on a line of its own a card (an artifact's, a file's), up to three, and every other a
  chip inside its sentence, a channel's `#name` too. They are read once for the page of messages
  loaded (Items.prefetch), and live: a renamed artifact shows its new title, a deleted one says so,
  and one the reader can't open is a locked chip.

  Pins (@konjir/browser-pins, given as `pins`): a pinned message has a marker by its time ("Pinned
  by Bo", which opens the Pins panel); Pin or Unpin joins its actions and its long-press sheet, and
  `p` on a focused row pins or unpins it.

  A long message (thread.ts's isLong: a pasted log, an agent's report) shows folded, its first
  lines and Show more, so one message doesn't push the conversation off the screen; Show less folds
  it again. Which are unfolded is kept here, so a row scrolled away and back stays as it was left.
  The message the conversation is opened at is never folded: what was searched for may be past the
  fold. Copy takes the whole message either way.

  A message with replies has Replies under it (`onReplies`), which shows them: one konnect says has
  some, or one a message loaded answers, so a reply that comes live shows it at once.
-->
<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
  import { Avatar, Icon } from '@konjir/browser-ui';
  import { itemsContext } from '@konjir/browser-items';
  import { PinGlyph, type ConversationPins } from '@konjir/browser-pins';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { DELETED_ACCOUNT, type Member } from '@konjir/types';
  import MessageBody from './MessageBody.svelte';
  import { isGone, senderName } from './names.ts';
  import { memberHref } from './routes.ts';
  import { hasShareSheet, shareLink } from './share.ts';
  import { SvelteSet } from 'svelte/reactivity';
  import { dayLabel, isLong, quoteOf, startsDay, startsGroup, timeOf, type ShownMsg } from './thread.ts';
  import { createVirtualizer } from './virtualizer.svelte.ts';

  interface Props {
    team: string;
    messages: ShownMsg[];
    members: readonly Member[] | undefined;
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
    /** "Jump to the newest": the parent goes there, if the list is opened at a message or newer ones remain; else the list scrolls there. */
    jumpToNewest: () => void;
    /** The parent is on its way there: the button says so. */
    jumping?: boolean;
    /** The parent couldn't get there: the button says so, and tries again. */
    jumpFailed?: boolean;
    onReply?: (m: ShownMsg) => void;
    /** Shows a message's replies. */
    onReplies: (m: ShownMsg) => void;
    onRetry?: (m: ShownMsg) => void;
    /** Whether the list is placed and at its newest end, for the parent (to mark what is read). */
    atNewest?: boolean;
    /** What shows while there are no messages. */
    empty: string;
    /** Drawn in place of `empty`, when given (a DM's: who it's with, and how to start). */
    emptyState?: Snippet;
    /** Saves a code block of an agent's message as an artifact. */
    onSaveCode?: (code: string, language: string) => void;
    /** The conversation's pins: each message's marker, Pin and Unpin. */
    pins?: ConversationPins;
    /** The address of this conversation opened at a message: where a reply's quote goes. */
    messageHref: (id: string) => string;
    /** Goes to the message `id` from the reply `from`, such that Back opens the conversation at that reply. */
    goToMessage: (id: string, from: string) => void;
    /** A message's own address, whole, to give someone: what Share copies, or hands to the system's share sheet. */
    messageLink: (id: string) => string;
    /** Messages up to this id are greyed: those the person cleared from a DM, shown again (Show earlier messages). */
    dimThrough?: string;
  }
  let { team, messages, members, at, view, hasOlder, hasNewer, loadingOlder, loadingNewer, loadOlder, loadNewer, jumpToNewest, jumping = false, jumpFailed = false, onReply, onReplies, onRetry, atNewest = $bindable(false), empty, emptyState, onSaveCode, pins, messageHref, goToMessage, messageLink, dimThrough }: Props = $props();

  const items = itemsContext();
  const qc = useQueryClient();
  // What the loaded messages point at, read in one batch ahead of their chips.
  $effect(() => { items.prefetch(qc, messages.map((m) => m.message)); });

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
    estimateSize: () => 64,
    getItemKey: (i: number) => messages[i]?.id ?? i,
    overscan: 6,
    anchorTo: 'end',
    // Follows what arrives at the bottom only at the conversation's true newest end, once placed there.
    followOnAppend: placed && !hasNewer && !untrack(() => hadNewer),
    scrollEndThreshold: 24,
  }));

  $effect(() => {
    const v = view;
    if (untrack(() => placedFor) === v) return;
    // Forgotten at once: a view left before it was placed, for the one before it, is to place that one again.
    placedFor = undefined;
    if (!scroller || !messages.length) return;
    const i = at ? messages.findIndex((m) => m.id === at) : -1;
    let over = false;
    const done = () => { if (!over) placedFor = v; };
    // The virtualizer can give a scroll up short of its target, as rows much taller than their
    // estimate are measured on the way: their sizes known by then, it is asked again, a few times at most.
    const place = (tries: number) => {
      const onSettled = (reached: boolean) => { if (reached || tries <= 1) done(); else if (!over) place(tries - 1); };
      if (i >= 0) list.instance.scrollToIndex(i, { align: 'center', onSettled });
      else list.instance.scrollToEnd({ onSettled });
    };
    place(4);
    // A conversation shorter than its view has nowhere to scroll, and the virtualizer settles no scroll
    // there: once its rows are measured and they fit, it is placed as it stands.
    const el = scroller;
    const fits = setTimeout(() => { if (el.scrollHeight <= el.clientHeight + 1) done(); }, 250);
    return () => { over = true; clearTimeout(fits); };
  });

  // Near either end of what is loaded, the next page that way.
  $effect(() => {
    if (!placed) return;
    const rows = list.items;
    if (!rows.length) return;
    if (hasOlder && !loadingOlder && rows[0]!.index < 5) loadOlder();
    if (hasNewer && !loadingNewer && rows.at(-1)!.index > messages.length - 6) loadNewer();
  });

  const away = $derived(hasNewer || (placed && !list.atEnd));
  $effect(() => { atNewest = placed && !hasNewer && list.atEnd; });
  const toNewest = () => {
    if (at || hasNewer) jumpToNewest();
    else list.instance.scrollToEnd();
  };

  // The long messages shown whole: by id, so a row the list drops and draws again is as it was left.
  const unfolded = new SvelteSet<string>();
  $effect(() => { void view; untrack(() => unfolded.clear()); });

  const byActor = $derived(new Map((members ?? []).map((m) => [m.actor, m])));
  const answered = $derived(new Set(messages.flatMap((m) => (m.reply_to && !m.pending ? [m.reply_to] : []))));
  const byId = $derived(new Map(messages.map((m) => [m.id, m])));
  // What was just done with a message (Copied, Link copied), said over the list's foot for a moment.
  let said = $state<string>();
  let saidTimer: ReturnType<typeof setTimeout> | undefined;
  const say = (words: string, ms = 1500) => {
    said = words;
    clearTimeout(saidTimer);
    saidTimer = setTimeout(() => { said = undefined; }, ms);
  };
  const copy = (m: ShownMsg) => {
    void navigator.clipboard?.writeText(m.message).then(() => say('Copied'), () => undefined);
  };

  // The row that takes Tab (a roving tabindex): the one last focused, else the newest.
  let focused = $state<string>();
  const tabStop = $derived(focused && byId.has(focused) ? focused : messages.at(-1)?.id);
  async function moveFocus(from: number, to: number, align: 'auto' | 'center' = 'auto') {
    const i = Math.max(0, Math.min(messages.length - 1, to));
    if (i === from) return;
    focused = messages[i]!.id;
    list.instance.scrollToIndex(i, { align });
    await tick();
    // The row may only now be rendered: wait a frame for it.
    const find = () => scroller?.querySelector<HTMLElement>(`[data-index="${i}"] .msg`);
    (find() ?? (await new Promise<HTMLElement | null | undefined>((r) => requestAnimationFrame(() => r(find())))))?.focus();
  }
  /** To a message loaded, centred and focused. */
  export function toMessage(id: string) {
    const i = messages.findIndex((m) => m.id === id);
    if (i >= 0) void moveFocus(-1, i, 'center');
    return i >= 0;
  }
  // A reply's quote is a link to what it answers. When the list is opened at that message already,
  // the address wouldn't change, so nothing would move: the list scrolls back to it instead.
  // Otherwise Back would open the conversation as its address says, at its newest or at `at`: right
  // for a reply read there, and for one read anywhere else goToMessage has it return to the reply.
  function toQuoted(e: MouseEvent, id: string, reply: ShownMsg) {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (id === at && toMessage(id)) e.preventDefault();
    else if (!reply.pending && reply.id !== at && (at || away)) {
      e.preventDefault();
      goToMessage(id, reply.id);
    }
  }
  function rowKey(e: KeyboardEvent, index: number) {
    if (e.target !== e.currentTarget) return;
    const m = messages[index];
    if (e.key.toLowerCase() === 'p' && !e.metaKey && !e.ctrlKey && !e.altKey && pins?.can && m && !m.pending) {
      e.preventDefault();
      pins.toggle(m.id, e.currentTarget as HTMLElement);
      return;
    }
    const to = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? messages.length - 1 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    void moveFocus(index, to);
  }

  // A touch screen: a long press on a row opens its actions as a sheet.
  const touchOnly = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;
  // Share: there, the system's share sheet if the browser has one; anywhere else the link is copied, and said to be.
  const shareSheet = touchOnly && hasShareSheet();
  /** Whether a message is one the person cleared, shown again greyed (`dimThrough`): it has no link to share. */
  const isCleared = (m: ShownMsg) => !!dimThrough && !m.pending && m.id <= dimThrough;
  const share = (m: ShownMsg) => {
    void shareLink(messageLink(m.id), { sheet: shareSheet }).then((how) => {
      if (how === 'copied') say('Link copied');
      else if (how === 'failed') say('Couldn\'t copy the link', 3000);
    });
  };
  let sheetFor = $state<ShownMsg>();
  let sheet = $state<HTMLDialogElement>();
  let press: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | undefined;
  const LONG_PRESS_MS = 450;
  function pressStart(e: PointerEvent, m: ShownMsg) {
    if (e.pointerType !== 'touch' || m.pending) return;
    pressEnd();
    press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { press = undefined; openSheet(m); }, LONG_PRESS_MS) };
  }
  function pressMove(e: PointerEvent) {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) pressEnd();
  }
  function pressEnd() { if (press) { clearTimeout(press.timer); press = undefined; } }
  function openSheet(m: ShownMsg) {
    sheetFor = m;
    navigator.vibrate?.(8);
  }
  $effect(() => {
    if (!sheet) return;
    if (sheetFor && !sheet.open) sheet.showModal();
    if (!sheetFor && sheet.open) sheet.close();
  });
  const fromSheet = (f: (m: ShownMsg) => void) => { const m = sheetFor; sheetFor = undefined; if (m) f(m); };
</script>

{#snippet marker(pin: NonNullable<ReturnType<ConversationPins['of']>>)}
  <button type="button" class="pin-mark" title={pins!.said(pin)} aria-label="{pins!.said(pin)}. Show pins" onclick={() => pins!.open()} data-testid="pin-marker">
    <PinGlyph name="pin" size={12} /><span>Pinned</span>
  </button>
{/snippet}

<div class="frame">
  <div class="scroller" bind:this={scroller} data-testid="message-list" data-placed={placed} data-count={messages.length}>
    {#if !messages.length}
      {#if emptyState}<div class="empty" data-testid="empty-conversation">{@render emptyState()}</div>{:else}<p class="empty">{empty}</p>{/if}
    {/if}
    <div class="sizer" style:height="{list.totalSize}px">
      {#each list.items as row (row.key)}
        {@const m = messages[row.index]!}
        {@const before = messages[row.index - 1]}
        {@const head = startsGroup(m, before)}
        {@const sender = byActor.get(m.from)}
        {@const agent = sender?.kind === 'agent'}
        {@const gone = isGone(m.from, m.from_deleted)}
        {@const name = senderName(m, members)}
        {@const parent = m.reply_to ? byId.get(m.reply_to) : undefined}
        {@const pin = m.pending ? undefined : pins?.of(m.id)}
        {@const long = m.id !== at && isLong(m.message)}
        {@const folded = long && !unfolded.has(m.id)}
        <article
          class="row"
          class:head
          class:marked={m.id === at}
          class:pinned={!!pin}
          class:pending={m.pending === 'sending'}
          class:cleared={isCleared(m)}
          data-index={row.index}
          data-id={m.id}
          data-testid="message"
          style:transform="translateY({row.start}px)"
          {@attach list.measure}
        >
          {#if startsDay(m, before)}<div class="day"><span>{dayLabel(m.sent_at)}</span></div>{/if}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
          <div class="msg" tabindex={m.id === tabStop ? 0 : -1} role="group" aria-label="{name}, {timeOf(m.sent_at)}"
            onfocusin={() => { focused = m.id; }} onkeydown={(e) => rowKey(e, row.index)}
            onpointerdown={(e) => pressStart(e, m)} onpointermove={pressMove} onpointerup={pressEnd} onpointercancel={pressEnd}
            oncontextmenu={(e) => { if (touchOnly && !m.pending) { e.preventDefault(); pressEnd(); openSheet(m); } }}>
            <div class="gutter">
              {#if head}
                {#if gone || !sender}<Avatar name={gone ? '?' : m.from} size={36} />
                {:else}<a href={memberHref(team, m.from, sender.kind)} aria-label={name} tabindex="-1"><Avatar name={agent ? (sender.owner ?? m.from) : m.from} {agent} size={36} /></a>{/if}
              {:else}
                <time class="side-time" datetime={m.sent_at}>{timeOf(m.sent_at)}</time>
              {/if}
            </div>
            <div class="content">
              {#if head}
                <header>
                  {#if gone || !sender}<span class="from">{gone ? DELETED_ACCOUNT : name}</span>
                  {:else}<a class="from" href={memberHref(team, m.from, sender.kind)}>{name}</a>{/if}
                  {#if agent}<span class="tag">agent</span>{/if}
                  <time datetime={m.sent_at}>{timeOf(m.sent_at)}</time>
                  {#if pin}{@render marker(pin)}{/if}
                </header>
              {:else if pin}<div class="pin-line">{@render marker(pin)}</div>
              {/if}
              {#if m.reply_to}{@const to = m.reply_to}<a class="quote" href={messageHref(to)} title="Go to the original message" onclick={(e) => toQuoted(e, to, m)} data-testid="quote">{parent ? `${senderName(parent, members)}: ${quoteOf(parent.message)}` : 'Replying to an earlier message'}</a>{/if}
              <MessageBody {m} {agent} {onSaveCode} fold={long ? { folded, toggle: () => { if (folded) unfolded.add(m.id); else unfolded.delete(m.id); } } : undefined} />
              {#if m.capped}<p class="note stale">Past the agent reply cap: it woke no agent.</p>{/if}
              {#if m.has_replies || answered.has(m.id)}
                <button type="button" class="replies" onclick={() => onReplies(m)} aria-haspopup="dialog" aria-label="Replies to {gone ? DELETED_ACCOUNT : name}" data-testid="replies-open"><Icon name="reply" size={14} weight={2} />Replies</button>
              {/if}
              {#if m.pending === 'sending'}<p class="note">Sending…</p>{/if}
              {#if m.pending === 'failed'}
                <button type="button" class="note failed" onclick={() => onRetry?.(m)} data-testid="retry"><Icon name="failed" size={14} /> Not sent. Retry</button>
              {/if}
            </div>
            {#if !m.pending}
              <div class="actions">
                {#if onReply}<button type="button" aria-label="Reply" title="Reply" onclick={() => onReply(m)} data-testid="reply"><Icon name="reply" size={16} /></button>{/if}
                <button type="button" aria-label="Copy" title="Copy" onclick={() => copy(m)}><Icon name="copy" size={16} /></button>
                {#if !isCleared(m)}<button type="button" aria-label="Share" title="Share: copy a link to this message" onclick={() => share(m)} data-testid="share"><Icon name="share" size={16} /></button>{/if}
                {#if pins?.can}
                  <button type="button" aria-label={pin ? 'Unpin' : 'Pin'} title="{pin ? 'Unpin' : 'Pin'} (P)" aria-pressed={!!pin}
                    onclick={(e) => pins.toggle(m.id, e.currentTarget)} data-testid="pin-toggle"><PinGlyph name={pin ? 'unpin' : 'pin'} size={16} /></button>
                {/if}
              </div>
            {/if}
          </div>
        </article>
      {/each}
    </div>
  </div>
  {#if loadingOlder}<p class="loading top" role="status">Loading older messages…</p>{/if}
  {#if loadingNewer}<p class="loading bottom" role="status">Loading newer messages…</p>{/if}
  {#if said}<p class="copied" role="status" data-testid="copied">{said}</p>{/if}
  {#if away}
    <button type="button" class="jump" onclick={toNewest} aria-live="polite" data-testid="jump-newest">
      {#if jumping}Going to the newest…{:else if hasNewer && jumpFailed}Couldn't read the newest. <strong>Try again</strong>{:else if hasNewer}You're reading older messages. <strong>Jump to the newest</strong>{:else}<strong>Jump to the newest</strong>{/if}
    </button>
  {/if}
</div>

<dialog bind:this={sheet} class="sheet" aria-label="Message" data-testid="message-sheet" onclose={() => { sheetFor = undefined; }}
  onclick={(e) => { if (e.target === sheet) sheetFor = undefined; }}>
  {#if sheetFor}
    <p class="sheet-quote">{quoteOf(sheetFor.message, 90)}</p>
    {#if onReply}<button type="button" class="sheet-item" onclick={() => fromSheet((m) => onReply(m))} data-testid="sheet-reply"><Icon name="reply" size={20} />Reply</button>{/if}
    <button type="button" class="sheet-item" onclick={() => fromSheet(copy)} data-testid="sheet-copy"><Icon name="copy" size={20} />Copy text</button>
    {#if !isCleared(sheetFor)}<button type="button" class="sheet-item" onclick={() => fromSheet(share)} data-testid="sheet-share"><Icon name="share" size={20} />{shareSheet ? 'Share…' : 'Copy link'}</button>{/if}
    {#if pins?.can}
      {@const pinned = !!pins.of(sheetFor.id)}
      <button type="button" class="sheet-item" onclick={() => fromSheet((m) => pins.toggle(m.id))} data-testid="sheet-pin"><PinGlyph name={pinned ? 'unpin' : 'pin'} size={20} />{pinned ? 'Unpin' : 'Pin'}</button>
    {/if}
    <button type="button" class="sheet-item cancel" onclick={() => { sheetFor = undefined; }}>Cancel</button>
  {/if}
</dialog>

<style>
  .frame { position: relative; flex: 1; min-height: 0; display: flex; }
  /* A column, so a conversation shorter than its view sits at its foot (the sizer's auto margin). */
  .scroller { flex: 1; display: flex; flex-direction: column; overflow-y: auto; overflow-anchor: none; contain: strict; }
  .sizer { position: relative; flex: none; width: 100%; margin-top: auto; }
  .empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; margin: 0; padding: 24px; color: var(--ink-muted); text-align: center; }
  .row { position: absolute; top: 0; left: 0; width: 100%; box-sizing: border-box; padding: 2px 0; }
  .row.head { padding-top: 10px; }
  .row:last-child { padding-bottom: 12px; }
  .msg { position: relative; display: flex; gap: 10px; padding: 2px 16px; outline-offset: -2px; }
  .msg:hover, .msg:focus-within { background: color-mix(in srgb, var(--accent-soft) 45%, transparent); }
  .row.marked .msg { background: var(--accent-soft); box-shadow: inset 3px 0 var(--accent); }
  .row.pending .content { opacity: 0.7; }
  .row.pinned:not(.marked) .msg { background: color-mix(in srgb, var(--accent-soft) 35%, transparent); }
  .row.pinned:not(.marked) .msg:hover, .row.pinned:not(.marked) .msg:focus-within { background: color-mix(in srgb, var(--accent-soft) 70%, transparent); }
  .pin-mark { display: inline-flex; align-self: center; align-items: center; gap: 3px; min-height: 20px; padding: 0 6px; border: 0; border-radius: var(--r-full); background: var(--accent-soft); color: var(--accent); font: inherit; font-size: var(--fs-xs); font-weight: 600; cursor: pointer; }
  .pin-mark:hover { background: var(--accent-soft-strong); }
  .pin-line { display: flex; margin-bottom: 1px; }
  .row.cleared .msg { opacity: 0.55; }
  .day { display: flex; align-items: center; gap: 12px; padding: 8px 16px 6px; color: var(--ink-muted); font-size: var(--fs-xs); font-weight: 600; }
  .day::before, .day::after { content: ''; flex: 1; height: 1px; background: var(--line); }
  .gutter { flex: none; width: 36px; }
  .gutter a { display: block; }
  .side-time { display: flex; justify-content: flex-end; visibility: hidden; padding-top: 3px; font-size: var(--fs-xs); color: var(--ink-muted); white-space: nowrap; }
  .msg:hover .side-time, .msg:focus-within .side-time { visibility: visible; }
  /* A line of about 80 characters at most, however wide the window (MessageBody's measure). */
  .content { flex: 1; min-width: 0; --msg-measure: 80ch; }
  header { display: flex; align-items: baseline; gap: 6px; margin-bottom: 1px; }
  .from { font-weight: 700; font-size: var(--fs-md); color: var(--ink); text-decoration: none; }
  a.from:hover { text-decoration: underline; color: var(--ink); }
  .tag { align-self: center; padding: 0 6px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--question) 16%, transparent); color: var(--question); font-size: var(--fs-xs); font-weight: 600; line-height: 18px; }
  time { font-size: var(--fs-xs); color: var(--ink-muted); }
  .quote { display: block; width: fit-content; box-sizing: border-box; max-width: min(80ch, 100%); margin: 0 0 2px; padding-left: 8px; border-left: 3px solid var(--line-strong); font-size: var(--fs-sm); color: var(--ink-muted); text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .quote:hover { border-left-color: var(--accent); color: var(--ink); text-decoration: underline; }
  .replies { position: relative; display: flex; align-items: center; gap: 5px; min-height: 26px; margin: 3px 0 2px; padding: 0 10px; border: 1px solid var(--line); border-radius: var(--r-full); background: var(--surface-raised); color: var(--accent); font: inherit; font-size: var(--fs-xs); font-weight: 600; cursor: pointer; }
  .replies:hover { background: var(--accent-soft); }
  .replies:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  @media (pointer: coarse) { .replies::after { content: ''; position: absolute; inset: -9px -8px; } }
  .note { margin: 2px 0 0; font-size: var(--fs-xs); color: var(--ink-muted); }
  .note.stale { color: var(--stale); }
  button.note.failed { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; padding: 0; border: 0; background: none; color: var(--boundary); cursor: pointer; }
  /* Reply, Copy and Share: drawn always, seen when the row is pointed at or has the focus, so the keyboard reaches them. */
  .actions { position: absolute; top: -14px; right: 16px; display: flex; gap: 2px; padding: 2px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15); opacity: 0; pointer-events: none; }
  .row:first-child .actions { top: 2px; }
  .msg:hover .actions, .msg:focus-within .actions { opacity: 1; pointer-events: auto; }
  .actions button { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0; border: 0; border-radius: var(--r-sm); background: none; color: var(--ink-muted); cursor: pointer; }
  .actions button:hover { background: var(--accent-soft); color: var(--ink); }
  .loading { position: absolute; left: 50%; transform: translateX(-50%); margin: 0; padding: 4px 12px; border-radius: var(--r-full); background: var(--surface-raised); border: 1px solid var(--line); font-size: var(--fs-xs); color: var(--ink-muted); z-index: 1; pointer-events: none; }
  .loading.top { top: 8px; }
  .loading.bottom { bottom: 8px; }
  .copied { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 3; margin: 0; padding: 6px 14px; border-radius: var(--r-full); background: var(--ink); color: var(--surface); font-size: var(--fs-sm); font-weight: 600; pointer-events: none; }
  .jump { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 2; display: inline-flex; gap: 6px; align-items: center; max-width: calc(100% - 32px); min-height: var(--tap); padding: 0 16px; border: 1px solid var(--line-strong); border-radius: var(--r-full); background: var(--surface-raised); color: var(--ink); font-size: var(--fs-sm); cursor: pointer; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.2); white-space: nowrap; }
  .jump strong { color: var(--accent); }
  /* The touch screen's sheet of a message's actions, at the foot of the window. */
  .sheet { box-sizing: border-box; width: 100vw; max-width: 100vw; margin: auto 0 0; padding: 8px 8px calc(8px + env(safe-area-inset-bottom, 0px)); border: 1px solid var(--line-strong); border-bottom: 0; border-radius: var(--r-xl) var(--r-xl) 0 0; background: var(--surface-raised); color: var(--ink); }
  .sheet[open] { display: flex; flex-direction: column; }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .sheet-quote { margin: 4px 12px 8px; color: var(--ink-muted); font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sheet-item { display: flex; align-items: center; gap: 14px; min-height: 52px; padding: 0 14px; border: 0; border-radius: var(--r-md); background: none; color: var(--ink); font-size: var(--fs-lg); text-align: left; cursor: pointer; }
  .sheet-item:hover, .sheet-item:active { background: var(--accent-soft); }
  .sheet-item.cancel { justify-content: center; margin-top: 4px; border-top: 1px solid var(--line); border-radius: 0; color: var(--accent); font-weight: 600; }
  @media (hover: none) {
    /* A touch screen has no pointer to hover with: the long press's sheet stands in for the row's actions. */
    .actions { display: none; }
    .msg { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .actions { transition: opacity 80ms linear; }
    .sheet[open] { animation: k-sheet 180ms var(--ease); }
  }
  @keyframes k-sheet { from { transform: translateY(24px); opacity: 0; } }
</style>
