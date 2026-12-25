<!--
  An agent, anyone's: its owner's initials with an agent's mark and its state's dot, and whose it
  is. One of yours is five groups, each one thing (Lee, 2026-12-24: the page was a list of
  everything, and nothing said what covered this agent alone):

  1. Right now: what it is doing and what it needs of you (in the board's words), and, while it
     runs, what it started with, apart: the harness, the machine, its permissions, the profile and
     its version (marked when the profile has moved on since), and its konnect.
  2. Conversations: what it says and is told. Your own conversation with it first, which is yours
     to write in; then each member it has direct messages with (konjir_list_agent_conversations),
     which you open to read (agent/[actor]/with/[name]), and the channels it follows or was
     mentioned in. Reading marks nothing read for it. This is the screen konnect's first app had.
  3. Its own settings, the only ones that cover this agent alone (Scope: This agent): the profile
     it runs with, saved as it is chosen, with what the chosen one gives it; and what you are
     notified of it (never, when it is stuck, or every message to it), kept with your notification
     prefs, which the first app had and konnect in a browser didn't until 2026-12-24. A konnect
     that refuses this sign-in its prefs shows no such row.
  4. What it also follows, set elsewhere for more agents than this one, widest first, each row
     tagged with its scope and leading to where it is changed: the team's guidance, your
     instructions, your memory, and its profile. Under them, what it is told (step 6 of
     docs/plans/konnect-control-board.md): the assembled prompt, read when opened.
  5. Clear your conversation with it, and remove it from the team, which asks first.

  Message is under its name, since it is what the page is most opened for; beside it, while the
  agent isn't running, Get start command (RunCommand's dialog, the agent fixed). A running agent,
  idle or at work, has none (Lee, 2026-12-25): there is nothing to start, and Agents has the
  command for any agent. Someone else's agent: its state and whether it is
  signed in here, a button for your own DM with it, and its owner. Back goes to Agents for one of
  yours, to the team's home for anyone else's.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Avatar, Badge, Icon, presenceOf } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { DELETED_ACCOUNT, type AgentNotifyLevel } from '@konjir/types';
  import { behind, givesSaid, harnessName, LEVEL_CHOICES, SETTINGS, startUnknown, needsOf, saidOf, stateWord } from '#lib/agent-config.ts';
  import { untrack } from 'svelte';
  import { AGENT_NOTIFY_CHOICES, agentConversationRows, agentNamed, agentNotifyOf, notifyHeldBack, unreadBy } from '#lib/agent-conversations.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import ClearConversation from '#lib/ClearConversation.svelte';
  import { handleOf, isGone } from '#lib/names.ts';
  import { agentConversationsQuery, conversationsQuery, meQuery, membersQuery, myAgentsQuery, notificationPrefsQuery, profilesQuery } from '#lib/queries.svelte.ts';
  import { session } from '#lib/session.svelte.ts';
  import { agentConversationHref, conversationHref, memberHref, profileHref, teamHome, teamHref } from '#lib/routes.ts';
  import PromptPreview from '#lib/config/PromptPreview.svelte';
  import RunCommand from '#lib/config/RunCommand.svelte';
  import Scope from '#lib/config/Scope.svelte';
  import Screen from '#lib/Screen.svelte';
  import { quoteOf, shortWhen } from '#lib/thread.ts';

  let { data } = $props();
  const actor = $derived(page.params.actor!);
  const me = meQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const m = $derived(members.data?.members.find((x) => x.actor === actor));
  const handle = $derived(m ? `@${handleOf(m)}` : `Agent ${actor}`);
  const gone = $derived(isGone(actor));
  const yours = $derived(!!m && m.owner === me.data?.actor);
  const STATES: Record<string, string> = { working: 'Working', running: 'Running', idle: 'Idle', blocked: 'Waiting on its owner', failed: 'Its last turn failed' };

  // One of yours: what it runs with, the profile kept for it, its conversations and yours with it.
  const qc = useQueryClient();
  const mine = myAgentsQuery(() => data.team);
  const profiles = profilesQuery(() => data.team, () => yours);
  const conversations = conversationsQuery(() => data.team, () => yours);
  const its = agentConversationsQuery(() => data.team, () => actor, () => yours, () => agentNamed(m, actor));
  const prefs = notificationPrefsQuery(() => data.team, () => yours);
  const status = $derived(yours ? mine.data?.agents.find((a) => a.agent === actor) : undefined);
  const label = $derived(status?.label ?? (m?.owner && actor.startsWith(`${m.owner}-`) ? actor.slice(m.owner.length + 1) : actor));
  // Her agents' own answer once it is read, and the members' only until then: the two are read at
  // different times, and an agent that has stopped is null in the first while the second still says idle.
  const doing = $derived(status ? status.state : m?.state);
  const runs = $derived(status?.runs);
  const unknown = $derived(!!doing && startUnknown(runs));
  /** What it needs of its owner, in the board's words: its state is its best session's, and a note is a blocked or failed one's, so the note is said here and not after the state. */
  const needs = $derived(status ? needsOf(status) : []);
  const chosen = $derived(status?.profile ?? null);
  /** The chosen profile as it is now, for what it gives the agent. */
  const chosenNow = $derived(chosen === null ? undefined : profiles.data?.find((p) => p.name === chosen));
  const now = $derived(runs?.profile ? profiles.data?.find((p) => p.name === runs.profile) : undefined);

  // What it says and is told: your own conversation with it, then its conversations with everyone else.
  const own = $derived(conversations.data?.conversations.find((c) => c.with === actor));
  const rows = $derived(agentConversationRows(its.data?.conversations ?? [], { actor, label }, me.data?.actor, members.data?.members));
  const channels = $derived([...(status?.channels ?? [])].sort((a, b) => b.unread - a.unread || a.channel.localeCompare(b.channel)));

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
    const of = shown;
    busy = true; profileProblem = undefined;
    try {
      await (await session.api(data.team)).setAgentProfile(label, profile ?? '');
      if (of === shown) changedTo = profile;
      await qc.invalidateQueries({ queryKey: keys.myAgents(data.team) });
    } catch (e) { if (of === shown) { profileProblem = saidOf(e); select.value = chosen ?? ''; } } finally { if (of === shown) busy = false; }
  }

  // What you are notified of it: konnect's answer is the whole of your prefs here, kept as read.
  const notify = $derived(agentNotifyOf(prefs.data, actor));
  const heldBack = $derived(notifyHeldBack(prefs.data, notify, data.team));
  let notifyBusy = $state(false);
  let notifyProblem = $state<string>();
  let notifySaved = $state(false);
  async function chooseNotify(select: HTMLSelectElement) {
    const level = select.value as AgentNotifyLevel;
    if (notifyBusy || level === notify) return;
    const [of, team] = [shown, data.team];
    notifyBusy = true; notifyProblem = undefined; notifySaved = false;
    try {
      const next = await (await session.api(team)).setNotificationPrefs({ agents: { [agentNamed(m, actor)]: level } });
      qc.setQueryData(keys.notificationPrefs(team), next);
      if (of === shown) notifySaved = true;
    } catch (e) { if (of === shown) { notifyProblem = saidOf(e); select.value = notify; } } finally { if (of === shown) notifyBusy = false; }
  }

  // The page is kept when the address moves from one agent to another (a push tapped): what was
  // said of the last one's choices isn't said of this one, and an answer still on its way is the
  // last one's (`shown` tells them apart).
  const shown = $derived(`${data.team}/${actor}`);
  $effect(() => {
    void shown;
    untrack(() => {
      starting = undefined; clearing = false; busy = false; problem = undefined; profileProblem = undefined; changedTo = undefined;
      notifyBusy = false; notifyProblem = undefined; notifySaved = false;
    });
  });

  /** Removes it from the team, asked first in the words People asks in, and goes to Agents. */
  async function remove() {
    // The agent and team the question names are the ones removed: the address may move to another
    // agent while it is open, and then nothing is said or done on that one's page.
    const [team, agent] = [data.team, actor];
    const here = () => shown === `${team}/${agent}`;
    if (!(await ask({ title: `Remove ${handle} from ${data.team}?`, message: 'The agent is removed from the team, and its sign-ins here end. Setting it up again later gives it access afresh.', yes: 'Remove', destructive: true }))) return;
    if (here()) { busy = true; problem = undefined; }
    try {
      await (await session.api(team)).removeAgent(agent);
      await Promise.all([qc.invalidateQueries({ queryKey: keys.members(team) }), qc.invalidateQueries({ queryKey: keys.myAgents(team) })]);
      if (here()) await goto(teamHref(team, 'agents'), { replace: true });
    } catch (e) { if (here()) problem = saidOf(e); } finally { if (here()) busy = false; }
  }
</script>

<svelte:head><title>{handle} · {data.team} · konnect</title></svelte:head>

<Screen back={yours ? teamHref(data.team, 'agents') : teamHome(data.team)} title={gone ? DELETED_ACCOUNT : handle} testid="agent">
  <div class="who">
    <Avatar name={m?.owner ?? actor} agent size={64} presence={presenceOf(yours ? doing : m?.state)} />
    <div class="who-text">
      <h2 class="k-title">{gone ? DELETED_ACCOUNT : handle}</h2>
      {#if m}
        <p class="k-body" data-testid="agent-owner">{yours ? 'Your agent' : m.owner ? `${m.owner}'s agent` : 'An agent'}{yours ? ` in ${data.team}` : ''}</p>
        {#if !yours}<p class="k-body" data-testid="agent-state">{STATES[m.state ?? ''] ?? 'Not running'}{m.here ? ' · signed in here' : ' · not signed in'}</p>{/if}
      {:else if members.data}
        <p class="k-body">Not a member of {data.team} now.</p>
      {/if}
    </div>
  </div>
  {#if yours}
    <div class="do">
      <a class="kb fill" href={conversationHref(data.team, 'dm', actor)} data-testid="message-agent"><Icon name="message" size={18} />Message</a>
      {#if !doing || starting}<button type="button" class="kb line" data-testid="start-agent" onclick={(e) => { starting = e.currentTarget; }}>Get start command</button>{/if}
    </div>

    <section class="k-section" data-testid="agent-now">
      <h2 class="k-section-title">Right now</h2>
      <dl class="k-card facts" data-testid="agent-facts">
        <div><dt>State</dt><dd><span class="state"><span class="dot {presenceOf(doing)}"></span><span data-testid="agent-state">{stateWord(doing)}</span></span><span class="aside" data-testid="agent-here">{m?.here ? 'Signed in here' : 'Not signed in'}</span></dd></div>
        {#if needs.length}<div class="needs"><dt>Needs you</dt><dd data-testid="agent-needs">{needs.join(' · ')}</dd></div>{/if}
        {#if runs}
          <div><dt>Runs in</dt><dd><span><span data-testid="agent-harness">{runs.harness ? `${harnessName(runs.harness)}${runs.harness_version ? ` ${runs.harness_version}` : ''}` : 'A program konnect didn\'t start'}</span>{#if runs.machine}{' on '}<span data-testid="agent-machine">{runs.machine}</span>{/if}</span>{#if runs.konnect}<span class="aside">konnect <span data-testid="agent-konnect">{runs.konnect}</span></span>{/if}</dd></div>
          <div><dt>Started with</dt><dd><span><span data-testid="agent-runs-profile">{runs.profile ? `Profile ${runs.profile}${runs.profile_version !== null ? `, version ${runs.profile_version}` : ''}` : 'No profile'}</span>{#if behind(runs, now)}{' '}<span class="behind">(version {now!.version} now)</span>{/if}</span>{#if runs.level}<span class="aside">{SETTINGS.permissions.name}: <span data-testid="agent-level">{LEVEL_CHOICES.find((c) => c.value === runs.level)?.label ?? runs.level}</span></span>{/if}</dd></div>
        {/if}
      </dl>
      {#if status?.state && !runs}<p class="k-body small" data-testid="agent-runs-unsaid">Running, but it doesn't say what it started with: it uses an entry made by konnect agent add, or an older konnect.</p>{/if}
      {#if behind(runs, now)}<p class="k-body small" data-testid="agent-behind">Profile {now!.name} is at version {now!.version} now: what applies without a restart reaches it as it runs; the rest when you restart it.</p>{/if}
    </section>

    <section class="k-section" data-testid="agent-conversations">
      <h2 class="k-section-title">Conversations</h2>
      <p class="k-body small">What {label} says and is told in {data.team}. Its conversations with others open for you to read: that marks nothing read for it and wakes no one. In those, unread is what {label} hasn't read.</p>
      <div class="k-card">
        <a class="convo" class:unread={!!own?.unread} href={conversationHref(data.team, 'dm', actor)} data-testid="agent-conversation-own">
          <Avatar name={me.data?.actor ?? ''} size={34} />
          <span class="convo-text">
            <span class="convo-top"><span class="convo-name">You</span>{#if own}<span class="convo-when">{shortWhen(own.last_at) ?? ''}</span>{/if}</span>
            <span class="convo-top"><span class="convo-says">{own ? `${own.last.from === actor ? `${label}: ` : 'You: '}${quoteOf(own.last.message, 140)}` : `Nothing yet. Ask ${label} something, or give it a task.`}</span><Badge count={own?.unread ?? 0} more={own?.unread_more} /></span>
          </span>
          <span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
        {#each rows as r (r.with)}
          {@const waits = unreadBy(r, label)}
          <a class="convo" href={agentConversationHref(data.team, actor, r.with)} data-testid="agent-conversation-{r.with}">
            <Avatar name={r.member?.kind === 'agent' ? (r.member.owner ?? r.with) : r.with} agent={r.member?.kind === 'agent'} size={34} />
            <span class="convo-text">
              <span class="convo-top"><span class="convo-name">{r.name}</span><span class="convo-when">{shortWhen(r.at) ?? ''}</span></span>
              <span class="convo-top"><span class="convo-says">{r.says}</span>{#if waits}<span class="waits" title={waits} data-testid="agent-conversation-unread-{r.with}">{r.unread}{r.unreadMore ? '+' : ''} unread<span class="sr-only">{` by ${label}`}</span></span>{/if}</span>
            </span>
            <span class="chev"><Icon name="chevron" size={16} /></span>
          </a>
        {/each}
        {#if its.isPending}<p class="k-hint">Reading its conversations…</p>
        {:else if its.error}<p class="k-hint k-problem" role="alert" data-testid="agent-conversations-problem">{saidOf(its.error)}</p>
        {:else if !rows.length}<p class="k-hint" data-testid="agent-conversations-none">{label} has no direct messages with anyone else in {data.team} yet.</p>{/if}
      </div>
      {#if channels.length}
        <p class="channels" data-testid="agent-channels"><span class="channels-said">In channels</span>{#each channels as c (c.channel)}<a class="channel" href={conversationHref(data.team, 'channel', c.channel)} data-testid="agent-channel-{c.channel}"><Icon name="channel" size={14} />{c.channel}{#if c.unread}<span class="count" title="{c.unread} unread by {label}">{c.unread}<span class="sr-only">{` unread by ${label}`}</span></span>{/if}</a>{/each}</p>
      {/if}
    </section>

    <section class="k-section" data-testid="agent-own">
      <h2 class="k-section-title">Its own settings</h2>
      <Scope scope="agent" team={data.team} agent={handle} heading testid="agent-scope" />
      <div class="k-card">
        <div class="k-row setting">
          <span class="k-row-label"><label for="agent-profile">Profile</label><span class="says" id="profile-help" data-testid="agent-profile-help">A reusable setup: instructions, permissions, what wakes it, its model and tools. Choosing one saves at once and doesn't restart it.</span></span>
          <select class="k-input" id="agent-profile" data-testid="agent-profile" aria-describedby="profile-help" disabled={busy || !mine.data} value={chosen ?? ''} onchange={(e) => choose(e.currentTarget)}>
            <option value="">None</option>
            {#each profiles.data ?? [] as p (p.name)}<option value={p.name}>{p.name}</option>{/each}
            {#if chosen !== null && !profiles.data?.some((p) => p.name === chosen)}<option value={chosen}>{chosen}</option>{/if}
          </select>
        </div>
        {#if chosen !== null && profiles.data && !profiles.data.some((p) => p.name === chosen)}
          <p class="k-body small gone" data-testid="agent-profile-gone">Profile {chosen} is gone: it won't start until you choose another, or none.</p>
        {/if}
        {#if status && (chosen === null || chosenNow)}
          <div class="gives" data-testid="agent-profile-gives">
            {#if chosenNow}
              <p><strong>Without a restart</strong> it gets the profile's instructions, memory and schedules.</p>
              <p><strong>After a restart</strong> it gets the rest:</p>
            {:else}
              <p><strong>With no profile</strong> it has your own instructions and memory, no schedules, and:</p>
            {/if}
            <ul data-testid="agent-profile-start">{#each givesSaid(chosenNow) as g (g.name)}<li>{g.name}: <span>{g.says}</span></li>{/each}</ul>
            {#if unknown}<p class="else" data-testid="agent-elsewhere">How {label} was started isn't known. If you used <code>konnect agent run</code>, restart it to apply these. If a program runs it from an entry made by <code>konnect agent add</code>, run that again and replace the entry, for whom it takes work from and what wakes it; its permissions, model and MCP servers are that program's own settings.</p>{/if}
          </div>
        {/if}
      </div>
      {#if mine.error && !mine.data}<p class="k-problem" role="alert">{saidOf(mine.error)}</p>{/if}
      {#if profileProblem}<p class="k-problem" role="alert" data-testid="agent-profile-problem">{profileProblem}</p>{/if}
      <p class="k-body small status" role="status" data-testid="agent-profile-changed">{changedSaid}</p>
      {#if prefs.data}
        <div class="k-card">
          <div class="k-row setting">
            <span class="k-row-label"><label for="agent-notify">Notify you</label><span class="says" id="notify-help" data-testid="agent-notify-says">{AGENT_NOTIFY_CHOICES.find((c) => c.value === notify)!.says}</span></span>
            <select class="k-input" id="agent-notify" data-testid="agent-notify" aria-describedby="notify-help" disabled={notifyBusy} value={notify} onchange={(e) => chooseNotify(e.currentTarget)}>
              {#each AGENT_NOTIFY_CHOICES as c (c.value)}<option value={c.value}>{c.label}</option>{/each}
            </select>
          </div>
          {#if heldBack}<p class="k-hint held" data-testid="agent-notify-held">{heldBack}, in <a href={teamHref(data.team, 'notifications')}>Notifications</a>.</p>{/if}
        </div>
        {#if notifyProblem}<p class="k-problem" role="alert" data-testid="agent-notify-problem">{notifyProblem}</p>{/if}
        <p class="k-body small status" role="status" data-testid="agent-notify-saved">{#if notifySaved}Saved, wherever you use konnect. Whether this browser gets notifications at all is in <a href={teamHref(data.team, 'notifications')}>Notifications</a>.{/if}</p>
      {/if}
    </section>

    <section class="k-section" data-testid="agent-inherits">
      <h2 class="k-section-title">It also follows</h2>
      <p class="k-body small">Set for more agents than {label}, so changing one changes them all. The widest first.</p>
      <div class="k-card">
        <a class="k-row" href={teamHref(data.team, 'guidance')} data-testid="agent-follows-guidance"><Scope scope="team" team={data.team} bare /><span class="k-row-label">{data.team}'s guidance<span class="says">How work is done in {data.team}.</span></span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <a class="k-row" href={teamHref(data.team, 'instructions')} data-testid="agent-follows-instructions"><Scope scope="you" team={data.team} bare /><span class="k-row-label">Your instructions<span class="says">What you tell every agent of yours here.</span></span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <a class="k-row" href={teamHref(data.team, 'memory')} data-testid="agent-follows-memory"><Scope scope="you" team={data.team} bare /><span class="k-row-label">Your memory<span class="says">Notes every agent of yours here keeps.</span></span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        {#if chosenNow}<a class="k-row" href={profileHref(data.team, chosenNow.name)} data-testid="agent-profile-open"><Scope scope="profile" team={data.team} bare /><span class="k-row-label">Profile {chosenNow.name}<span class="says">Its settings, and a memory of its own.</span></span><span class="chev"><Icon name="chevron" size={16} /></span></a>{/if}
      </div>
      <PromptPreview team={data.team} agent={label} owner={m?.owner} profile={chosen} />
    </section>

    <section class="k-section">
      <div class="k-card" data-testid="agent-actions">
        {#if own}
          <button type="button" class="k-row" data-testid="clear-conversation" onclick={() => { clearing = true; }}><Icon name="history" /><span class="k-row-label">Clear your conversation with it…</span></button>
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
  .who-text { min-width: 0; }
  .who .k-title { font-size: var(--fs-3xl); overflow-wrap: anywhere; }
  .who p { margin: 0; }
  .kb { align-self: flex-start; }
  /* What the page is most opened for, under the name: side by side, each as wide as its words. */
  .do { display: flex; flex-wrap: wrap; gap: 10px; }
  .do .kb { gap: 8px; }
  .small { font-size: var(--fs-sm); }
  .status:empty { display: none; }
  .gone { padding: 8px 14px; }
  /* The facts: a name and what it is, a line each, a long note wrapping under itself. */
  .facts { margin: 0; }
  .facts > div { display: flex; gap: 12px; padding: 9px 14px; }
  .facts dt { flex: 0 0 7em; color: var(--ink-muted); }
  .facts dd { flex: 1; min-width: 0; margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; overflow-wrap: anywhere; }
  .facts .needs dd { color: var(--boundary); font-weight: 600; }
  .aside { font-size: var(--fs-sm); color: var(--ink-muted); white-space: nowrap; }
  .state { display: inline-flex; align-items: center; gap: 8px; }
  .dot { flex: none; box-sizing: border-box; width: 10px; height: 10px; border-radius: 50%; border: 2px solid transparent; background: var(--clean); }
  .dot.working { background: var(--accent); }
  .dot.needs { background: var(--boundary); }
  .dot.stopped { background: none; border-color: var(--line-strong); }
  .behind { color: var(--stale); white-space: nowrap; }
  /* A conversation's row: who it is with, what was said last, when, and what the agent hasn't read. */
  .convo { display: flex; align-items: center; gap: 12px; min-height: 56px; box-sizing: border-box; padding: 8px 14px; color: var(--ink); text-decoration: none; }
  .convo:hover { background: var(--accent-soft); color: var(--ink); }
  .convo-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .convo-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .convo-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .convo.unread .convo-name { font-weight: 700; }
  .convo-when { flex: none; font-size: var(--fs-xs); color: var(--ink-muted); }
  .convo-says { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-sm); color: var(--ink-muted); }
  .convo .chev { flex: none; display: inline-flex; color: var(--ink-muted); }
  /* The agent's unread, never the person's: said in words, not as their own badge is. */
  .waits { flex: none; padding: 1px 8px; border: 1px solid var(--line-strong); border-radius: var(--r-full); font-size: var(--fs-xs); font-weight: 600; color: var(--ink-muted); white-space: nowrap; }
  .channels { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
  .channels-said { margin-right: 2px; }
  .channel { display: inline-flex; align-items: center; gap: 5px; min-height: 30px; padding: 0 10px 0 8px; border: 1px solid var(--line); border-radius: var(--r-full); background: var(--surface-raised); color: var(--ink); font-weight: 500; text-decoration: none; }
  .channel:hover { border-color: var(--accent); background: var(--accent-soft); color: var(--ink); }
  .channel :global(.kj-icon) { color: var(--ink-muted); }
  .channel .count { margin-left: 2px; font-size: var(--fs-xs); font-weight: 700; color: var(--ink-muted); }
  /* The scope's tags in a column, so what each row leads to lines up. */
  .k-row > :global(.scope.bare) { width: 5.75rem; }
  /* A setting's row: its name with what it does under it, and its control at the end. */
  .k-row-label .says { display: block; margin-top: 2px; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .setting label { cursor: pointer; }
  .held { font-size: var(--fs-sm); color: var(--stale); }
  .gives { display: flex; flex-direction: column; gap: 4px; padding: 10px 14px; font-size: var(--fs-sm); }
  .gives p { margin: 0; }
  /* What a restart applies, one after another in a line, wrapping between them. */
  .gives ul { display: flex; flex-wrap: wrap; gap: 2px 18px; margin: 0; padding: 0; list-style: none; color: var(--ink-muted); }
  .gives li span { color: var(--ink); overflow-wrap: anywhere; }
  .gives .else { margin-top: 6px; color: var(--ink-muted); }
  .gives code { font-family: var(--font-mono); }
  /* The two settings' controls are one width, so they line up. */
  select { flex: none; width: 13rem; max-width: 50%; }
  @media (max-width: 480px) {
    .do .kb { flex: 1 1 auto; justify-content: center; }
    /* A setting's control under its words, as wide as the row. */
    .setting { flex-direction: column; align-items: stretch; gap: 10px; }
    select { width: auto; max-width: none; }
  }
</style>
