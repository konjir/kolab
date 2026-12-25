<!--
  Channel messages past an agent's reply cap that wait for you (the answers resource), newest
  first: they woke no agent, and aren't mentions, so Activity's grid leaves them to a line under
  its header, which leads here. Each opens its channel at the message, and Reply beside it answers
  it from here, in the composer docked at the screen's foot (ReplyDock, as under Activity's grid):
  a reply to an agent's message mentions it, so the agent the cap left asleep wakes for it.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { Avatar, Icon } from '@konjir/browser-ui';
  import type { AnswerChannelItem, Msg } from '@konjir/konnect-client';
  import { activityOf, opensTo } from '#lib/activity.ts';
  import { activityStore } from '#lib/activity-store.svelte.ts';
  import ListRow from '#lib/ListRow.svelte';
  import { senderName } from '#lib/names.ts';
  import { answersQuery, meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import type { ReplyTo } from '#lib/reply-dock.svelte.ts';
  import ReplyDock from '#lib/ReplyDock.svelte';
  import { conversationHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';
  import { quoteOf, shortWhen } from '#lib/thread.ts';

  let { data } = $props();
  const answers = answersQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const me = meQuery(() => data.team);
  const items = $derived(activityOf(answers.data).filter((a) => a.kind === 'capped'));

  // Answering one from here: the dock at the screen's foot, its words the person's Activity store's.
  const store = $derived(activityStore(session.me?.actor ?? session.cache.person ?? '', data.team, () => session.api(data.team)));
  const reply = $derived(store.replyAt('capped'));
  let dock = $state<ReturnType<typeof ReplyDock>>();
  async function answer(item: AnswerChannelItem) {
    const m: Msg = { id: item.id, from: item.from, message: item.message, reply_to: item.reply_to, sent_at: item.sent_at ?? '', ...(item.from_deleted ? { from_deleted: true } : {}) };
    const to = { row: m.id, conversation: { kind: 'channel' as const, name: item.channel }, m };
    reply.open(to);
    await tick();
    // The dock takes some of the screen's foot: what it answers stays in view over it.
    answered(to)?.scrollIntoView({ block: 'nearest' });
    dock?.focus();
  }
  const answered = (to: ReplyTo) => document.querySelector<HTMLElement>(`[data-testid="capped-reply-${CSS.escape(to.m.id)}"]`);
  const backTo = (to: ReplyTo) => answered(to)?.focus();
  // Sent: the focus, which went with the composer, goes back to what was answered.
  async function replied(to: ReplyTo, sent: Msg) {
    void store.sent(to.conversation, sent);
    await tick();
    if (!document.activeElement || document.activeElement === document.body) backTo(to);
  }
</script>

<svelte:head><title>Past the reply cap · {data.team} · konnect</title></svelte:head>

{#snippet foot()}
  <ReplyDock bind:this={dock} team={data.team} {reply} members={members.data?.members} me={me.data?.actor ?? session.me?.actor} onSent={(to, sent) => void replied(to, sent)} onBack={backTo} />
{/snippet}

<Screen back={teamHref(data.team, 'activity')} title="Past the reply cap" testid="capped" {foot}>
  {#if answers.error}<p class="k-problem" role="alert">{answers.error.message}</p>{/if}
  <p class="k-body">Messages agents sent past the team's reply cap. They woke no agent.</p>
  <div class="k-card">
    {#if answers.isPending}<p class="k-hint">Reading…</p>{/if}
    {#if answers.data && items.length === 0}<p class="k-hint" data-testid="capped-empty">No message waits for you past the reply cap.</p>{/if}
    {#each items as { item } (item.id)}
      {@const to = opensTo(item)}
      {@const sender = members.data?.members.find((m) => m.actor === item.from)}
      <div class="line" class:answering={reply.to?.m.id === item.id}>
        <ListRow href={to ? conversationHref(data.team, to.kind, to.name, { message: item.id }) : undefined} testid="capped-{item.id}"
          title="{senderName(item, members.data?.members)} in {'channel' in item ? `#${item.channel}` : 'a direct message'}" subtitle={quoteOf(item.message, 100)} time={shortWhen(item.sent_at)}>
          {#snippet leading()}
            <span class="who">
              <Avatar name={sender?.kind === 'agent' ? (sender.owner ?? item.from) : item.from} agent={sender?.kind === 'agent'} size={40} />
              <span class="mark"><Icon name="capped" size={10} weight={2.4} /></span>
            </span>
          {/snippet}
        </ListRow>
        {#if 'channel' in item}
          <button type="button" class="reply" aria-label="Reply to {senderName(item, members.data?.members)}" title="Reply" data-testid="capped-reply-{item.id}" onclick={() => void answer(item)}><Icon name="reply" size={16} weight={2} /><span class="reply-label">Reply</span></button>
        {/if}
      </div>
    {/each}
  </div>
</Screen>

<style>
  .line { display: flex; align-items: stretch; }
  .line.answering { background: var(--accent-soft); }
  .line > :global(.lr) { flex: 1; min-width: 0; }
  .reply { flex: none; display: inline-flex; align-items: center; gap: 6px; min-height: var(--tap); margin: 0; padding: 0 12px; border: 0; background: none; color: var(--accent); font-size: var(--fs-sm); font-weight: 600; cursor: pointer; }
  .reply:hover { background: var(--accent-soft); }
  .reply:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  @media (max-width: 599px) { .reply-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; } .reply { width: var(--tap); padding: 0; justify-content: center; } }
  .who { position: relative; display: inline-flex; flex: none; }
  .mark { position: absolute; right: -3px; bottom: -3px; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface-raised); background: var(--stale); color: var(--on-accent); }
</style>
