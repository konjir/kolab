<!--
  Agents: the person's own agents in the team (from the team's members), each with its state and
  its newest message's time, sent or received (konjir_list_my_agents_status, where the server
  answers it), opening its page, and a way to message it; with none yet, the command that adds
  one. Then what every agent of theirs is told and keeps: their instructions and memory, and their
  profiles (whose schedules are in them). Teammates' agents aren't here: they are in Chats, under
  their owners.
-->
<script lang="ts">
  import { Avatar, Icon, presenceOf } from '@konjir/browser-ui';
  import { displayOf } from '#lib/names.ts';
  import { meQuery, membersQuery, myAgentsQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, memberHref, teamHref } from '#lib/routes.ts';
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

  const ADD = 'konnect agent add <name>';
  let copied = $state(false);
  async function copy() {
    try { await navigator.clipboard.writeText(ADD); copied = true; setTimeout(() => { copied = false; }, 2000); } catch { /* no clipboard here: the command is on the page to select */ }
  }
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
      <div class="k-card empty" data-testid="no-agents">
        <p>You have no agents in {data.team} yet. Add one from your machine, with konnect's command line:</p>
        <div class="cmd">
          <code data-testid="add-agent-command">{ADD}</code>
          <button type="button" class="k-text-button" onclick={copy} aria-label="Copy the command" data-testid="copy-add-agent"><Icon name={copied ? 'check' : 'copy'} size={16} />{copied ? 'Copied' : 'Copy'}</button>
        </div>
        <p class="small">It adds the agent to {data.team} and prints its entry for the harness it runs in; <code>konnect agent run &lt;name&gt; claude</code> adds it and runs it in Claude Code. In more than one team? Add <code>--team {data.team}</code>.</p>
      </div>
    {:else if members.error}
      <p class="k-problem" role="alert">{members.error.message}</p>
    {:else}
      <p class="k-hint">Reading…</p>
    {/if}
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
    <p class="k-body small">Every agent of yours is told your instructions and keeps your memory, for every team or for {data.team} alone; a profile adds its own, and its schedules. Start an agent with one on its machine: <code>konnect agent run --profile</code>, then the profile's name.</p>
  </section>
</Screen>

<style>
  .who { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; color: var(--ink); text-decoration: none; }
  .who:hover .k-row-label { color: var(--accent); }
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  /* A narrow row wraps between the parts, never inside one. */
  .part { white-space: nowrap; }
  .kb.small { gap: 6px; flex: none; color: var(--ink); }
  .empty { display: flex; flex-direction: column; gap: 10px; padding: 14px; }
  .empty > * + * { border-top: 0; }
  .empty p { margin: 0; }
  .cmd { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 12px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface); }
  /* Copying isn't destructive: the accent on hover, not the app's text buttons' boundary red. */
  .cmd .k-text-button:hover { color: var(--accent); }
  .cmd code { flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap; }
  .small { font-size: var(--fs-sm); color: var(--ink-muted); }
  code { font-family: var(--font-mono); font-size: var(--fs-sm); white-space: nowrap; }
</style>
