<!--
  A profile, as the person keeps it in this team (docs/plans/konnect-control-board.md, step 3). At
  the top, which of their agents use it. Then its settings in two groups, by when a saved change
  reaches an agent already running (REACHES, agent-config.ts): without a restart (its purpose, what
  its agent is told, and its schedules, which konnect's CLI and its agents set, shown as they are),
  and after one (who can give it work, what it does without asking, the channels that wake it, its
  model and MCP servers). Each is a Setting: its name, a sentence, and the rarer cases behind "More
  about this". One Save for both groups, which stays in sight with why a save was refused, writes what changed, naming the
  version read, and says which agents have it and which need a restart; a save refused because the
  profile was written meanwhile says so and offers to reload. Below Save, what is kept apart from
  it: its memory, a disclosure read when it opens; its history, a row that opens Changes for it; and
  Remove, which asks first, and which Changes undoes. Get start command, in
  the bar, opens the dialog with this profile chosen.

  The agents that direct it and the channels that wake it are chosen from what the team has (the
  person's agents here, its channels), and a name the team no longer has is shown, to be taken out.
  The agents are shown only with "Only me" chosen, where alone they count; those chosen are kept.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { page } from '$app/state';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { CONFIG_REMOVED_KEPT_DAYS, HARNESS_NAMES, HARNESSES, type AgentConfig, type AgentProfile } from '@konjir/types';
  import {
    ACT_FOR_CHOICES, actForShown, changesOf, draftOf, draftProblem, isStale, LEVEL_CHOICES, LIMITS, savedSaid, saidOf, SETTINGS, startUnknown, REACHES, type ProfileDraft,
  } from '#lib/agent-config.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import Choice from '#lib/config/Choice.svelte';
  import { Draft, type Read } from '#lib/config/draft.svelte.ts';
  import Field from '#lib/config/Field.svelte';
  import McpServers from '#lib/config/McpServers.svelte';
  import Moved from '#lib/config/Moved.svelte';
  import NameChoices from '#lib/config/NameChoices.svelte';
  import NotesSection from '#lib/config/NotesSection.svelte';
  import { agentForProfile } from '#lib/config/prompt-preview.ts';
  import PromptPreview from '#lib/config/PromptPreview.svelte';
  import { channelsQuery, configQuery, meQuery, myAgentsQuery } from '#lib/queries.svelte.ts';
  import { changesHref, memberHref, teamHref } from '#lib/routes.ts';
  import Setting from '#lib/config/Setting.svelte';
  import RunCommand from '#lib/config/RunCommand.svelte';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  const readOf = (p: AgentProfile): Read<ProfileDraft> => ({ version: p.version, value: draftOf(p) });

  let { data } = $props();
  const name = $derived(page.params.name!);
  const team = $derived(data.team);
  const qc = useQueryClient();
  const config = configQuery(() => data.team, () => name);
  const profile = $derived(config.data?.profile ?? undefined);
  const d = new Draft<ProfileDraft>((a, b) => Object.keys(changesOf(a, b)).length === 0);
  $effect(() => { const r = profile ? readOf(profile) : undefined; untrack(() => d.read(r)); });
  // What the team has to choose from: its channels, and the person's own agents in it, by label.
  const channels = channelsQuery(() => team);
  const agents = myAgentsQuery(() => team);
  const me = meQuery(() => team);
  const channelNames = $derived(channels.data ? channels.data.channels.map((c) => c.channel) : undefined);
  const agentLabels = $derived(agents.data ? agents.data.agents.map((a) => a.label ?? labelOf(a.agent)).filter((l): l is string => !!l) : undefined);
  /** An agent's label from its name, `<owner>-<label>`, where the server gave none. */
  function labelOf(agent: string): string | undefined {
    const owner = me.data?.actor;
    return owner && agent.startsWith(`${owner}-`) ? agent.slice(owner.length + 1) : undefined;
  }
  /** The person's agents that run with this profile, and those running now. */
  const users = $derived(agents.data?.agents.filter((a) => a.profile === name));
  const running = $derived(users?.filter((a) => a.state).map((a) => ({ name: a.label ?? labelOf(a.agent) ?? a.agent, ours: !startUnknown(a.runs) })));
  let busy = $state(false);
  let problem = $state<string>();
  /** Why it couldn't be removed, said by Remove. */
  let removeProblem = $state<string>();
  let stale = $state(false);
  /** What was said of the last save, until something is typed. */
  let saved = $state<string>();
  /** Something was typed or chosen: what was said of the last save no longer holds. */
  function touched() { saved = undefined; problem = undefined; }
  function set(change: Partial<ProfileDraft>) {
    if (!d.draft) return;
    Object.assign(d.draft, change);
    touched();
  }
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.config(team) });

  async function save() {
    const draft = d.draft && ($state.snapshot(d.draft) as ProfileDraft);
    if (!d.base || !draft || !d.dirty) return;
    const wrong = draftProblem(draft);
    if (wrong) { problem = wrong; return; }
    busy = true; problem = undefined; saved = undefined;
    const changes = changesOf(d.base.value, draft);
    try {
      const r = await (await session.api(team)).setProfile(name, changes, d.base.version);
      d.adopt(readOf(r.profile));
      qc.setQueryData<AgentConfig>(keys.config(team, 'read', name), (c) => c && { ...c, profile: r.profile });
      saved = savedSaid(changes, running);
      refresh();
    } catch (e) {
      if (isStale(e)) stale = true; else problem = saidOf(e);
    } finally { busy = false; }
  }
  /** Reads it again and takes what is there. */
  async function reload() {
    problem = undefined;
    const p = (await config.refetch()).data?.profile;
    if (p) { d.adopt(readOf(p)); stale = false; }
  }
  async function remove() {
    const yes = await ask({ title: `Remove profile ${name}?`, message: `An agent of yours that runs with it won't start again in ${team} until you choose another profile for it, or none. One running now carries on until it stops. Its notes go with it. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days: Changes puts it back.`, yes: 'Remove', destructive: true });
    if (!yes) return;
    busy = true; removeProblem = undefined;
    try {
      await (await session.api(team)).removeProfile(name);
      await config.refetch();
      refresh();
    } catch (e) { removeProblem = saidOf(e); } finally { busy = false; }
  }
  const gone = $derived(!!config.data && !profile);
  /** The button the start command was opened from, while it is open. */
  let starting = $state<HTMLElement>();
</script>

<svelte:head><title>{name} · Profiles · {team} · konnect</title></svelte:head>

<Screen back={teamHref(team, 'profiles')} title={name} testid="profile-editor">
  {#snippet bar()}
    {#if profile}<button type="button" class="kb line small" data-testid="start-agent" onclick={(e) => { starting = e.currentTarget; }}>Get start command</button>{/if}
  {/snippet}
  {#if config.error}<p class="k-problem" role="alert">{saidOf(config.error)}</p>{/if}
  {#if config.isPending}<p class="k-hint">Reading…</p>{/if}
  {#if gone}
    <p class="k-notice" data-testid="profile-gone"><Icon name="info" /><span>You have no profile {name} now. If it was removed, <a href={changesHref(team, { profile: name })} data-testid="profile-gone-changes">Changes</a> puts it back, with its notes, for {CONFIG_REMOVED_KEPT_DAYS} days after.</span></p>
  {/if}
  {#if profile && d.draft}
    {@const draft = d.draft}
    <div class="intro">
      <p class="k-body">A profile is a reusable setup for your agents in {team}. Every agent that runs with it gets these settings.</p>
      {#if users}
        <p class="k-body" data-testid="profile-used-by"><strong>Used by</strong> {#each users as a, i (a.agent)}{i ? ', ' : ''}<a href={memberHref(team, a.agent, 'agent')}>{a.label ?? labelOf(a.agent) ?? a.agent}</a>{a.state ? ' (running)' : ''}{:else}none of your agents yet. Choose it on an agent's page, or start an agent with it: Get start command, above, gives you the command.{/each}</p>
      {/if}
    </div>
    <section class="k-section group" data-testid="group-live">
      <div class="group-head"><h2>{REACHES.live.title}</h2><p class="k-body small">{REACHES.live.says}</p></div>
      <Setting testid="purpose" name={SETTINGS.purpose.name} says="One line on what this profile is for. You see it in your list of profiles, and the agent is told it.">
        <div class="k-card"><Field testid="profile-purpose" label="Purpose" bind:value={draft.purpose} oninput={touched} placeholder="Reviews pull requests" max={LIMITS.purpose} /></div>
      </Setting>
      <Setting testid="instructions" name={SETTINGS.instructions.name} says="How the agent should work. These add to your team's guidance and your own instructions.">
        <div class="k-card"><Field testid="profile-instructions" label="Instructions" bind:value={draft.instructions} oninput={touched} placeholder="Read the whole diff before commenting. Say what you checked." max={LIMITS.instructions} lines={8} /></div>
        {#snippet more()}
          <p>The agent reads konnect's own words first, then the team's guidance, your instructions, and these.</p>
          <p>Your agents can change the purpose, instructions, schedules and the channels that wake them when you ask, unless they take work from anyone in the team. Only you can change the other settings. Earlier versions are in History.</p>
        {/snippet}
      </Setting>
      {#if config.data}<PromptPreview {team} agent={agentForProfile(agents.data?.agents, name, me.data?.actor)} config={config.data} {draft} channels={channelNames} />{/if}
      <Setting testid="schedules" name="Schedules" says="Times at which the agent is woken and given something to do.">
        <div class="k-card">
          {#each profile.schedules as s (s.name)}
            <div class="k-row" data-testid="profile-schedule-{s.name}"><Icon name="history" /><span class="k-row-label">{s.name}<span class="sub">{s.cron ? `${s.cron} (${s.tz})` : `every ${s.every}${s.while_idle ? ', while idle' : ''}`}: {s.words}</span></span></div>
          {:else}<p class="k-hint">No schedules.</p>{/each}
        </div>
        <p class="k-body small">You can't edit these here. Use <code>konnect profile schedule set {name}</code>{actForShown(draft.act_for) === 'team' ? '' : ', or ask an agent that runs with this profile'}.</p>
        {#snippet more()}
          <p>Each schedule goes to every running agent with this profile. If the agent is working, it waits for that turn to end.</p>
          <p>One missed while the agent isn't running is skipped, unless a machine that hosts agents starts it for the schedule.</p>
        {/snippet}
      </Setting>
    </section>
    <section class="k-section group" data-testid="group-start">
      <div class="group-head"><h2>{REACHES.start.title}</h2><p class="k-body small">{REACHES.start.says}</p></div>
      <Setting testid="act-for" name={SETTINGS.act_for.name} says="Whose messages the agent acts on.">
        <div class="k-card" role="radiogroup" aria-label={SETTINGS.act_for.name}>
          {#each ACT_FOR_CHOICES as c (c.value)}<Choice testid="act-for-{c.value}" label={c.label} detail={c.says} chosen={actForShown(draft.act_for) === c.value} onchoose={() => set({ act_for: c.value })} />{/each}
        </div>
        {#snippet more()}
          <p>Only you can change this, never an agent.</p>
          <p>The agent is told this rule; nothing blocks it from breaking it. What limits its actions is "{SETTINGS.permissions.name}", below.</p>
        {/snippet}
      </Setting>
      {#if actForShown(draft.act_for) === 'me'}
        <Setting testid="directed-by" name={SETTINGS.directed_by.name} says="Your other agents whose messages it acts on, as if they were yours.">
          <div class="k-card"><NameChoices testid="profile-directed-by" label={SETTINGS.directed_by.name} value={draft.directed_by} have={agentLabels} none="You have no agents in {team}." goneSaid="no agent of yours in {team} now" onchange={(v) => set({ directed_by: v })} /></div>
          {#snippet more()}<p>This isn't applied to an agent started from another machine with <code>--on</code>.</p>{/snippet}
        </Setting>
      {/if}
      <Setting testid="level" name={SETTINGS.permissions.name} says="How far the agent goes before it stops to ask you.">
        <div class="k-card" role="radiogroup" aria-label={SETTINGS.permissions.name}>
          {#each LEVEL_CHOICES as c (c.value)}<Choice testid="level-{c.value}" label={c.label} detail={c.says} chosen={draft.level === c.value} onchoose={() => set({ level: c.value })} />{/each}
        </div>
        {#snippet more()}
          <p>Only you can change this, never an agent.</p>
          <p>Claude Code, Codex or OpenCode, whichever runs the agent, enforces this. Its own settings can already allow some things at Ask.</p>
          <p>A permission option typed in the start command wins over this. An agent started from another machine with <code>--on</code> always runs at Ask.</p>
        {/snippet}
      </Setting>
      <Setting testid="wake-on" name={SETTINGS.wake_on.name} says="Every message in a channel you tick wakes the agent. A mention or a direct message does too.">
        <div class="k-card"><NameChoices testid="profile-wake-on" label="Channels that wake it" prefix="#" value={draft.wake_on} have={channelNames} none="{team} has no channels." goneSaid="no channel in {team} now" onchange={(v) => set({ wake_on: v })} /></div>
        {#snippet more()}
          <p>Each time the agent wakes, it uses your model.</p>
          <p>While the agent isn't running, messages wait for it unread.</p>
          <p>When agents have answered each other many times with no person writing, konnect stops waking them. Their messages wait unread until a person writes.</p>
        {/snippet}
      </Setting>
      <Setting testid="models" name={SETTINGS.models.name} says="The model to use in each program you might start the agent in. Leave one empty for that program's default.">
        <div class="k-card">
          {#each HARNESSES as h (h)}
            <div class="model"><span class="model-name">{HARNESS_NAMES[h]}</span><Field testid="profile-model-{h}" label="Model for {HARNESS_NAMES[h]}" bind:value={draft.models[h]} oninput={touched} placeholder="Default" mono plain /></div>
          {/each}
        </div>
        {#snippet more()}
          <p>Type the model's name as that program spells it. konnect doesn't check that it exists.</p>
          <p>A model typed in the start command wins over this.</p>
        {/snippet}
      </Setting>
      <Setting testid="mcp" name={SETTINGS.mcp.name} says="Extra tools for the agent, such as GitHub's or a database's.">
        <McpServers testid="profile-mcp" value={draft.mcp} onchange={(v) => set({ mcp: v })} />
        {#snippet more()}<p>If a server needs a variable that isn't set on the machine, the agent starts without that server, and konnect says so.</p>{/snippet}
      </Setting>
    </section>
    <div class="save">
      {#if stale || d.moved}<Moved what="Profile {name}" onreload={reload} />{/if}
      {#if problem}<p class="k-problem" role="alert" data-testid="profile-problem">{problem}</p>{/if}
      <div class="save-row">
        <p role="status" data-testid="profile-saved">{d.dirty ? 'You have unsaved changes.' : (saved ?? '')}</p>
        <button type="button" class="kb fill" data-testid="profile-save" disabled={busy || !d.dirty} onclick={save}>{busy ? 'Saving…' : saved && !d.dirty ? 'Saved' : `Save in ${team}`}</button>
      </div>
    </div>
  {/if}
  {#if profile}
    <section class="k-section">
      <h2 class="k-section-title">Memory and history</h2>
      {#key name}<NotesSection {team} profile={name} title="Memory" />{/key}
      <div class="k-card">
        <a class="k-row" href={changesHref(team, { profile: name })} data-testid="history"><Icon name="history" /><span class="k-row-label">History</span><span class="k-row-detail">earlier versions</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <button type="button" class="k-row destructive" data-testid="profile-remove" disabled={busy} onclick={remove}><Icon name="delete" /><span class="k-row-label">Remove profile</span></button>
      </div>
      {#if removeProblem}<p class="k-problem" role="alert" data-testid="profile-remove-problem">{removeProblem}</p>{/if}
    </section>
  {/if}
</Screen>

{#if starting}<RunCommand {team} profile={name} anchor={starting} onclose={() => { starting = undefined; }} />{/if}

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .small { font-size: var(--fs-sm); }
  .small code { font-family: var(--font-mono); overflow-wrap: anywhere; }
  .group { margin-top: 12px; }
  .group > :global(details + .setting) { margin-top: 16px; }
  .group-head { display: flex; flex-direction: column; gap: 2px; margin-bottom: 8px; padding-bottom: 10px; border-bottom: 2px solid var(--line-strong); }
  .group-head h2 { font-size: var(--fs-lg); font-weight: 700; }
  .intro { display: flex; flex-direction: column; gap: 8px; }
  .intro strong { color: var(--ink); }
  .intro a { color: var(--accent); font-weight: 600; }
  .k-notice a { color: var(--accent); font-weight: 700; }
  /* Save stays at the foot of the screen while its settings scroll by, and comes to rest under them. */
  .save { position: sticky; bottom: 0; z-index: 4; display: flex; flex-direction: column; gap: 8px; padding: 10px 0; border-top: 1px solid var(--line); background: var(--surface); }
  .save-row { display: flex; align-items: center; justify-content: flex-end; gap: 12px; }
  .save-row p { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-sm); }
  .save .kb { flex: none; }
  .model { display: flex; align-items: center; }
  .model-name { flex: 0 0 120px; padding-left: 14px; font-size: var(--fs-sm); }
  .model > :global(.field) { flex: 1; min-width: 0; }
</style>
