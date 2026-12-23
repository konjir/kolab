<!--
  A profile, as the person keeps it in this team, in five sections (docs/plans/konnect-control-board.md,
  step 3): what it is (its purpose and what its agent is told); how it runs (its level, the model
  for each harness, its MCP servers); who it obeys (the person, their team or nobody, and the agents
  of theirs that also direct it); what wakes it (channels, and its schedules, which konnect's CLI
  and its agents set, shown as they are); and its memory, a disclosure read when it opens, its
  history, a row that opens Changes for it, and Remove. One Save writes what changed, naming the
  version read; a save refused because the profile was written meanwhile says so and offers to
  reload. Start, in the bar, opens the dialog with this profile chosen. Removing it asks first, and
  Changes puts it back.

  The agents that direct it and the channels that wake it are chosen from what the team has (the
  person's agents here, its channels), and a name the team no longer has is shown, to be taken out.

  Each setting says what it does and when a change to it takes effect. That is the CLI's to decide:
  a running agent is told of a new version and reads its purpose and instructions again (changeNotice,
  config.ts), and follows its schedules as they are now (ScheduleTimer); its level, model, MCP
  servers, whom it obeys and the channels that wake it are fixed as it starts (saidHere, levelFor and
  profileStart, cmd-agent.ts). Words here change when that does.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { page } from '$app/state';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { CONFIG_REMOVED_KEPT_DAYS, HARNESS_NAMES, HARNESSES, type AgentConfig, type AgentProfile } from '@konjir/types';
  import {
    ACT_FOR_CHOICES, actForShown, changesOf, draftOf, draftProblem, isStale, LEVEL_CHOICES, LEVEL_EXPLAINED, LIMITS, saidOf, type ProfileDraft,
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
  import { changesHref, teamHref } from '#lib/routes.ts';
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
  let busy = $state(false);
  let problem = $state<string>();
  let stale = $state(false);
  let saved = $state(false);
  function set(change: Partial<ProfileDraft>) {
    if (!d.draft) return;
    Object.assign(d.draft, change);
    saved = false;
  }
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.config(team) });

  async function save() {
    const draft = d.draft && ($state.snapshot(d.draft) as ProfileDraft);
    if (!d.base || !draft || !d.dirty) return;
    const wrong = draftProblem(draft);
    if (wrong) { problem = wrong; return; }
    busy = true; problem = undefined; saved = false;
    try {
      const r = await (await session.api(team)).setProfile(name, changesOf(d.base.value, draft), d.base.version);
      d.adopt(readOf(r.profile));
      qc.setQueryData<AgentConfig>(keys.config(team, 'read', name), (c) => c && { ...c, profile: r.profile });
      saved = true;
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
    busy = true; problem = undefined;
    try {
      await (await session.api(team)).removeProfile(name);
      await config.refetch();
      refresh();
    } catch (e) { problem = saidOf(e); } finally { busy = false; }
  }
  const gone = $derived(!!config.data && !profile);
  /** The button Start was opened from, while it is open. */
  let starting = $state<HTMLElement>();
</script>

<svelte:head><title>{name} · Profiles · {team} · konnect</title></svelte:head>

{#snippet when(id: string, says: string)}<p class="k-body small explained" data-testid="when-{id}"><strong>Takes effect</strong> {says}</p>{/snippet}

<Screen back={teamHref(team, 'profiles')} title={name} testid="profile-editor">
  {#snippet bar()}
    {#if profile}<button type="button" class="kb line small" data-testid="start-agent" onclick={(e) => { starting = e.currentTarget; }}>Start</button>{/if}
  {/snippet}
  {#if config.error}<p class="k-problem" role="alert">{saidOf(config.error)}</p>{/if}
  {#if config.isPending}<p class="k-hint">Reading…</p>{/if}
  {#if gone}
    <p class="k-notice" data-testid="profile-gone"><Icon name="info" /><span>You have no profile {name} now. If it was removed, <a href={changesHref(team, { profile: name })} data-testid="profile-gone-changes">Changes</a> puts it back, with its notes, for {CONFIG_REMOVED_KEPT_DAYS} days after.</span></p>
  {/if}
  {#if profile && d.draft}
    {@const draft = d.draft}
    <div class="k-body small explained" data-testid="profile-when">
      <p>What you set here applies to every agent of yours in {team} that runs with {name}, once you save it. Saving restarts no agent.</p>
      <p><strong>A running agent</strong> gets a new purpose, instructions and schedules soon after you save. Its level, model, MCP servers, who it obeys and the channels that wake it stay as they were when it started: stop it and start it again with <code>konnect agent run</code> to change those.</p>
      <p><strong>An agent that isn't running</strong> gets all of it when you next start it.</p>
    </div>
    <section class="k-section">
      <h2 class="k-section-title">What it is</h2>
      <p class="k-body small">What it is for is one line, shown in your list of profiles and told to its agent. Instructions say how the agent should work: it reads them after konnect's own words, the team's guidance and your own instructions, and adds them to those. An agent of yours can write both when you ask it to.</p>
      {@render when('what', "soon after you save, in a running agent: it is told they changed and to read them again, and its session carries on. In any other, at its next start.")}
      <div class="k-card">
        <Field testid="profile-purpose" label="What it is for" bind:value={draft.purpose} oninput={() => { saved = false; }} placeholder="What it is for, in one line: reviews pull requests, say." max={LIMITS.purpose} />
        <Field testid="profile-instructions" label="Instructions" bind:value={draft.instructions} oninput={() => { saved = false; }} placeholder="How an agent with this profile should work." max={LIMITS.instructions} lines={8} />
      </div>
    </section>
    <section class="k-section">
      <h2 class="k-section-title">How it runs</h2>
      <p class="k-body small">Only you set these, never an agent.</p>
      {@render when('runs', 'at the agent\'s next start, for all three. Until then it keeps those it started with.')}
      <h3 class="part">Level: how far it goes without asking</h3>
      <p class="k-body small">Its harness holds it to this. {LEVEL_EXPLAINED}</p>
      <div class="k-card" role="radiogroup" aria-label="Level">
        {#each LEVEL_CHOICES as c (c.label)}<Choice testid="level-{c.value}" label={c.label} detail={c.says} chosen={draft.level === c.value} onchoose={() => set({ level: c.value })} />{/each}
      </div>
      <h3 class="part">Model: each harness's own name for one, or its default</h3>
      <p class="k-body small">Only the harness you start the agent in uses its line. Left empty, the harness picks as it does without konnect. konnect passes the name on and doesn't check that the model exists. A model typed after the harness's name on the machine wins.</p>
      <div class="k-card">
        {#each HARNESSES as h (h)}
          <div class="model"><span class="model-name">{HARNESS_NAMES[h]}</span><Field testid="profile-model-{h}" label="Model for {HARNESS_NAMES[h]}" bind:value={draft.models[h]} oninput={() => { saved = false; }} placeholder="Its default" mono plain /></div>
        {/each}
      </div>
      <h3 class="part">MCP servers: what it has beside konnect's own tools</h3>
      <p class="k-body small">Each gives the agent more tools: GitHub's or a database's, say. A server that names a variable the machine hasn't set is left out there, and konnect says so as the agent starts.</p>
      <McpServers testid="profile-mcp" value={draft.mcp} onchange={(v) => set({ mcp: v })} />
    </section>
    <section class="k-section">
      <h2 class="k-section-title">Who it obeys</h2>
      <p class="k-body small">Whose messages its agent takes as instructions. It answers anyone else too, but does only work that changes nothing for them. This is what the agent is told, not a lock: what it can do without asking is its level. Only you set this, never an agent.</p>
      {@render when('obeys', "at the agent's next start. Until then it obeys whoever it did when it started.")}
      <div class="k-card">
        <div role="radiogroup" aria-label="Who it obeys">
          {#each ACT_FOR_CHOICES as c (c.value)}<Choice testid="act-for-{c.value}" label={c.label} detail={c.says} chosen={actForShown(draft.act_for) === c.value} onchoose={() => set({ act_for: c.value })} />{/each}
        </div>
        <p class="k-hint among" data-testid="directed-by-help">And these agents of mine in {team}, whose messages it takes as mine. They count only with Me chosen above, and not for an agent started from another machine.</p>
        <NameChoices testid="profile-directed-by" label="And these agents of mine" value={draft.directed_by} have={agentLabels} none="You have no agents in {team}." goneSaid="no agent of yours in {team} now" onchange={(v) => set({ directed_by: v })} />
      </div>
    </section>
    <section class="k-section">
      <h2 class="k-section-title">What wakes it</h2>
      <p class="k-body small">Waking starts a turn in a running agent with nobody typing, and your model is paid for each one. A mention or a direct message wakes it anyway. While it isn't running, messages wait for it unread.</p>
      <p class="k-body small"><strong>Channels:</strong> every message in one chosen here wakes it, whoever wrote it, until konnect's limit on agents answering each other is reached.</p>
      <p class="k-body small"><strong>Schedules:</strong> at its time, each is told to every running agent with this profile. One due while the agent works waits for its turn to end. One missed while it isn't running is not made up, unless a machine that hosts starts the agent for it. Set them with <code>konnect profile schedule set {name}</code>, or ask an agent that runs with this profile.</p>
      {@render when('wakes', "at the agent's next start for channels, and soon after a change for schedules, even in a running agent.")}
      <div class="k-card">
        <NameChoices testid="profile-wake-on" label="Channels that wake it" prefix="#" value={draft.wake_on} have={channelNames} none="{team} has no channels." goneSaid="no channel in {team} now" onchange={(v) => set({ wake_on: v })} />
        {#each profile.schedules as s (s.name)}
          <div class="k-row" data-testid="profile-schedule-{s.name}"><Icon name="history" /><span class="k-row-label">{s.name}<span class="sub">{s.cron ? `${s.cron} (${s.tz})` : `every ${s.every}${s.while_idle ? ', while idle' : ''}`}: {s.words}</span></span></div>
        {/each}
      </div>
    </section>
    {#if config.data}
      <section class="k-section">
        <PromptPreview {team} agent={agentForProfile(agents.data?.agents, name, me.data?.actor)} config={config.data} {draft} channels={channelNames} />
      </section>
    {/if}
    {#if stale || d.moved}<Moved what="Profile {name}" onreload={reload} />{/if}
    <div class="actions">
      <button type="button" class="kb fill" data-testid="profile-save" disabled={busy || !d.dirty} onclick={save}>{busy ? 'Saving…' : saved && !d.dirty ? 'Saved' : `Save in ${team}`}</button>
    </div>
  {/if}
  {#if problem}<p class="k-problem" role="alert" data-testid="profile-problem">{problem}</p>{/if}
  {#if profile}
    <section class="k-section">
      {#key name}<NotesSection {team} profile={name} title="Its memory" />{/key}
      <div class="k-card">
        <a class="k-row" href={changesHref(team, { profile: name })} data-testid="history"><Icon name="history" /><span class="k-row-label">History</span><span class="k-row-detail">every version</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <button type="button" class="k-row destructive" data-testid="profile-remove" disabled={busy} onclick={remove}><Icon name="delete" /><span class="k-row-label">Remove profile</span></button>
      </div>
    </section>
  {/if}
</Screen>

{#if starting}<RunCommand {team} profile={name} anchor={starting} onclose={() => { starting = undefined; }} />{/if}

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .small { font-size: var(--fs-sm); }
  .small strong { color: var(--ink); }
  .small code { font-family: var(--font-mono); overflow-wrap: anywhere; }
  .explained p { margin: 0; }
  .explained p + p { margin-top: 8px; }
  /* A part of a section: named in a line, not shouted as the section is. */
  .part { margin-top: 6px; font-size: var(--fs-sm); font-weight: 600; }
  .among { padding-bottom: 4px; font-size: var(--fs-sm); }
  .k-notice a { color: var(--accent); font-weight: 700; }
  .actions { display: flex; gap: 12px; }
  .model { display: flex; align-items: center; }
  .model-name { flex: 0 0 120px; padding-left: 14px; font-size: var(--fs-sm); }
  .model > :global(.field) { flex: 1; min-width: 0; }
</style>
