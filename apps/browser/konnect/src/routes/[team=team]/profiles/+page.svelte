<!--
  Profiles: the person's profiles in this team, each saying how an agent that runs with it behaves
  (konnect agent run --profile <name>): what it is for, how far it goes without asking, what it has,
  and which agents use it. Under them, a new one, from nothing, from a kind of work
  (starting-points.ts) or as a copy of one of theirs (`?from=<name>`, a profile's Duplicate), or
  copied from another team; and one row to Changes, where every write is kept and a removed profile
  is put back (docs/plans/konnect-control-board.md, step 3).
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { HARNESS_NAMES, HARNESSES, MAX_PROFILES, type AgentProfileLine } from '@konjir/types';
  import { asName, LEVEL_CHOICES, profileNameProblem, saidOf } from '#lib/agent-config.ts';
  import Choice from '#lib/config/Choice.svelte';
  import CopyFrom from '#lib/config/CopyFrom.svelte';
  import Field from '#lib/config/Field.svelte';
  import Scope from '#lib/config/Scope.svelte';
  import { copyOf, freeName, STARTING_POINTS } from '#lib/config/starting-points.ts';
  import { myAgentsQuery, profilesQuery } from '#lib/queries.svelte.ts';
  import { changesHref, profileHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const qc = useQueryClient();
  const profiles = profilesQuery(() => data.team);
  const agents = myAgentsQuery(() => data.team);
  const have = $derived((profiles.data ?? []).map((x) => x.name));

  /** What the new one starts from: '' nothing, `kind:<name>` a kind of work, `copy:<name>` one of theirs. */
  let from = $state('');
  let name = $state('');
  /** The name put there for the person, until they type one. */
  let given = $state('');
  let busy = $state(false);
  let problem = $state<string>();
  let making = $state<HTMLElement>();

  function start(next: string) {
    from = next;
    problem = undefined;
    if (name && name !== given) return;
    name = given = next ? freeName(next.slice(5), have) : '';
  }
  // Duplicate, on a profile's page, leads here with it chosen, once the profiles are read.
  const asked = $derived(page.url.searchParams.get('from'));
  /** The one taken already: a later read of the profiles doesn't undo what was chosen since. */
  let taken: string | undefined;
  $effect(() => {
    if (!asked || taken === asked || !profiles.data?.some((p) => p.name === asked)) return;
    taken = asked;
    untrack(() => start(`copy:${asked}`));
    making?.scrollIntoView({ block: 'start' });
  });

  async function create(e: SubmitEvent) {
    e.preventDefault();
    problem = profileNameProblem(name, have);
    if (problem) return;
    busy = true;
    try {
      const api = await session.api(data.team);
      const source = from.startsWith('copy:') ? (await api.readConfig(from.slice(5))).profile : undefined;
      if (from.startsWith('copy:') && !source) { problem = `You have no profile ${from.slice(5)} now.`; return; }
      await api.setProfile(name, source ? copyOf(source) : STARTING_POINTS.find((s) => `kind:${s.name}` === from)?.changes() ?? {});
      void qc.invalidateQueries({ queryKey: keys.config(data.team) });
      await goto(profileHref(data.team, name));
    } catch (err) { problem = saidOf(err); } finally { busy = false; }
  }

  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  /** What a profile gives, in a few words each: its level, the models it names, and how much it has. */
  const gives = (p: AgentProfileLine) => [
    LEVEL_CHOICES.find((l) => l.value === (p.permissions?.level ?? 'ask'))!.label,
    ...HARNESSES.flatMap((h) => (p.models?.[h] ? [`${HARNESS_NAMES[h]}: ${p.models[h]}`] : [])),
    ...(p.mcp?.length ? [count(p.mcp.length, 'MCP server')] : []),
    ...(p.schedules ? [count(p.schedules, 'schedule')] : []),
    ...(p.notes ? [count(p.notes, 'note')] : []),
  ];
  const usersOf = (profile: string) => (agents.data?.agents ?? []).filter((a) => a.profile === profile).map((a) => ({ name: a.label ?? a.agent, running: !!a.state }));
</script>

<svelte:head><title>Profiles · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'agents')} title="Profiles" testid="profiles">
  <Scope scope="profile" team={data.team} testid="profiles-scope" />
  <p class="k-body">A profile is a reusable setup: what an agent is told, how far it goes without asking, what wakes it, its model and tools, and a memory of its own. It adds to your instructions and memory. Which profile an agent runs with is chosen on that agent's page. The same profile runs in Claude Code, Codex and OpenCode.</p>
  {#if profiles.error}<p class="k-problem" role="alert">{saidOf(profiles.error)}</p>{/if}
  <section class="k-section">
    <h2 class="k-section-title">Your profiles</h2>
    <div class="k-card">
      {#if profiles.isPending}<p class="k-hint">Reading…</p>{/if}
      {#if profiles.data?.length === 0}<p class="k-hint">No profiles yet. Start from a kind of work, below, and change it to suit you.</p>{/if}
      {#each profiles.data ?? [] as p (p.name)}
        {@const users = usersOf(p.name)}
        <a class="k-row" href={profileHref(data.team, p.name)} data-testid="profile-{p.name}">
          <Icon name="profiles" />
          <span class="k-row-label">{p.name}{#if p.purpose}<span class="sub">{p.purpose}</span>{/if}
            <span class="tags" data-testid="profile-gives-{p.name}">{#each gives(p) as g, i (g)}<span class="tag" class:all={i === 0 && p.permissions?.level === 'all'}>{g}</span>{/each}</span>
          </span>
          {#if users.length}<span class="users" data-testid="profile-users-{p.name}">{#each users as u (u.name)}<span class="user"><span class="dot" class:running={u.running}></span>{u.name}<span class="sr-only">{u.running ? ' (running)' : ' (not running)'}</span></span>{/each}</span>{/if}
          <span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
      {/each}
    </div>
  </section>

  <section class="k-section" bind:this={making}>
    <h2 class="k-section-title">New profile</h2>
    <div class="k-card starts" role="radiogroup" aria-label="What it starts from" data-testid="new-profile-from">
      <Choice testid="start-blank" label="Blank" detail="Nothing filled in." chosen={from === ''} disabled={busy} onchoose={() => start('')} />
      {#each STARTING_POINTS as s (s.name)}<Choice testid="start-{s.name}" label={s.label} detail={s.says} chosen={from === `kind:${s.name}`} disabled={busy} onchoose={() => start(`kind:${s.name}`)} />{/each}
    </div>
    {#if profiles.data?.length}
      <label class="copy">Or copy one of yours
        <select class="k-input" data-testid="start-copy" disabled={busy} value={from.startsWith('copy:') ? from.slice(5) : ''} onchange={(e) => start(e.currentTarget.value ? `copy:${e.currentTarget.value}` : '')}>
          <option value="">Choose a profile</option>
          {#each profiles.data as p (p.name)}<option value={p.name}>{p.name}</option>{/each}
        </select>
      </label>
    {/if}
    {#if from.startsWith('copy:')}<p class="k-body small">Everything but its memory and history is copied. The two change apart after that.</p>{/if}
    <form class="k-card" onsubmit={create}>
      <Field testid="new-profile" label="A new profile's name" bind:value={name} oninput={(v) => { name = asName(v); }} placeholder="Its name: reviewer, say" plain disabled={busy} />
      <button type="submit" class="k-row" data-testid="new-profile-create" disabled={busy}><Icon name="add" /><span class="k-row-label">{busy ? 'Making it…' : `Make the profile in ${data.team}`}</span></button>
    </form>
    <p class="k-body small">Lowercase letters, digits and -. You keep at most {MAX_PROFILES} in {data.team}.</p>
    {#if problem}<p class="k-problem" role="alert" data-testid="new-profile-problem">{problem}</p>{/if}
    <CopyFrom team={data.team} what="profile" {have} />
  </section>

  <div class="k-card">
    <a class="k-row" href={changesHref(data.team)} data-testid="changes-all"><Icon name="history" /><span class="k-row-label">Changes</span><span class="k-row-detail">every write, and what was removed</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
  </div>
</Screen>

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .small { font-size: var(--fs-sm); }
  .tags { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
  .tag { padding: 1px 8px; border: 1px solid var(--line); border-radius: var(--r-full); background: var(--surface); font-size: var(--fs-xs); font-weight: 500; color: var(--ink-muted); overflow-wrap: anywhere; }
  .tag.all { border-color: var(--boundary); color: var(--boundary); }
  .users { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; font-size: var(--fs-sm); color: var(--ink-muted); }
  .user { display: inline-flex; align-items: center; gap: 6px; }
  .dot { box-sizing: border-box; width: 9px; height: 9px; border-radius: 50%; border: 2px solid var(--line-strong); }
  .dot.running { border-color: var(--clean); background: var(--clean); }
  .copy { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: var(--fs-sm); color: var(--ink-muted); }
  @media (min-width: 720px) {
    .starts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; background: var(--line); }
    .starts > :global(.k-row) { align-items: flex-start; border-top: 0; background: var(--surface-raised); }
    .starts > :global(.k-row[aria-checked='true']), .starts > :global(.k-row:hover) { background: var(--accent-soft); }
  }
</style>
