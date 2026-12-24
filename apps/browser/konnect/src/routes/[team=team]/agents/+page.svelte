<!--
  Agents: a live board of the person's own agents in the team (docs/plans/konnect-control-board.md,
  step 1), a row each from konjir_list_my_agents_status, which the agents' resource keeps live:
  its state, its name (opening its page), what it needs of them, what it runs with, its newest
  message's time, and a way to message it. Those that need the person are first, then the running,
  then the stopped. Above it, Get start command, a dialog (RunCommand) that reads nothing until it is
  opened; under it, what an agent of theirs is told, in the order it is told it: the team's
  guidance, their instructions, and their profiles.
  Teammates' agents aren't here: they are in Chats, under their owners.
-->
<script lang="ts">
  import { Icon, presenceOf } from '@konjir/browser-ui';
  import { boardOrder, boardRuns, needsOf, stateWord } from '#lib/agent-config.ts';
  import { displayName } from '#lib/names.ts';
  import { membersQuery, myAgentsQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, memberHref, teamHref } from '#lib/routes.ts';
  import RunCommand from '#lib/config/RunCommand.svelte';
  import Screen from '#lib/Screen.svelte';
  import { shortWhen } from '#lib/thread.ts';

  let { data } = $props();
  const members = membersQuery(() => data.team);
  const status = myAgentsQuery(() => data.team);
  const nameOf = (agent: string) => displayName(agent, members.data?.members);
  const board = $derived(boardOrder(status.data?.agents ?? [], (a) => nameOf(a.agent)));
  /** The button the start command was opened from, while it is open. */
  let starting = $state<HTMLElement>();
</script>

<svelte:head><title>Agents · {data.team} · konnect</title></svelte:head>

<Screen title="Agents" testid="agents">
  <section class="k-section">
    <div class="top">
      <h2 class="k-section-title">Your agents in {data.team}</h2>
      <button type="button" class="kb fill small" data-testid="start-agent" onclick={(e) => { starting = e.currentTarget; }}>Get start command</button>
    </div>
    {#if board.length}
      <div class="k-card" data-testid="my-agents">
        {#each board as a (a.agent)}
          {@const needs = needsOf(a)}
          {@const runs = boardRuns(a)}
          {@const name = nameOf(a.agent)}
          <div class="k-row agent" data-testid="my-agent-{a.agent}">
            <span class="state" data-testid="my-agent-state-{a.agent}"><span class="dot {presenceOf(a.state)}"></span>{stateWord(a.state)}</span>
            <a class="name" href={memberHref(data.team, a.agent, 'agent')} data-testid="my-agent-open-{a.agent}">{name}</a>
            <span class="says" class:none={!needs.length && !runs}>
              {#if needs.length}<span class="needs" data-testid="my-agent-needs-{a.agent}">{needs.join(' · ')}</span>{/if}
              {#if runs}<span class="runs" data-testid="my-agent-runs-{a.agent}">{runs}</span>{/if}
            </span>
            <span class="when" data-testid="my-agent-last-{a.agent}">{shortWhen(a.last?.at) ?? ''}</span>
            <a class="kb line small" href={conversationHref(data.team, 'dm', a.agent)} aria-label="Message {name}" data-testid="my-agent-message-{a.agent}"><Icon name="message" size={16} />Message</a>
          </div>
        {/each}
      </div>
    {:else if status.data}
      <p class="k-hint" data-testid="no-agents">You have no agents in {data.team} yet. Get start command, above, gives you the command to run on the machine where one will work.</p>
    {:else if status.error}
      <p class="k-problem" role="alert">{status.error.message}</p>
    {:else}
      <p class="k-hint">Reading…</p>
    {/if}
  </section>

  <section class="k-section">
  <h2 class="k-section-title">What your agents are told</h2>
  <p class="k-body small">Every agent of yours gets the team's guidance and your instructions. A profile adds to them for the agents that run with it: its own instructions, permissions, what wakes it, and its tools.</p>
  <div class="k-card">
    <a class="k-row" href={teamHref(data.team, 'guidance')} data-testid="agent-guidance">
      <Icon name="team" /><span class="k-row-label">{data.team}'s guidance</span><span class="k-row-detail">for every agent here</span><span class="chev"><Icon name="chevron" size={16} /></span>
    </a>
    <a class="k-row" href={teamHref(data.team, 'instructions')} data-testid="instructions">
      <Icon name="instructions" /><span class="k-row-label">Your instructions</span><span class="k-row-detail">and your memory</span><span class="chev"><Icon name="chevron" size={16} /></span>
    </a>
    <a class="k-row" href={teamHref(data.team, 'profiles')} data-testid="agent-profiles">
      <Icon name="profiles" /><span class="k-row-label">Profiles</span><span class="k-row-detail">how each kind of agent behaves</span><span class="chev"><Icon name="chevron" size={16} /></span>
    </a>
  </div>
  </section>
</Screen>

{#if starting}<RunCommand team={data.team} anchor={starting} onclose={() => { starting = undefined; }} />{/if}

<style>
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .k-body.small { margin: 0 0 8px; font-size: var(--fs-sm); }
  .kb.small { gap: 6px; flex: none; }
  .kb.line { color: var(--ink); }
  /* One line at a desk: state, name, what it says (which gives way first), the time, Message. */
  .agent { display: grid; grid-template-columns: 6.5em minmax(max-content, auto) minmax(0, 1fr) auto auto; column-gap: 12px; }
  .state { display: inline-flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--ink-muted); white-space: nowrap; }
  .dot { flex: none; box-sizing: border-box; width: 10px; height: 10px; border-radius: 50%; border: 2px solid transparent; background: var(--clean); }
  .dot.working { background: var(--accent); }
  .dot.needs { background: var(--boundary); }
  .dot.stopped { background: none; border-color: var(--line-strong); }
  .name { font-weight: 600; color: var(--ink); text-decoration: none; white-space: nowrap; }
  .name:hover { color: var(--accent); }
  .says { display: flex; gap: 12px; min-width: 0; font-size: var(--fs-sm); }
  .says > * { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .needs { flex: 0 1 auto; color: var(--boundary); font-weight: 600; }
  .runs { flex: 0 2 auto; color: var(--ink-muted); }
  .when { font-size: var(--fs-sm); color: var(--ink-muted); white-space: nowrap; }
  /* A phone: the state, the name, the time and Message on one line; what it says on the next, whole. */
  @media (max-width: 720px) {
    .agent { grid-template-columns: auto minmax(0, 1fr) auto auto; row-gap: 6px; }
    .name { overflow: hidden; text-overflow: ellipsis; }
    .says { grid-row: 2; grid-column: 1 / -1; flex-wrap: wrap; column-gap: 12px; row-gap: 2px; }
    .says.none { display: none; }
    .says > * { white-space: normal; overflow-wrap: anywhere; }
  }
</style>
