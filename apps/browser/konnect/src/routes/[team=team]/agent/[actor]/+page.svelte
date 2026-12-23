<!--
  An agent, anyone's: its owner's initials with an agent's mark and its state's dot, and whose it
  is. One of yours (docs/plans/konnect-control-board.md, step 2): what it is doing, what it needs
  of you (in the board's words), whether it is signed in here, and what a running one started
  with, as a short list, its profile marked when that has moved on since; the profile it runs with
  chosen here, with what the choice does and when each part of it takes effect under the select (a
  running agent is told of its instructions, memory and schedules; the rest is fixed as it starts,
  saidHere and levelFor in the CLI), and a refused choice said there too; and what you do with it, in one card:
  message it, start it (RunCommand's dialog, the agent fixed), clear your conversation with it, and
  remove it from the team, which asks first. Someone else's: its state and whether it is signed in
  here, a button for your own DM with it, and its owner. Back goes to Agents for one of yours, to
  the team's home for anyone else's. Under the profile, what it is told (step 6): the assembled
  prompt, read when opened.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Avatar, Icon, presenceOf } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { DELETED_ACCOUNT } from '@konjir/types';
  import { behind, harnessName, needsOf, saidOf, stateWord } from '#lib/agent-config.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import ClearConversation from '#lib/ClearConversation.svelte';
  import { handleOf, isGone } from '#lib/names.ts';
  import { conversationsQuery, meQuery, membersQuery, myAgentsQuery, profilesQuery } from '#lib/queries.svelte.ts';
  import { session } from '#lib/session.svelte.ts';
  import { conversationHref, memberHref, teamHome, teamHref } from '#lib/routes.ts';
  import PromptPreview from '#lib/config/PromptPreview.svelte';
  import RunCommand from '#lib/config/RunCommand.svelte';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const actor = $derived(page.params.actor!);
  const me = meQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const m = $derived(members.data?.members.find((x) => x.actor === actor));
  const handle = $derived(m ? `@${handleOf(m)}` : `Agent ${actor}`);
  const gone = $derived(isGone(actor));
  const yours = $derived(!!m && m.owner === me.data?.actor);
  const STATES: Record<string, string> = { working: 'Working', running: 'Running', idle: 'Idle', blocked: 'Waiting on its owner', failed: 'Its last turn failed' };

  // One of yours: what it runs with, the profile kept for it, and whether you have a conversation with it.
  const qc = useQueryClient();
  const mine = myAgentsQuery(() => data.team);
  const profiles = profilesQuery(() => data.team, () => yours);
  const conversations = conversationsQuery(() => data.team, () => yours);
  const status = $derived(yours ? mine.data?.agents.find((a) => a.agent === actor) : undefined);
  const label = $derived(status?.label ?? (m?.owner && actor.startsWith(`${m.owner}-`) ? actor.slice(m.owner.length + 1) : actor));
  const doing = $derived(status?.state ?? m?.state);
  const runs = $derived(status?.runs);
  /** What it needs of its owner, in the board's words: its state is its best session's, and a note is a blocked or failed one's, so the note is said here and not after the state. */
  const needs = $derived(status ? needsOf(status) : []);
  const chosen = $derived(status?.profile ?? null);
  const now = $derived(runs?.profile ? profiles.data?.find((p) => p.name === runs.profile) : undefined);
  /** The button Start was opened from, while it is open. */
  let starting = $state<HTMLElement>();
  let clearing = $state(false);
  let busy = $state(false);
  let problem = $state<string>();
  /** Why a choice of profile was refused, said under the select. */
  let profileProblem = $state<string>();
  let changedTo = $state<string | null | undefined>();
  async function choose(select: HTMLSelectElement) {
    const profile = select.value || null;
    if (busy || profile === chosen) return;
    busy = true; profileProblem = undefined;
    try {
      await (await session.api(data.team)).setAgentProfile(label, profile ?? '');
      changedTo = profile;
      await qc.invalidateQueries({ queryKey: keys.myAgents(data.team) });
    } catch (e) { profileProblem = saidOf(e); select.value = chosen ?? ''; } finally { busy = false; }
  }
  /** Removes it from the team, asked first in the words People asks in, and goes to Agents. */
  async function remove() {
    if (!(await ask({ title: `Remove ${handle} from ${data.team}?`, message: 'The agent is removed from the team, and its sign-ins here end. Setting it up again later gives it access afresh.', yes: 'Remove', destructive: true }))) return;
    busy = true; problem = undefined;
    try {
      await (await session.api(data.team)).removeAgent(actor);
      await Promise.all([qc.invalidateQueries({ queryKey: keys.members(data.team) }), qc.invalidateQueries({ queryKey: keys.myAgents(data.team) })]);
      await goto(teamHref(data.team, 'agents'), { replace: true });
    } catch (e) { problem = saidOf(e); } finally { busy = false; }
  }
</script>

<svelte:head><title>{handle} · {data.team} · konnect</title></svelte:head>

<Screen back={yours ? teamHref(data.team, 'agents') : teamHome(data.team)} title={gone ? DELETED_ACCOUNT : handle} testid="agent">
  <div class="who">
    <Avatar name={m?.owner ?? actor} agent size={64} presence={presenceOf(m?.state)} />
    <div>
      <h2 class="k-title">{gone ? DELETED_ACCOUNT : handle}</h2>
      {#if m}
        <p class="k-body" data-testid="agent-owner">{yours ? 'Your agent' : m.owner ? `${m.owner}'s agent` : 'An agent'}</p>
        {#if !yours}<p class="k-body" data-testid="agent-state">{STATES[m.state ?? ''] ?? 'Not running'}{m.here ? ' · signed in here' : ' · not signed in'}</p>{/if}
      {:else if members.data}
        <p class="k-body">Not a member of {data.team} now.</p>
      {/if}
    </div>
  </div>
  {#if yours}
    <section class="k-section">
      <dl class="k-card facts" data-testid="agent-facts">
        <div><dt>State</dt><dd data-testid="agent-state">{stateWord(doing)}</dd></div>
        {#if needs.length}<div><dt>Needs you</dt><dd data-testid="agent-needs">{needs.join(' · ')}</dd></div>{/if}
        <div><dt>Sign-in</dt><dd data-testid="agent-here">{m?.here ? 'Signed in here' : 'Not signed in'}</dd></div>
        {#if runs}
          <div><dt>Harness</dt><dd data-testid="agent-harness">{runs.harness ? `${harnessName(runs.harness)}${runs.harness_version ? ` ${runs.harness_version}` : ''}` : 'One konnect didn\'t start'}</dd></div>
          {#if runs.machine}<div><dt>Machine</dt><dd data-testid="agent-machine">{runs.machine}</dd></div>{/if}
          {#if runs.level}<div><dt>Level</dt><dd data-testid="agent-level">{runs.level}</dd></div>{/if}
          <div><dt>Profile</dt><dd data-testid="agent-runs-profile">{runs.profile ? `${runs.profile}${runs.profile_version !== null ? `, version ${runs.profile_version}` : ''}` : 'None'}{#if behind(runs, now)}{' '}<span class="behind">(version {now!.version} now)</span>{/if}</dd></div>
          {#if runs.konnect}<div><dt>konnect</dt><dd data-testid="agent-konnect">{runs.konnect}</dd></div>{/if}
        {/if}
      </dl>
      {#if status?.state && !runs}<p class="k-body small" data-testid="agent-runs-unsaid">Running, with a konnect too old to say what it started with.</p>{/if}
      {#if behind(runs, now)}<p class="k-body small" data-testid="agent-behind">Profile {now!.name} is at version {now!.version} now: its instructions reach it as it runs; its level, model and MCP servers at its next start.</p>{/if}
    </section>
    <section class="k-section">
      <h2 class="k-section-title">Profile</h2>
      <div class="k-card">
        <label class="k-row">
          <span class="k-row-label">Runs with</span>
          <select class="k-input" data-testid="agent-profile" aria-describedby="profile-help" disabled={busy} value={chosen ?? ''} onchange={(e) => choose(e.currentTarget)}>
            <option value="">None</option>
            {#each profiles.data ?? [] as p (p.name)}<option value={p.name}>{p.name}</option>{/each}
            {#if chosen !== null && !profiles.data?.some((p) => p.name === chosen)}<option value={chosen}>{chosen}</option>{/if}
          </select>
        </label>
        {#if chosen !== null && profiles.data && !profiles.data.some((p) => p.name === chosen)}
          <p class="k-body small gone" data-testid="agent-profile-gone">Profile {chosen} is gone: it won't start until you choose another, or none.</p>
        {/if}
        <div class="help" id="profile-help" data-testid="agent-profile-help">
          <p>A profile is a setup you write once and can give to any of your agents. It adds to your own instructions and memory. Your choice is saved for {handle} in {data.team} as soon as you make it; it doesn't start or restart the agent.</p>
          <dl>
            <dt>If it is running, soon after you choose</dt>
            <dd>The profile's instructions, memory and schedules. The agent is told to read its instructions again, and its session carries on.</dd>
            <dt>The next time you start it with <code>konnect agent run</code></dt>
            <dd>Everything else: its permission level, model and MCP servers, whose messages it acts on, and which channels wake it. Until then it keeps the ones it started with. Started on another machine with <code>--on</code>, it runs at ask, whatever the profile's level.</dd>
            <dt>With None</dt>
            <dd>It has the team's guidance and your own instructions and memory, acts on your messages, and runs at ask: it asks before it changes anything, except what its harness's own settings already allow.</dd>
          </dl>
          <p>Starting it with <code>--profile</code> changes this choice too.</p>
        </div>
      </div>
      {#if profileProblem}<p class="k-problem" role="alert" data-testid="agent-profile-problem">{profileProblem}</p>{/if}
      {#if changedTo !== undefined}<p class="k-body small" role="status" data-testid="agent-profile-changed">Saved: {changedTo ?? 'no profile'}. {doing ? 'It is running, so its instructions, memory and schedules change soon, and the rest at its next start.' : "It isn't running, so all of it applies when you next start it."}</p>{/if}
    </section>
    <section class="k-section">
      <PromptPreview team={data.team} agent={label} owner={m?.owner} profile={chosen} />
    </section>
    <section class="k-section">
      <div class="k-card" data-testid="agent-actions">
        <a class="k-row" href={conversationHref(data.team, 'dm', actor)} data-testid="message-agent"><Icon name="message" /><span class="k-row-label">Message {handle}</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <button type="button" class="k-row" data-testid="start-agent" onclick={(e) => { starting = e.currentTarget; }}><Icon name="agent" /><span class="k-row-label">Start</span></button>
        {#if conversations.data?.conversations.some((c) => c.with === actor)}
          <button type="button" class="k-row" data-testid="clear-conversation" onclick={() => { clearing = true; }}><Icon name="history" /><span class="k-row-label">Clear conversation…</span></button>
        {/if}
        <button type="button" class="k-row destructive" data-testid="remove-agent" disabled={busy} onclick={remove}><Icon name="delete" /><span class="k-row-label">Remove from the team</span></button>
      </div>
      {#if problem}<p class="k-problem" role="alert" data-testid="agent-problem">{problem}</p>{/if}
    </section>
  {:else}
    {#if m && !gone}<a class="kb fill" href={conversationHref(data.team, 'dm', actor)} data-testid="message-agent">Message {handle}</a>{/if}
    {#if m?.owner}
      <section class="k-section">
        <h2 class="k-section-title">About</h2>
        <div class="k-card">
          <a class="k-row" href={memberHref(data.team, m.owner, 'person')} data-testid="agent-owner-row"><Icon name="person" /><span class="k-row-label">Owner</span><span class="k-row-detail">{m.owner}</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
          <div class="k-row"><Icon name="agent" /><span class="k-row-label">Name</span><span class="k-row-detail">{handle}</span></div>
        </div>
      </section>
    {/if}
  {/if}
</Screen>

{#if starting}<RunCommand team={data.team} agent={label} anchor={starting} onclose={() => { starting = undefined; }} />{/if}
{#if yours}<ClearConversation team={data.team} with={actor} label={handle} own bind:open={clearing} />{/if}

<style>
  .who { display: flex; align-items: center; gap: 16px; }
  .who .k-title { font-size: var(--fs-3xl); }
  .who p { margin: 0; }
  .kb { align-self: flex-start; }
  .small { font-size: var(--fs-sm); }
  .gone { padding: 8px 14px; }
  /* The facts: a name and what it is, a line each, a long note wrapping under itself. */
  .facts { margin: 0; }
  .facts > div { display: flex; gap: 12px; padding: 9px 14px; }
  .facts dt { flex: 0 0 5.5em; color: var(--ink-muted); }
  .facts dd { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; }
  /* What the choice of profile does, and when: each moment named, with what changes then under it. */
  .help { padding: 12px 14px 14px; font-size: var(--fs-sm); line-height: 1.5; color: var(--ink-muted); overflow-wrap: anywhere; }
  .help p, .help dl, .help dd { margin: 0; }
  .help dl { padding: 10px 0; }
  .help dt { font-weight: 600; color: var(--ink); }
  .help dd + dt { margin-top: 10px; }
  .help code { font-family: var(--font-mono); }
  .behind { color: var(--stale); white-space: nowrap; }
  select { max-width: 60%; }
</style>
