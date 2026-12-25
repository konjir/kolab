<!--
  The replies to one message (Replies.svelte): its start, then each message that answers it, oldest
  first, in Search's rows: who, when and its words whole, Open (its conversation at it), Show
  context (the conversation around it, MatchContext) and, for one with replies of its own, Replies.
  Read when opened (konjir_list_replies), a page at a time, and again by a live update while shown;
  what was read before shows at once. It marks nothing read. Reply (`onAnswer`), on the message, on
  each reply and on a card of a context, answers it from the dialog's dock; none in a conversation
  that can't be answered (activity-grid.ts's answerable).
-->
<script lang="ts">
  import { Avatar, Icon } from '@konjir/browser-ui';
  import { itemsContext } from '@konjir/browser-items';
  import { KonnectRefused, type Msg } from '@konjir/konnect-client';
  import { keys, whenAgentsUpdate } from '@konjir/konnect-client/query';
  import { createInfiniteQuery, useQueryClient } from '@tanstack/svelte-query';
  import { SvelteSet } from 'svelte/reactivity';
  import { answerRow, answerable } from './activity-grid.ts';
  import { activityStore } from './activity-store.svelte.ts';
  import MatchContext from './MatchContext.svelte';
  import { MatchContexts, contextId } from './match-context.svelte.ts';
  import MessageBody from './MessageBody.svelte';
  import { isGone, senderName } from './names.ts';
  import { membersQuery } from './queries.svelte.ts';
  import { replies, type RepliesOf } from './replies.svelte.ts';
  import type { ReplyTo } from './reply-dock.svelte.ts';
  import { conversationHref } from './routes.ts';
  import { session } from './session.svelte.ts';
  import { isLong, quoteOf, shortWhen } from './thread.ts';

  interface Props {
    team: string;
    of: RepliesOf;
    /** What is being answered from the dialog, if anything: its line, or its card, is marked. */
    answering?: ReplyTo;
    /** Answers a message from the dialog's dock: `row`, where from (`asked`, the message shown; `line:<id>`, a reply's own line; or a reply's row of the grid's, for a card of its context). */
    onAnswer: (row: string, m: Msg) => void;
  }
  let { team, of, answering, onAnswer }: Props = $props();
  const qc = useQueryClient();
  const items = itemsContext();
  const members = membersQuery(() => team);
  const memberList = $derived(members.data?.members);
  const c = $derived(of.conversation);

  const query = createInfiniteQuery(() => ({
    queryKey: keys.replies(team, of.m.id, !!of.cleared),
    enabled: !!session.cache.person,
    staleTime: 0,
    // Refused (its channel deleted, the conversation cleared), it isn't tried again by itself.
    retry: (n: number, e: Error) => !(e instanceof KonnectRefused) && n < 1,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => (await session.api(team)).replies(of.m.id, { cursor: pageParam, cleared: !!of.cleared }),
    getNextPageParam: (last: { next?: string }) => last.next,
  }));
  // An agent's conversation changes with the agents' resource, not the person's answers.
  $effect(() => { if (c.kind === 'dm' && c.as) return whenAgentsUpdate(team, () => void query.refetch()); });
  const refused = $derived(query.error instanceof KonnectRefused);
  const list = $derived(refused ? [] : (query.data?.pages.flatMap((p) => p.messages) ?? []));
  $effect(() => { items.prefetch(qc, list.map((m) => m.message)); });

  const store = $derived(activityStore(session.me?.actor ?? session.cache.person ?? '', team, () => session.api(team)));
  const contexts = new MatchContexts(() => store);
  const unfolded = new SvelteSet<string>();

  const byActor = $derived(new Map((memberList ?? []).map((m) => [m.actor, m])));
  // None in a conversation with a deleted account. One of the person's agents' opens as its owner reads it.
  const href = (m: Msg) => (c.kind === 'channel' ? conversationHref(team, 'channel', c.name, { message: m.id })
    : isGone(c.with) ? undefined : conversationHref(team, 'dm', c.with, { message: m.id, ...(c.as ? { as: c.as } : {}) }));
  const canAnswer = $derived(answerable(c, of.m));
  const into = (m: Msg) => replies.into({ conversation: c, m, cleared: of.cleared });
  // The message whose replies these are, met again in a context: they are here, from the top.
  let scroller = $state<HTMLElement>();
  const fromContext = (m: Msg) => { if (m.id === of.m.id) scroller?.scrollTo({ top: 0 }); else replies.into({ conversation: c, m }); };
</script>

{#snippet who(m: Msg)}
  {@const sender = byActor.get(m.from)}
  <span class="meta"><strong>{senderName(m, memberList)}</strong>{#if sender?.kind === 'agent'}<span class="tag">agent</span>{/if}<time datetime={m.sent_at} title={new Date(m.sent_at).toLocaleString()}>{shortWhen(m.sent_at)}</time></span>
{/snippet}
{#snippet face(m: Msg)}
  {@const sender = byActor.get(m.from)}
  <Avatar name={isGone(m.from, m.from_deleted) ? '?' : sender?.kind === 'agent' ? (sender.owner ?? m.from) : m.from} agent={sender?.kind === 'agent'} size={24} />
{/snippet}

<div class="scroll" bind:this={scroller} data-testid="replies-scroll">
  <div class="asked" class:answering={answering?.row === 'asked'} data-testid="replies-of">
    {@render face(of.m)}
    <div class="text">
      {@render who(of.m)}<p class="start">{quoteOf(of.m.message, 280)}</p>
      {#if canAnswer}<div class="acts"><button type="button" class="act" onclick={() => onAnswer('asked', of.m)} aria-label="Reply to {senderName(of.m, memberList)}" data-answers={of.m.id} data-testid="replies-of-reply"><Icon name="reply" size={14} weight={2} />Reply</button></div>{/if}
    </div>
  </div>
  {#if query.isError && (refused || !query.data)}
    <div class="note">
      <p class="k-problem" role="alert" data-testid="replies-problem">Couldn't read the replies: {query.error?.message}</p>
      {#if !refused}<button type="button" class="kb line small" onclick={() => void query.refetch()} data-testid="replies-retry">Try again</button>{/if}
    </div>
  {:else if query.isPending}
    <p class="note k-hint" role="status">Reading…</p>
  {:else if !list.length}
    <p class="note k-hint" role="status" data-testid="replies-none">There are no replies here any more.</p>
  {:else}
    <p class="count" role="status" data-testid="replies-count">{list.length}{query.hasNextPage ? '+' : ''} {list.length === 1 && !query.hasNextPage ? 'reply' : 'replies'}</p>
    <ul class="k-card list">
      {#each list as m (m.id)}
        {@const agent = byActor.get(m.from)?.kind === 'agent'}
        {@const state = contexts.state(m.id)}
        {@const row = answerRow(m, c)}
        {@const to = href(m)}
        {@const long = isLong(m.message)}
        {@const folded = long && !unfolded.has(m.id)}
        <li class:opened={!!state || answering?.row === `line:${m.id}`} data-id={m.id} data-testid="reply-line">
          <div class="line">
            {@render face(m)}
            <div class="text">
              {@render who(m)}
              <MessageBody {m} {agent} fold={long ? { folded, toggle: () => { if (folded) unfolded.add(m.id); else unfolded.delete(m.id); } } : undefined} />
              <div class="acts">
                {#if canAnswer}<button type="button" class="act" onclick={() => onAnswer(`line:${m.id}`, m)} aria-label="Reply to {senderName(m, memberList)}" data-answers={m.id} data-testid="reply-line-reply"><Icon name="reply" size={14} weight={2} />Reply</button>{/if}
                {#if to}<a class="act" href={to} data-testid="reply-line-open"><Icon name="open" size={14} weight={2} />Open</a>{/if}
                <!-- What was cleared has no context: that is read as Activity reads, after the mark. -->
                {#if !of.cleared || m.id > of.cleared}<button type="button" class="act" aria-expanded={!!state} aria-controls={contextId(row)} onclick={(e) => void contexts.toggle(row, e)} data-testid="reply-line-context"><Icon name="cards" size={14} weight={2} />{state ? 'Hide context' : 'Show context'}</button>{/if}
                {#if m.has_replies || store.replied.has(m.id)}<button type="button" class="act" onclick={() => into(m)} aria-label="Replies to {senderName(m, memberList)}" data-testid="reply-line-replies"><Icon name="reply" size={14} weight={2} />Replies</button>{/if}
              </div>
            </div>
          </div>
          {#if state}<MatchContext {team} {row} {state} {store} members={memberList} onReplies={(_, x) => fromContext(x)}
            onReply={canAnswer ? (r, x) => onAnswer(r.id, x) : undefined} answering={answering?.row === row.id ? answering.m.id : undefined} />{/if}
        </li>
      {/each}
    </ul>
    {#if query.hasNextPage}
      <button type="button" class="kb line small more" disabled={query.isFetchingNextPage} onclick={() => void query.fetchNextPage()} data-testid="replies-more">{query.isFetchingNextPage ? 'Reading more…' : 'More replies'}</button>
    {/if}
  {/if}
</div>

<style>
  .scroll { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; overscroll-behavior: contain; padding: 14px 18px 18px; --msg-measure: 100%; }
  .scroll > * { flex: none; }
  .asked { display: flex; gap: 10px; padding: 0 0 0 12px; border-left: 3px solid var(--line-strong); color: var(--ink-muted); }
  .asked.answering { border-left-color: var(--accent); }
  .start { margin: 0; font-size: var(--fs-sm); line-height: 1.4; overflow-wrap: anywhere; }
  .count { margin: 4px 0 0; font-size: var(--fs-sm); font-weight: 600; color: var(--ink-muted); }
  .note { margin: 4px 0; display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
  .list { margin: 0; padding: 0; list-style: none; }
  .line { display: flex; gap: 10px; padding: 10px 14px; }
  li + li { border-top: 1px solid var(--line); }
  li.opened > .line { background: var(--accent-soft); }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .meta { display: flex; align-items: baseline; gap: 8px; color: var(--ink); }
  .meta strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-sm); }
  .tag { flex: none; padding: 0 5px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--question) 16%, transparent); color: var(--question); font-size: var(--fs-xs); font-weight: 600; line-height: 16px; }
  time { flex: none; margin-left: auto; font-size: var(--fs-xs); color: var(--ink-muted); }
  .acts { display: flex; flex-wrap: wrap; gap: 0 14px; margin-top: 2px; }
  .act { position: relative; display: inline-flex; align-items: center; gap: 5px; min-height: 28px; padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: var(--fs-sm); font-weight: 600; text-decoration: none; cursor: pointer; }
  .act:hover { text-decoration: underline; }
  .act:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .more { align-self: center; }
  @media (pointer: coarse) { .act { min-height: var(--tap); } }
  @media (max-width: 599px) { .scroll { padding: 12px 12px 16px; } }
</style>
