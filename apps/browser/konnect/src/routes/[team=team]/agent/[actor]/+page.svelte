<!--
  An agent, anyone's: its owner's initials with an agent's mark and its state's dot, and whose it
  is. One of yours (docs/plans/konnect-control-board.md, step 2): what it is doing, what it needs
  of you (in the board's words), whether it is signed in here, and what a running one started
  with, as a short list, its profile marked when that has moved on since; the profile it runs with
  chosen here, with what a profile is and when a choice reaches the agent said above the select (as
  REACHES, agent-config.ts, has it), what the chosen one gives it, grouped as its page is, and a row to that page under it,
  and a refused choice said there too; and what you do with it, in one card:
  message it, get the command that starts it (RunCommand's dialog, the agent fixed), clear your conversation with it, and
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
  import { DELETED_ACCOUNT, HARNESS_NAMES, HARNESSES } from '@konjir/types';
  import { ACT_FOR_CHOICES, actForShown, behind, harnessName, LEVEL_CHOICES, REACHES, startUnknown, needsOf, saidOf, stateWord } from '#lib/agent-config.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import ClearConversation from '#lib/ClearConversation.svelte';
  import { handleOf, isGone } from '#lib/names.ts';
  import { conversationsQuery, meQuery, membersQuery, myAgentsQuery, profilesQuery } from '#lib/queries.svelte.ts';
  import { session } from '#lib/session.svelte.ts';
  import { conversationHref, memberHref, profileHref, teamHome, teamHref } from '#lib/routes.ts';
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
  const unknown = $derived(!!doing && startUnknown(runs));
  /** What it needs of its owner, in the board's words: its state is its best session's, and a note is a blocked or failed one's, so the note is said here and not after the state. */
  const needs = $derived(status ? needsOf(status) : []);
  const chosen = $derived(status?.profile ?? null);
  /** The chosen profile as it is now, for what it gives the agent. */
  const chosenNow = $derived(chosen === null ? undefined : profiles.data?.find((p) => p.name === chosen));
  const now = $derived(runs?.profile ? profiles.data?.find((p) => p.name === runs.profile) : undefined);
  /** The button the start command was opened from, while it is open. */
  let starting = $state<HTMLElement>();
  let clearing = $state(false);
  let busy = $state(false);
  let problem = $state<string>();
  /** Why a choice of profile was refused, said under the select. */
  let profileProblem = $state<string>();
  let changedTo = $state<string | null | undefined>();
  /** What became of the choice. None says restart alone: a konnect whose start named the profile goes on reading it until then. */
  const changedSaid = $derived.by(() => {
    if (changedTo === undefined) return '';
    const saved = `Saved: ${changedTo ?? 'no profile'}.`;
    if (!doing) return `${saved} ${label} isn't running, so all of it applies when you next start it.`;
    if (changedTo === null) return `${saved} ${label} is running: ${unknown ? 'what applies this is said above.' : 'restart it to apply this.'}`;
    const live = `${saved} ${label} is running: it gets the instructions, memory and schedules shortly, or when its current turn ends.`;
    return unknown ? `${live} What applies the rest is said above.` : `${live} Restart it to apply the rest.`;
  });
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
      {#if status?.state && !runs}<p class="k-body small" data-testid="agent-runs-unsaid">Running, but it doesn't say what it started with: it uses an entry made by konnect agent add, or an older konnect.</p>{/if}
      {#if behind(runs, now)}<p class="k-body small" data-testid="agent-behind">Profile {now!.name} is at version {now!.version} now: its instructions reach it as it runs; its level, model and MCP servers at its next start.</p>{/if}
    </section>
    <section class="k-section">
      <h2 class="k-section-title">Profile</h2>
      <p class="k-body small" id="profile-help" data-testid="agent-profile-help">A profile is a reusable setup: instructions, permissions, what wakes the agent, its model and tools. Choosing one here saves it at once and doesn't restart the agent.</p>
      <div class="k-card">
        <label class="k-row">
          <span class="k-row-label">Runs with</span>
          <select class="k-input" data-testid="agent-profile" aria-describedby="profile-help" disabled={busy || !mine.data} value={chosen ?? ''} onchange={(e) => choose(e.currentTarget)}>
            <option value="">None</option>
            {#each profiles.data ?? [] as p (p.name)}<option value={p.name}>{p.name}</option>{/each}
            {#if chosen !== null && !profiles.data?.some((p) => p.name === chosen)}<option value={chosen}>{chosen}</option>{/if}
          </select>
        </label>
        {#if chosen !== null && profiles.data && !profiles.data.some((p) => p.name === chosen)}
          <p class="k-body small gone" data-testid="agent-profile-gone">Profile {chosen} is gone: it won't start until you choose another, or none.</p>
        {/if}
        {#if status && (chosen === null || chosenNow)}
          <div class="gives" data-testid="agent-profile-gives">
            <h3>{chosenNow ? REACHES.live.title : 'With no profile'}</h3>
            <dl class="facts">
              {#if chosenNow?.purpose}<div><dt>Purpose</dt><dd>{chosenNow.purpose}</dd></div>{/if}
              <div><dt>Instructions</dt><dd>{chosenNow?.instructions_chars ? "Your own, and the profile's" : 'Your own'}</dd></div>
              <div><dt>Memory</dt><dd>{chosenNow ? `Your own, and the profile's (${chosenNow.notes} ${chosenNow.notes === 1 ? 'note' : 'notes'})` : 'Your own'}</dd></div>
              <div><dt>Schedules</dt><dd>{chosenNow?.schedules || 'None'}</dd></div>
            </dl>
            {#if chosenNow}<h3>{REACHES.start.title}</h3>{/if}
            <dl class="facts">
              <div><dt>Takes work from</dt><dd>{ACT_FOR_CHOICES.find((c) => c.value === actForShown(chosenNow?.act_for))?.label}{actForShown(chosenNow?.act_for) === 'me' && chosenNow?.directed_by.length ? `, and my agents ${chosenNow.directed_by.join(', ')}` : ''}</dd></div>
              <div><dt>Without asking</dt><dd>{LEVEL_CHOICES.find((c) => c.value === (chosenNow?.permissions?.level ?? 'ask'))?.says}</dd></div>
              <div><dt>Woken by</dt><dd>{['Mentions and direct messages', ...(chosenNow?.wake_on ?? []).map((c) => `#${c}`)].join(', ')}</dd></div>
              <div><dt>Model</dt><dd>{HARNESSES.flatMap((h) => (chosenNow?.models?.[h] ? [`${HARNESS_NAMES[h]}: ${chosenNow.models[h]}`] : [])).join(', ') || 'Default'}</dd></div>
              <div><dt>MCP servers</dt><dd>{chosenNow?.mcp?.map((m) => m.name).join(', ') || 'None'}</dd></div>
            </dl>
            {#if unknown}<p class="else" data-testid="agent-elsewhere">How {label} was started isn't known. If you used <code>konnect agent run</code>, restart it to apply these. If a program runs it from an entry made by <code>konnect agent add</code>, run that again and replace the entry, for who can give it work and what wakes it; what it does without asking, its model and its MCP servers are that program's own settings.</p>{/if}
          </div>
        {/if}
        {#if chosenNow}<a class="k-row" href={profileHref(data.team, chosenNow.name)} data-testid="agent-profile-open"><Icon name="profiles" /><span class="k-row-label">See or change profile {chosenNow.name}</span><span class="chev"><Icon name="chevron" size={16} /></span></a>{/if}
      </div>
      {#if mine.error && !mine.data}<p class="k-problem" role="alert">{saidOf(mine.error)}</p>{/if}
      {#if profileProblem}<p class="k-problem" role="alert" data-testid="agent-profile-problem">{profileProblem}</p>{/if}
      <p class="k-body small" role="status" data-testid="agent-profile-changed">{changedSaid}</p>
    </section>
    <section class="k-section">
      <PromptPreview team={data.team} agent={label} owner={m?.owner} profile={chosen} />
    </section>
    <section class="k-section">
      <div class="k-card" data-testid="agent-actions">
        <a class="k-row" href={conversationHref(data.team, 'dm', actor)} data-testid="message-agent"><Icon name="message" /><span class="k-row-label">Message {handle}</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <button type="button" class="k-row" data-testid="start-agent" onclick={(e) => { starting = e.currentTarget; }}><Icon name="agent" /><span class="k-row-label">Get start command</span></button>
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
  .gives { padding: 4px 0 8px; font-size: var(--fs-sm); }
  .gives h3 { padding: 10px 14px 4px; font-size: var(--fs-sm); font-weight: 700; }
  .gives .facts > div { padding: 5px 14px; }
  .gives .else { margin: 0; padding: 6px 14px; color: var(--ink-muted); }
  .gives code { font-family: var(--font-mono); }
  .gives dt { flex-basis: 9em; }
  .behind { color: var(--stale); white-space: nowrap; }
  select { max-width: 60%; }
</style>
