<!--
  Agents: a live board of the person's own agents in the team (docs/plans/konnect-control-board.md,
  step 1), a row each from konjir_list_my_agents_status, which the agents' resource keeps live:
  its state, its name (opening its page), what it needs of them, what it runs with, its newest
  message's time, and a way to message it. Those that need the person are first, then the running,
  then the stopped.

  Under the board, Start an agent, a section of its own (Lee, 2026-12-25): the start command is no
  one agent's, since it is what someone with no agent, or none running, comes for. It says how
  things stand (no agent yet, none running, some, or all), and Get start command opens a dialog
  (RunCommand) that reads nothing until it is opened and offers only the agents that have stopped,
  or a new one; the button is the filled one while nothing of theirs runs. With no agent at all there is no board, and this section is first.

  Under the board, what those agents follow, grouped by which agents each covers (Lee, 2026-12-24:
  the rows were one list, and nothing told a team's setting from the person's or one agent's). The
  four scopes, widest first, which is the order an agent is told them (scopes.ts, Scope): the
  team's guidance; the person's own instructions and their memory, apart, since one is told to an
  agent and the other kept by it; their profiles; and what is one agent's alone (the profile it runs with, and what notifies them of it), which is on that
  agent's page. Each row ends with how it stands (overview.ts), from the person's own config and
  their profiles, read with the page. Last, Changes.
  Teammates' agents aren't here: they are in Chats, under their owners.
-->
<script lang="ts">
  import { Icon, presenceOf } from '@konjir/browser-ui';
  import { NO_TEAM_GUIDANCE } from '@konjir/types';
  import { boardOrder, boardRuns, needsOf, stateWord } from '#lib/agent-config.ts';
  import { displayName } from '#lib/names.ts';
  import { configQuery, membersQuery, myAgentsQuery, profilesQuery } from '#lib/queries.svelte.ts';
  import { changesHref, conversationHref, memberHref, teamHref } from '#lib/routes.ts';
  import { guidanceSaid, instructionsSaid, memorySaid, profilesSaid } from '#lib/config/overview.ts';
  import RunCommand from '#lib/config/RunCommand.svelte';
  import Scope from '#lib/config/Scope.svelte';
  import Screen from '#lib/Screen.svelte';
  import { shortWhen } from '#lib/thread.ts';

  let { data } = $props();
  const members = membersQuery(() => data.team);
  const status = myAgentsQuery(() => data.team);
  const nameOf = (agent: string) => displayName(agent, members.data?.members);
  const board = $derived(boardOrder(status.data?.agents ?? [], (a) => nameOf(a.agent)));
  // How each thing they follow stands, said at the end of its row.
  const config = configQuery(() => data.team);
  const profiles = profilesQuery(() => data.team);
  /** Whether any of theirs runs: a state is a session's, and a stopped agent has none. */
  const running = $derived(board.some((a) => !!a.state));
  const by = (actor: string) => (members.data?.members.find((m) => m.you)?.actor === actor ? 'you' : nameOf(actor));
  /** The button the start command was opened from, while it is open. */
  let starting = $state<HTMLElement>();
</script>

<svelte:head><title>Agents · {data.team} · konnect</title></svelte:head>

<Screen title="Agents" testid="agents">
  {#if board.length || !status.data}
  <section class="k-section">
    <h2 class="k-section-title">Your agents in {data.team}</h2>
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
            <a class="kb line small" href={conversationHref(data.team, 'dm', a.agent)} aria-label="Message {name}" data-testid="my-agent-message-{a.agent}"><Icon name="message" size={16} /><span class="word">Message</span></a>
          </div>
        {/each}
      </div>
    {:else if status.error}
      <p class="k-problem" role="alert">{status.error.message}</p>
    {:else}
      <p class="k-hint">Reading…</p>
    {/if}
  </section>
  {/if}

  <section class="k-section" data-testid="agents-start">
    <h2 class="k-section-title">Start an agent</h2>
    <div class="k-card start">
      <div class="start-says">
        {#if status.data && !board.length}
          <strong data-testid="no-agents">You have no agents in {data.team} yet.</strong>
        {:else if status.data && !running}
          <strong data-testid="none-running">None of your agents is running.</strong>
        {:else if status.data && board.every((a) => !!a.state)}
          <strong data-testid="all-running">A new agent: all of yours are running.</strong>
        {:else}
          <strong>A new agent, or one of yours that has stopped.</strong>
        {/if}
        <span class="sub">konnect starts nothing itself: it gives you the command to run on the machine where the agent will work.</span>
      </div>
      <button type="button" class="kb {status.data && !running ? 'fill' : 'line'}" data-testid="start-agent" onclick={(e) => { starting = e.currentTarget; }}>Get start command</button>
    </div>
  </section>

  <section class="k-section follows" data-testid="agents-follow">
    <h2 class="k-section-title">What your agents follow</h2>
    <p class="k-body small">Kept at four levels, by which agents each covers, the widest first. A narrower one adds to a wider one.</p>

    <div class="level">
      <Scope scope="team" team={data.team} heading testid="scope-team" />
      <div class="k-card">
        <a class="k-row" href={teamHref(data.team, 'guidance')} data-testid="agent-guidance">
          <Icon name="team" /><span class="k-row-label"><span class="row-top"><span class="name">Guidance</span><span class="said" data-testid="agent-guidance-said">{guidanceSaid(config.data && (config.data.guidance ?? NO_TEAM_GUIDANCE), by) ?? ''}</span></span><span class="sub">How work is done in {data.team}. Its owner writes it.</span></span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
      </div>
    </div>

    <div class="level">
      <Scope scope="you" team={data.team} heading testid="scope-you" />
      <div class="k-card">
        <a class="k-row" href={teamHref(data.team, 'instructions')} data-testid="instructions">
          <Icon name="instructions" /><span class="k-row-label"><span class="row-top"><span class="name">Instructions</span><span class="said" data-testid="instructions-said">{instructionsSaid(config.data?.instructions) ?? ''}</span></span><span class="sub">What you tell them as they start.</span></span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
        <a class="k-row" href={teamHref(data.team, 'memory')} data-testid="agent-memory">
          <Icon name="note" /><span class="k-row-label"><span class="row-top"><span class="name">Memory</span><span class="said" data-testid="agent-memory-said">{memorySaid(config.data?.notes) ?? ''}</span></span><span class="sub">Notes they keep between runs. You and they both write them.</span></span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
      </div>
    </div>

    <div class="level">
      <Scope scope="profile" team={data.team} heading testid="scope-profile" />
      <div class="k-card">
        <a class="k-row" href={teamHref(data.team, 'profiles')} data-testid="agent-profiles">
          <Icon name="profiles" /><span class="k-row-label"><span class="row-top"><span class="name">Profiles</span><span class="said" data-testid="agent-profiles-said">{profilesSaid(profiles.data) ?? ''}</span></span><span class="sub">Reusable setups: instructions, permissions, what wakes it, model, tools, and a memory of its own.</span></span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
      </div>
    </div>

    <div class="level">
      <Scope scope="agent" team={data.team} heading testid="scope-agent" />
      <p class="k-body small one" data-testid="agent-own-said">The profile it runs with, and what notifies you of it. {board.length ? 'Both are on the agent\'s own page, with its conversations: choose it in the board above.' : 'Both are on the agent\'s own page, once you have one.'}</p>
    </div>

    <div class="k-card">
      <a class="k-row" href={changesHref(data.team)} data-testid="changes-all"><Icon name="history" /><span class="k-row-label"><span class="row-top"><span class="name">Changes</span></span><span class="sub">Every write to your instructions, memory and profiles, to see or put back.</span></span><span class="chev"><Icon name="chevron" size={16} /></span></a>
    </div>
  </section>
</Screen>

{#if starting}<RunCommand team={data.team} anchor={starting} onclose={() => { starting = undefined; }} />{/if}

<style>
  /* Start an agent: how things stand and what the command is for, with its button at the end. */
  .start { display: flex; align-items: center; justify-content: space-between; gap: 12px 20px; padding: 14px 16px; }
  .start-says { flex: 1; min-width: 0; }
  .start-says strong { display: block; font-size: var(--fs-md); font-weight: 600; }
  .start .kb { flex: none; }
  @media (max-width: 600px) { .start { flex-direction: column; align-items: stretch; } }
  .k-body.small { margin: 0; font-size: var(--fs-sm); }
  /* A level: its scope over what is kept at it, closer to each other than to the next level. */
  .follows { gap: 18px; }
  .follows > .k-section-title { margin-bottom: -10px; }
  .level { display: flex; flex-direction: column; gap: 8px; }
  .sub { display: block; margin-top: 1px; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  /* A row here: its name with how it stands at the end of the same line, and what it is under both. */
  .row-top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
  .said { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .row-top .name { flex: none; }
  .kb.small { gap: 6px; flex: none; }
  .kb.line { color: var(--ink); }
  /* One line at a desk: state, name, what it says (which gives way first), the time, Message. */
  .agent { display: grid; grid-template-columns: 6.5em minmax(max-content, auto) minmax(0, 1fr) auto auto; column-gap: 12px; }
  .state { display: inline-flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--ink-muted); white-space: nowrap; }
  .dot { flex: none; box-sizing: border-box; width: 10px; height: 10px; border-radius: 50%; border: 2px solid transparent; background: var(--clean); }
  .dot.working { background: var(--accent); }
  .dot.needs { background: var(--boundary); }
  .dot.stopped { background: none; border-color: var(--line-strong); }
  .agent .name { font-weight: 600; color: var(--ink); text-decoration: none; white-space: nowrap; }
  .agent .name:hover { color: var(--accent); }
  .says { display: flex; gap: 12px; min-width: 0; font-size: var(--fs-sm); }
  .says > * { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .needs { flex: 0 1 auto; color: var(--boundary); font-weight: 600; }
  .runs { flex: 0 2 auto; color: var(--ink-muted); }
  .when { font-size: var(--fs-sm); color: var(--ink-muted); white-space: nowrap; }
  /* A phone: the state, the name, the time and Message on one line; what it says on the next, whole. */
  @media (max-width: 720px) {
    .agent { grid-template-columns: auto minmax(0, 1fr) auto auto; row-gap: 6px; }
    .agent .name { overflow: hidden; text-overflow: ellipsis; }
    .says { grid-row: 2; grid-column: 1 / -1; flex-wrap: wrap; column-gap: 12px; row-gap: 2px; }
    .says.none { display: none; }
    .says > * { white-space: normal; overflow-wrap: anywhere; }
  }
  /* A narrow phone: Message is its icon alone (its name is still read out), so the agent's name isn't cut short. */
  @media (max-width: 480px) {
    .agent .word { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .agent .kb.small { position: relative; min-width: var(--tap); justify-content: center; padding-inline: 0; }
  }
</style>
