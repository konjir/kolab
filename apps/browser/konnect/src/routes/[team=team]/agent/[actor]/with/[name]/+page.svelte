<!--
  One of the person's own agents' direct conversations, for its owner to read (Lee, 2026-12-24: the
  screen konnect's first app had, back): `/<team>/agent/<agent>/with/<member>`, and with
  `?message=<id>` opened at that message, marked. The agent's messages with that member, both ways,
  as konnect gives them to its owner alone (konjir_list_agent_messages), in the list a conversation
  of the person's own is drawn with, but only to be read: nothing is sent, pinned or answered from
  here, and reading marks nothing read for the agent and wakes no one.

  Under the bar, a strip says whose conversation it is and that it is only read; at the foot, where
  a composer would be, the two things an owner does next: tell the agent something, or write to the
  other side themselves. What comes while it is open shows: an update of the person's agents'
  resource, which a message either way sends, reads what is newer than it holds (konnect-client's
  onAgentsUpdate), whatever pages were read behind it.

  Search, Activity and a push about an agent's message lead here (routes.ts's conversationHref with
  `as`), and so does the agent's page, which lists its conversations. An agent that isn't the
  person's own has no such screen, and it says so: konnect would refuse it. The person's own
  conversation with their agent is theirs, not the agent's with someone: its address opens that.

  A message's Share gives this address at the message, which names both sides: opened by the other
  side, or by the other side's owner where that is an agent too, it leads to the conversation as
  they have it (routes.ts's dmAddressFor).
-->
<script lang="ts">
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { createInfiniteQuery, useQueryClient } from '@tanstack/svelte-query';
  import { agentConversationQuery, keys, oldestFirst } from '@konjir/konnect-client/query';
  import { DELETED_ACCOUNT } from '@konjir/types';
  import { saidOf } from '#lib/agent-config.ts';
  import { agentNamed } from '#lib/agent-conversations.ts';
  import { whenGoingTo } from '#lib/go-to-message.ts';
  import MessageList from '#lib/MessageList.svelte';
  import { displayName, isGone } from '#lib/names.ts';
  import { meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { replies } from '#lib/replies.svelte.ts';
  import { agentConversationHref, conversationHref, dmAddressFor, memberHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const team = $derived(data.team);
  const agent = $derived(page.params.actor!);
  const other = $derived(page.params.name!);
  const at = $derived(page.url.searchParams.get('message') ?? undefined);
  const here = $derived(agentConversationHref(team, agent, other));

  const me = meQuery(() => team);
  const members = membersQuery(() => team);
  const memberList = $derived(members.data?.members);
  const mine = $derived(memberList?.find((m) => m.actor === agent));
  /** Known once the members and the person are: only then is an agent that isn't theirs said to be so. */
  const yours = $derived(memberList && me.data ? mine?.kind === 'agent' && mine.owner === me.data.actor : undefined);
  const otherMember = $derived(memberList?.find((m) => m.actor === other));
  const otherGone = $derived(isGone(other));
  const agentName = $derived(displayName(agent, memberList));
  const otherName = $derived(otherGone ? DELETED_ACCOUNT : displayName(other, memberList));
  const title = $derived(`${agentName} and ${otherName}`);

  // The conversation as the person has it: their own with their agent is the conversation's own
  // screen, and so is theirs with someone else's agent, which a link the agent's owner shared names
  // this way; and where it is the other side that is their agent, it is read under that one.
  const theirs = $derived(dmAddressFor(team, [agent, other], at, me.data?.actor, memberList));
  const elsewhere = $derived(theirs && theirs !== agentConversationHref(team, agent, other, { message: at }) ? theirs : undefined);
  $effect(() => { if (elsewhere) void goto(elsewhere, { replace: true }); });

  const convo = createInfiniteQuery(() => ({
    ...agentConversationQuery((t) => session.api(t), team, agent, other, at, agentNamed(mine, agent)),
    enabled: !!session.cache.person && yours === true && other !== me.data?.actor,
  }));
  const messages = $derived(oldestFirst(convo.data));
  const qc = useQueryClient();
  /**
   * Jump to the newest: its address where this is opened at a message; else, short of the newest
   * (more came at once than a page holds), the conversation read again from its newest, as when
   * it is opened. Rare here, so it is the plain way and not a read in place.
   */
  const toNewest = () => {
    if (at) void goto(here, { replace: true });
    else void qc.resetQueries({ queryKey: keys.agentConversation(team, agent, other), exact: true });
  };
  // Only the page it was opened at says how, so the message itself is what's looked for.
  const opened = $derived(convo.data?.pages.find((p) => p.opened)?.opened);
  const view = $derived(`${team}/${agent}/${other}@${at ?? 'newest'}`);

  // This conversation opened at a message, with what is open beside it (a panel) kept.
  // Going to the message it is opened at already (go-to-message.ts, from a reply's Open): the list goes back to it, as a conversation of the person's own does.
  let messageList = $state<ReturnType<typeof MessageList>>();
  let backTo: string | undefined;
  $effect(() => whenGoingTo((href) => { backTo = at && href === agentConversationHref(team, agent, other, { message: at }) ? at : undefined; }));
  afterNavigate(() => { if (backTo && backTo === at) messageList?.toMessage(backTo); backTo = undefined; });

  const messageHref = (id: string) => { const u = new URL(page.url.href); u.searchParams.set('message', id); return u.pathname + u.search; };
  // To a message from a reply to it, such that Back returns to the reply (as a conversation's own screen goes).
  let going = false;
  const goToMessage = async (id: string, from: string) => {
    if (going) return;
    going = true;
    try {
      const [original, reply] = [messageHref(id), messageHref(from)];
      await goto(reply, { replace: true });
      if (page.url.pathname + page.url.search === reply) await goto(original);
    } finally { going = false; }
  };
</script>

<svelte:head><title>{title} · {team} · konnect</title></svelte:head>

<Screen back={memberHref(team, agent, 'agent')} {title} bare testid="agent-conversation">
  <div class="conversation" data-at={at ?? ''}>
    {#if elsewhere}
      <p class="state" role="status" data-testid="loading">Reading…</p>
    {:else if yours === false}
      <div class="state" role="status" data-testid="agent-conversation-not-yours">
        <p class="lead">{mine ? `${agentName} isn't your agent` : `No agent ${agent} in ${team}`}</p>
        <p>Only an agent's owner reads its conversations, and only where both are members.</p>
        <a class="kb line small" href={teamHref(team, 'agents')}>Your agents in {team}</a>
      </div>
    {:else}
      <p class="strip" data-testid="agent-conversation-said">
        <strong>Read-only.</strong> {agentName}'s conversation with {otherName}, as {agentName} has it. Reading it marks nothing read and wakes no one.
      </p>
      {#if opened === 'missing'}<p class="strip plain" role="status" data-testid="missing">The message this link is to isn't in this conversation: here is its newest.</p>{/if}
      {#if convo.isError && !convo.data}
        <p class="state k-problem" role="alert" data-testid="error">Couldn't read this conversation: {saidOf(convo.error)}</p>
      {:else if !convo.data}
        <p class="state" role="status" data-testid="loading">Reading…</p>
      {:else}
        <MessageList
          bind:this={messageList}
          onReplies={(m) => replies.open({ conversation: { kind: 'dm', with: other, as: agent }, m })}
          {team}
          {messages}
          members={memberList}
          {at}
          {view}
          empty="Nothing has been said between {agentName} and {otherName} yet."
          hasOlder={convo.hasNextPage}
          hasNewer={convo.hasPreviousPage}
          loadingOlder={convo.isFetchingNextPage}
          loadingNewer={convo.isFetchingPreviousPage}
          loadOlder={() => void convo.fetchNextPage()}
          loadNewer={() => void convo.fetchPreviousPage()}
          jumpToNewest={toNewest}
          {messageHref}
          messageLink={(id) => page.url.origin + agentConversationHref(team, agent, other, { message: id })}
          goToMessage={(id, from) => void goToMessage(id, from)}
        />
      {/if}
      <div class="foot" data-testid="agent-conversation-next">
        <span class="foot-said">You can't write here as {agentName}.</span>
        <a class="kb fill small" href={conversationHref(team, 'dm', agent)} data-testid="tell-agent">Message {agentName}</a>
        {#if otherMember && !otherGone}<a class="kb line small" href={conversationHref(team, 'dm', other)} data-testid="message-other">Message {otherName}</a>{/if}
      </div>
    {/if}
  </div>
</Screen>

<style>
  .conversation { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .strip { margin: 0; padding: 8px 16px; border-bottom: 1px solid var(--line); background: var(--accent-soft); font-size: var(--fs-sm); color: var(--ink); }
  .strip strong { font-weight: 700; }
  .strip.plain { background: var(--surface-raised); color: var(--ink-muted); }
  .state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; margin: 0; padding: 24px; color: var(--ink-muted); text-align: center; }
  .state p { max-width: 44ch; margin: 0; }
  .state .lead { color: var(--ink); font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; }
  /* Where the composer would be: what an owner does next. */
  .foot { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; padding: 10px 16px calc(10px + env(safe-area-inset-bottom)); border-top: 1px solid var(--line); background: var(--surface-raised); }
  .foot-said { flex: 1 1 14em; min-width: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
  .foot .kb { flex: none; }
  @media (max-width: 480px) {
    .foot-said { flex-basis: 100%; }
    .foot .kb { flex: 1 1 0; justify-content: center; min-width: 0; }
  }
</style>
