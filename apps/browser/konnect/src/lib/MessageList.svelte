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
  first message under the day's name; a reply with the start of what it answers; an agent's
  message as markdown. Pointing at a row offers Reply and Copy. A message that carries an artifact's
  link (@konjir/browser-artifacts' artifactInMessage) shows its words and the artifact's card; one
  that carries uploads' links (@konjir/browser-uploads' uploadsInMessage), its words and its files.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Avatar, Icon } from '@konjir/browser-ui';
  import { ArtifactCard, artifactInMessage } from '@konjir/browser-artifacts';
  import { MessageUploads, uploadsInMessage } from '@konjir/browser-uploads';
  import { DELETED_ACCOUNT, type Member } from '@konjir/types';
  import Markdown from './Markdown.svelte';
  import { isGone, senderName } from './names.ts';
  import { memberHref } from './routes.ts';
  import { dayLabel, quoteOf, startsDay, startsGroup, timeOf, type ShownMsg } from './thread.ts';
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
    /** "Jump to the newest": the parent leaves the message, if the list is opened at one; else the list scrolls there. */
    jumpToNewest: () => void;
    onReply?: (m: ShownMsg) => void;
    onRetry?: (m: ShownMsg) => void;
    /** Whether the list is placed and at its newest end, for the parent (to mark what is read). */
    atNewest?: boolean;
    /** What shows while there are no messages. */
    empty: string;
    /** Saves a code block of an agent's message as an artifact. */
    onSaveCode?: (code: string, language: string) => void;
  }
  let { team, messages, members, at, view, hasOlder, hasNewer, loadingOlder, loadingNewer, loadOlder, loadNewer, jumpToNewest, onReply, onRetry, atNewest = $bindable(false), empty, onSaveCode }: Props = $props();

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
    if (!scroller || !messages.length || untrack(() => placedFor) === v) return;
    const i = at ? messages.findIndex((m) => m.id === at) : -1;
    const done = () => { placedFor = v; };
    if (i >= 0) list.instance.scrollToIndex(i, { align: 'center', onSettled: done });
    else list.instance.scrollToEnd({ onSettled: done });
    // A conversation shorter than its view has nowhere to scroll, and the virtualizer settles no scroll
    // there: once its rows are measured and they fit, it is placed as it stands.
    const el = scroller;
    const fits = setTimeout(() => { if (el.scrollHeight <= el.clientHeight + 1) done(); }, 250);
    return () => clearTimeout(fits);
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

  const byActor = $derived(new Map((members ?? []).map((m) => [m.actor, m])));
  const byId = $derived(new Map(messages.map((m) => [m.id, m])));
  const copy = (m: ShownMsg) => void navigator.clipboard?.writeText(m.message).catch(() => undefined);
</script>

<div class="frame">
  <div class="scroller" bind:this={scroller} data-testid="message-list" data-placed={placed} data-count={messages.length}>
    {#if !messages.length}<p class="empty">{empty}</p>{/if}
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
        {@const art = artifactInMessage(m.message, team)}
        {@const files = uploadsInMessage(art ? art.words : m.message, team)}
        {@const words = files ? files.words : art ? art.words : m.message}
        <article
          class="row"
          class:head
          class:marked={m.id === at}
          class:pending={m.pending === 'sending'}
          data-index={row.index}
          data-id={m.id}
          data-testid="message"
          style:transform="translateY({row.start}px)"
          {@attach list.measure}
        >
          {#if startsDay(m, before)}<div class="day"><span>{dayLabel(m.sent_at)}</span></div>{/if}
          <div class="msg">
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
                </header>
              {/if}
              {#if m.reply_to}<p class="quote">{parent ? `${senderName(parent, members)}: ${quoteOf(parent.message)}` : 'Replying to an earlier message'}</p>{/if}
              {#if words}{#if agent}<Markdown source={words} {onSaveCode} />{:else}<p class="body">{words}</p>{/if}{/if}
              {#if art}<ArtifactCard id={art.ref.id} version={art.ref.version} />{/if}
              {#if files}<MessageUploads refs={files.refs} />{/if}
              {#if m.capped}<p class="note stale">Past the agent reply cap: it woke no agent.</p>{/if}
              {#if m.pending === 'sending'}<p class="note">Sending…</p>{/if}
              {#if m.pending === 'failed'}
                <button type="button" class="note failed" onclick={() => onRetry?.(m)} data-testid="retry"><Icon name="failed" size={14} /> Not sent. Retry</button>
              {/if}
            </div>
            {#if !m.pending}
              <div class="actions">
                {#if onReply}<button type="button" aria-label="Reply" title="Reply" onclick={() => onReply(m)} data-testid="reply"><Icon name="reply" size={16} /></button>{/if}
                <button type="button" aria-label="Copy" title="Copy" onclick={() => copy(m)}><Icon name="copy" size={16} /></button>
              </div>
            {/if}
          </div>
        </article>
      {/each}
    </div>
  </div>
  {#if loadingOlder}<p class="loading top" role="status">Loading older messages…</p>{/if}
  {#if loadingNewer}<p class="loading bottom" role="status">Loading newer messages…</p>{/if}
  {#if away}
    <button type="button" class="jump" onclick={toNewest} data-testid="jump-newest">
      {#if hasNewer}You're reading older messages. <strong>Jump to the newest</strong>{:else}<strong>Jump to the newest</strong>{/if}
    </button>
  {/if}
</div>

<style>
  .frame { position: relative; flex: 1; min-height: 0; display: flex; }
  .scroller { flex: 1; overflow-y: auto; overflow-anchor: none; contain: strict; }
  .sizer { position: relative; width: 100%; }
  .empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; margin: 0; padding: 24px; color: var(--ink-muted); text-align: center; }
  .row { position: absolute; top: 0; left: 0; width: 100%; box-sizing: border-box; padding: 2px 0; }
  .row.head { padding-top: 10px; }
  .row:last-child { padding-bottom: 12px; }
  .msg { position: relative; display: flex; gap: 10px; padding: 2px 16px; }
  .msg:hover { background: color-mix(in srgb, var(--accent-soft) 45%, transparent); }
  .row.marked .msg { background: var(--accent-soft); box-shadow: inset 3px 0 var(--accent); }
  .row.pending .content { opacity: 0.7; }
  .day { display: flex; align-items: center; gap: 12px; padding: 8px 16px 6px; color: var(--ink-muted); font-size: 12px; font-weight: 600; }
  .day::before, .day::after { content: ''; flex: 1; height: 1px; background: var(--line); }
  .gutter { flex: none; width: 36px; }
  .gutter a { display: block; }
  .side-time { display: block; visibility: hidden; padding-top: 3px; font-size: 10px; color: var(--ink-muted); text-align: right; white-space: nowrap; }
  .msg:hover .side-time { visibility: visible; }
  .content { flex: 1; min-width: 0; }
  header { display: flex; align-items: baseline; gap: 6px; margin-bottom: 1px; }
  .from { font-weight: 700; font-size: 15px; color: var(--ink); text-decoration: none; }
  a.from:hover { text-decoration: underline; color: var(--ink); }
  .tag { align-self: center; padding: 0 4px; border: 1px solid var(--line); border-radius: 4px; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-muted); }
  time { font-size: 12px; color: var(--ink-muted); }
  .body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 15px; line-height: 1.45; }
  .content :global(.md) { font-size: 15px; line-height: 1.45; }
  .quote { margin: 0 0 2px; padding-left: 8px; border-left: 3px solid var(--line); font-size: 13px; color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .note { margin: 2px 0 0; font-size: 12px; color: var(--ink-muted); }
  .note.stale { color: var(--stale); }
  button.note.failed { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: var(--boundary); cursor: pointer; }
  .actions { position: absolute; top: -12px; right: 16px; display: none; gap: 2px; padding: 2px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15); }
  .row:first-child .actions { top: 2px; }
  .msg:hover .actions, .actions:focus-within { display: flex; }
  .actions button { display: inline-flex; padding: 5px; border: 0; border-radius: 4px; background: none; color: var(--ink-muted); cursor: pointer; }
  .actions button:hover { background: var(--accent-soft); color: var(--ink); }
  .loading { position: absolute; left: 50%; transform: translateX(-50%); margin: 0; padding: 4px 12px; border-radius: 999px; background: var(--surface-raised); border: 1px solid var(--line); font-size: 12px; color: var(--ink-muted); z-index: 1; pointer-events: none; }
  .loading.top { top: 8px; }
  .loading.bottom { bottom: 8px; }
  .jump { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 2; display: inline-flex; gap: 6px; align-items: center; max-width: calc(100% - 32px); padding: 7px 14px; border: 1px solid var(--line-strong); border-radius: 999px; background: var(--surface-raised); color: var(--ink); font-size: 13px; cursor: pointer; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.2); white-space: nowrap; }
  .jump strong { color: var(--accent); }
  @media (hover: none) { .actions { display: none !important; } }
</style>
