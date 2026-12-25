<!--
  One message at a card's size, in a row of Activity's grid (docs/plans/konnect-activity-grid.md):
  the sender's picture, name and time, then the message as its conversation renders it (MessageBody:
  its words, references and files). A card is a fixed width and height; a longer message fades at
  its foot, and Show all opens it whole in place, growing the row for that card alone. The row's own
  mention (and the rest of its burst or turn) is `marked`, with the accent's edge and tint; another
  mention of the person here is marked faintly, and when it has a row of its own, its marker goes
  there (`toRow`).

  In a search's row (`match`), the marked card is the result, and a faint one another result, whose
  marker goes to it in the list.

  Reply (`onReply`: in Activity, Search's context and a message's replies) answers it from the dock
  under its list: always there on the mention's own card and on a touch screen, and on the others
  when pointed at or focused; `answering` marks the card being answered. Replies (`onReplies`), at its foot when it has some, shows them.

  The card is the row's stop for the keyboard (ActivityGrid moves between cards); what is inside it,
  links, Reply and Show all, comes after it with Tab.
-->
<script lang="ts">
  import { Avatar, Icon } from '@konjir/browser-ui';
  import { DELETED_ACCOUNT, type Member } from '@konjir/types';
  import MessageBody from './MessageBody.svelte';
  import { isGone, senderName } from './names.ts';
  import { quoteOf, timeOf, type ShownMsg } from './thread.ts';

  interface Props {
    m: ShownMsg;
    members: readonly Member[] | undefined;
    /** What this message answers, if loaded. */
    parent?: ShownMsg;
    /** Its conversation opened at what it answers: where the quote goes. */
    parentHref?: string;
    mark?: 'mention' | 'faint';
    /** A search's row, or a reply's among a message's replies: what is marked is that, not mentions. */
    match?: 'match' | 'reply';
    /** Another row's: its marker goes there. */
    toRow?: () => void;
    /** Answers it from here; none where it can't be answered. */
    onReply?: () => void;
    /** Shows its replies; none where it has none. */
    onReplies?: () => void;
    /** Whether it is the one being answered. */
    answering?: boolean;
    open: boolean;
    onToggle: () => void;
    tabindex: number;
    rowId: string;
    onfocus: () => void;
  }
  let { m, members, parent, parentHref, mark, match, toRow, onReply, onReplies, answering = false, open, onToggle, tabindex, rowId, onfocus }: Props = $props();

  const sender = $derived(members?.find((x) => x.actor === m.from));
  const agent = $derived(sender?.kind === 'agent');
  const gone = $derived(isGone(m.from, m.from_deleted));
  const name = $derived(senderName(m, members));
  const fullDate = $derived(new Date(m.sent_at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));

  // Whether the message is longer than the card: it fades at the foot, and Show all opens it. The
  // card's content box keeps its height, so what is watched is the wrapper inside it, which grows with
  // what loads late (an image, a reference's card) as well as the box itself.
  let over = $state(false);
  const watch = (el: HTMLElement) => {
    const inner = el.firstElementChild as HTMLElement;
    const check = () => { over = inner.offsetHeight > el.clientHeight + 2; };
    const ro = new ResizeObserver(check);
    ro.observe(el);
    ro.observe(inner);
    check();
    return () => ro.disconnect();
  };
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="card" class:mention={mark === 'mention'} class:faint={mark === 'faint'} class:answering class:open class:over={over && !open}
  {tabindex} role="group" data-card={m.id} data-row={rowId} data-testid="card"
  aria-label="{gone ? DELETED_ACCOUNT : name}, {fullDate}{mark === 'mention' ? (match ? `, the ${match}` : ', addressed to you') : mark === 'faint' && match ? ', another match' : ''}" {onfocus}>
  <header>
    <Avatar name={gone ? '?' : agent ? (sender?.owner ?? m.from) : m.from} agent={agent} size={22} />
    <span class="from">{gone ? DELETED_ACCOUNT : name}</span>
    {#if agent}<span class="tag">agent</span>{/if}
    <time datetime={m.sent_at} title={fullDate}>{timeOf(m.sent_at)}</time>
    {#if mark === 'faint'}
      {#if toRow}<button type="button" class="other" onclick={toRow} title={match ? 'Go to this result in the list' : "Go to this mention's own row"} data-testid="to-row">{match ? 'Its result' : 'Its row'}</button>
      {:else}<span class="other" aria-hidden="true">@</span>{/if}
    {/if}
    {#if onReply}<button type="button" class="reply" {tabindex} onclick={onReply} aria-label="Reply to {gone ? DELETED_ACCOUNT : name}" title="Reply (R)" data-testid="card-reply"><Icon name="reply" size={15} weight={2} /></button>{/if}
  </header>
  {#if m.reply_to}<a class="quote" href={parentHref} title={parentHref && 'Go to the original message'} data-testid="quote">{parent ? `${senderName(parent, members)}: ${quoteOf(parent.message, 60)}` : 'Replying to an earlier message'}</a>{/if}
  <div class="content" {@attach watch}>
    <div class="grows"><MessageBody {m} agent={agent} /></div>
  </div>
  {#if over || open || onReplies}
    <div class="foot">
      {#if over || open}<button type="button" class="more" onclick={onToggle} aria-expanded={open} data-testid="show-all">{open ? 'Show less' : 'Show all'}</button>{/if}
      {#if onReplies}<button type="button" class="more replies" {tabindex} onclick={onReplies} aria-haspopup="dialog" aria-label="Replies to {gone ? DELETED_ACCOUNT : name}" data-testid="card-replies"><Icon name="reply" size={13} weight={2} />Replies</button>{/if}
    </div>
  {/if}
</div>

<style>
  .card {
    position: relative; box-sizing: border-box; display: flex; flex-direction: column; gap: 4px;
    width: var(--card-w, 300px); height: var(--card-h, 176px); padding: 10px 12px 8px;
    border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink);
    scroll-snap-align: start; outline: none;
    --msg-measure: 100%;
  }
  .card.open { height: auto; min-height: var(--card-h, 176px); }
  .card:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .card.mention { border-color: var(--accent); background: var(--accent-soft-strong); box-shadow: inset 3px 0 var(--accent); }
  /* Another mention of the person: the accent's edge, faintly, on the card's own surface. */
  .card.faint { border-color: color-mix(in srgb, var(--accent) 40%, var(--line)); box-shadow: inset 3px 0 color-mix(in srgb, var(--accent) 45%, transparent); }
  .card.answering { border-color: var(--accent); }
  header { display: flex; align-items: center; gap: 6px; min-width: 0; flex: none; }
  .from { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; font-size: var(--fs-sm); }
  .tag { flex: none; padding: 0 5px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--question) 16%, transparent); color: var(--question); font-size: var(--fs-xs); font-weight: 600; line-height: 16px; }
  time { flex: none; margin-left: auto; font-size: var(--fs-xs); color: var(--ink-muted); }
  .other { flex: none; display: inline-flex; align-items: center; min-height: 22px; padding: 0 7px; border: 1px solid color-mix(in srgb, var(--accent) 55%, var(--line)); border-radius: var(--r-full); background: none; color: var(--accent); font-size: var(--fs-xs); font-weight: 600; cursor: pointer; }
  button.other:hover { background: var(--accent-soft); }
  .reply { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 22px; margin-right: -4px; padding: 0; border: 0; border-radius: var(--r-sm); background: none; color: var(--ink-muted); cursor: pointer; }
  .reply:hover, .card.answering .reply { background: var(--accent-soft); color: var(--accent); }
  .card.mention .reply { color: var(--accent); }
  .card.mention .reply:hover { background: color-mix(in srgb, var(--accent) 18%, transparent); }
  /* Drawn always, so the keyboard reaches it; seen on another's card when it is pointed at or focused. */
  @media (hover: hover) { .card:not(.mention, .answering, :hover, :focus-within) .reply { opacity: 0; } }
  button.other:focus-visible, .reply:focus-visible, .more:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .quote { flex: none; align-self: flex-start; box-sizing: border-box; max-width: 100%; margin: 0; padding-left: 7px; border-left: 3px solid var(--line-strong); font-size: var(--fs-xs); color: var(--ink-muted); text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .quote:any-link:hover { border-left-color: var(--accent); color: var(--ink); text-decoration: underline; }
  .quote:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .content { flex: 1; min-height: 0; overflow: hidden; font-size: var(--fs-sm); }
  .grows { display: flow-root; }
  .content :global(.body), .content :global(.md) { font-size: var(--fs-sm); line-height: 1.4; }
  .card.open .content { overflow: visible; }
  .card.over .content { mask-image: linear-gradient(to bottom, #000 calc(100% - 36px), transparent); }
  .foot { flex: none; display: flex; align-items: center; gap: 16px; }
  .replies { display: inline-flex; align-items: center; gap: 4px; }
  .more { flex: none; min-height: 24px; margin: 0; padding: 0 2px; border: 0; background: none; color: var(--accent); font-size: var(--fs-xs); font-weight: 700; cursor: pointer; }
  .more:hover { text-decoration: underline; }
  /* A phone's finger gets --tap's reach without the card giving up its words: a larger hit area around each. */
  @media (pointer: coarse) { .more, .reply, button.other { position: relative; } .more::after, .reply::after, button.other::after { content: ''; position: absolute; inset: -10px -8px; } }
</style>
