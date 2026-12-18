<!--
  Agents: the person's own agents in the team (from the team's members), each with its state and
  its newest message's time, sent or received (konjir_list_my_agents_status, where the server
  answers it), opening its page, and a way to message it; with none yet, the command that adds
  one, and always the command that starts one (RunCommand). Then what every agent of theirs is told and keeps: their instructions and memory, and their
  profiles (whose schedules are in them). Teammates' agents aren't here: they are in Chats, under
  their owners.
-->
<script lang="ts">
  import { Avatar, Icon, presenceOf } from '@konjir/browser-ui';
  import { displayOf } from '#lib/names.ts';
  import { meQuery, membersQuery, myAgentsQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, memberHref, teamHref } from '#lib/routes.ts';
  import RunCommand from '#lib/config/RunCommand.svelte';
  import Screen from '#lib/Screen.svelte';
  import { shortWhen } from '#lib/thread.ts';

  let { data } = $props();
  const me = meQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const actor = $derived(me.data?.actor);
  const mine = $derived((members.data?.members ?? []).filter((m) => m.kind === 'agent' && !!actor && m.owner === actor).sort((a, b) => displayOf(a).localeCompare(displayOf(b))));
  const status = myAgentsQuery(() => data.team);
  const lastOf = (agent: string) => shortWhen(status.data?.agents.find((s) => s.agent === agent)?.last?.at);
  const STATES: Record<string, string> = { working: 'Working', running: 'Running', idle: 'Idle', blocked: 'Waiting on you', failed: 'Its last turn failed' };

</script>

<svelte:head><title>Agents · {data.team} · konnect</title></svelte:head>

<Screen title="Agents" testid="agents">
  <section class="k-section">
    <h2 class="k-section-title">Your agents in {data.team}</h2>
    {#if mine.length}
      <div class="k-card" data-testid="my-agents">
        {#each mine as a (a.actor)}
          <div class="k-row" data-testid="my-agent-{a.actor}">
            <a class="who" href={memberHref(data.team, a.actor, 'agent')} data-testid="my-agent-open-{a.actor}">
              <Avatar name={a.owner ?? a.actor} agent size={36} presence={presenceOf(a.state)} />
              <span class="k-row-label">{displayOf(a)}<span class="sub" data-testid="my-agent-state-{a.actor}">{#each [STATES[a.state ?? ''] ?? 'Not running', a.here ? 'signed in' : 'not signed in', ...(lastOf(a.actor) ? [`last message ${lastOf(a.actor)}`] : [])] as part, i (i)}{i ? ' · ' : ''}<span class="part">{part}</span>{/each}</span></span>
            </a>
            <a class="kb line small" href={conversationHref(data.team, 'dm', a.actor)} aria-label="Message {displayOf(a)}" data-testid="my-agent-message-{a.actor}"><Icon name="message" size={16} />Message</a>
          </div>
        {/each}
      </div>
    {:else if members.data && actor}
      <p class="k-hint" data-testid="no-agents">You have no agents in {data.team} yet. Start one below, from the machine it works on.</p>
    {:else if members.error}
      <p class="k-problem" role="alert">{members.error.message}</p>
    {:else}
      <p class="k-hint">Reading…</p>
    {/if}
  </section>

  <section class="k-section">
    <h2 class="k-section-title">Start an agent</h2>
    <RunCommand team={data.team} />
  </section>

  <section class="k-section">
    <h2 class="k-section-title">What they're told</h2>
    <div class="k-card">
      <a class="k-row" href={teamHref(data.team, 'instructions')} data-testid="instructions">
        <Icon name="instructions" /><span class="k-row-label">Instructions</span><span class="k-row-detail">and your memory</span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
      <a class="k-row" href={teamHref(data.team, 'profiles')} data-testid="agent-profiles">
        <Icon name="profiles" /><span class="k-row-label">Profiles</span><span class="k-row-detail">and their schedules</span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
    </div>
    <p class="k-body small">Every agent of yours in {data.team} is told your instructions and keeps your memory, in {data.team}; a profile adds its own, and its schedules.</p>
  </section>
</Screen>

<style>
  .who { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; color: var(--ink); text-decoration: none; }
  .who:hover .k-row-label { color: var(--accent); }
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  /* A narrow row wraps between the parts, never inside one. */
  .part { white-space: nowrap; }
  .kb.small { gap: 6px; flex: none; color: var(--ink); }
  .k-body.small { font-size: var(--fs-sm); color: var(--ink-muted); }
</style>
