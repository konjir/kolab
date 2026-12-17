<!--
  A profile (the Expo app's agent-profile/[name].tsx): what it is for, what its agent is told, whose
  messages it carries out, the agents of the person's that also direct it, the channels that wake it,
  how far it goes unasked, its memory and its history. One Save writes what changed, naming the
  version read; a save refused because the profile was written meanwhile says so and offers to
  reload. Removing it asks first, and its history puts it back.

  It shows the profile as an agent here runs with it, merged, each field the team's layer sets saying
  so, with "Use every team's" to hand it back; a switch says where a save goes, every team or this
  team only (`?layer=team` starts it there). A profile only this team's layer has says so, and is
  written there. Its schedules are kept as they are: konnect's CLI and its agents set them.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { page } from '$app/state';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { CONFIG_REMOVED_KEPT_DAYS, type AgentConfig, type AgentProfile, type ConfigLayer, type ProfileField } from '@konjir/types';
  import {
    ACT_FOR_CHOICES, afterWrite, changesFor, changesOf, draftOf, draftProblem, FIELD_OF, isStale, isTeamOnly, layerParam, LEVEL_CHOICES, LEVEL_EXPLAINED, LIMITS, saidOf, teamFields,
    type ProfileDraft,
  } from '#lib/agent-config.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import Choice from '#lib/config/Choice.svelte';
  import { Draft, type Read } from '#lib/config/draft.svelte.ts';
  import Field from '#lib/config/Field.svelte';
  import HistorySection from '#lib/config/HistorySection.svelte';
  import LayerSwitch from '#lib/config/LayerSwitch.svelte';
  import Moved from '#lib/config/Moved.svelte';
  import NotesSection from '#lib/config/NotesSection.svelte';
  import { configQuery, versionsQuery } from '#lib/queries.svelte.ts';
  import { teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  /** A form's draft, with the merged profile it was read from: whose versions a save names. */
  type Form = ProfileDraft & { read: AgentProfile };
  const valueOf = (p: AgentProfile): Form => ({ ...draftOf(p), read: p });
  const readOf = (p: AgentProfile): Read<Form> => ({ version: p.version, value: valueOf(p) });
  /** Whether a read is newer than the draft's, by either layer's version: a write to either counts it up, and a layer removed elsewhere takes it to 0. */
  const isNewer = (r: Read<Form>, b: Read<Form>) => {
    const [rv, bv, rt, bt] = [r.value.read.version, b.value.read.version, r.value.read.team_version ?? 0, b.value.read.team_version ?? 0];
    return rv > bv || rt > bt || (rv === 0 && bv > 0) || (rt === 0 && bt > 0);
  };

  let { data } = $props();
  const name = $derived(page.params.name!);
  const team = $derived(data.team);
  const qc = useQueryClient();
  const config = configQuery(() => data.team, () => name);
  const profile = $derived(config.data?.profile ?? undefined);
  const only = $derived(isTeamOnly(profile));
  let chosen = $state<ConfigLayer>(untrack(() => layerParam(page.url.searchParams.get('layer'))) ?? 'base');
  const layer = $derived<ConfigLayer>(only ? 'team' : chosen);
  const d = new Draft<Form>((a, b) => Object.keys(changesOf(a, b)).length === 0, isNewer);
  $effect(() => { const r = profile ? readOf(profile) : undefined; untrack(() => d.read(r)); });
  let busy = $state(false);
  let problem = $state<string>();
  let stale = $state(false);
  let saved = $state(false);
  // What the team's layer sets, as last read: in every team's view, it is not edited here.
  const ours = $derived(!only ? teamFields(d.base?.value.read) : []);
  const locked = (f: ProfileField) => layer === 'base' && ours.includes(f);
  function set(change: Partial<ProfileDraft>) {
    if (!d.draft) return;
    for (const [k, v] of Object.entries(change)) if (!locked(FIELD_OF[k as keyof ProfileDraft])) (d.draft as unknown as Record<string, unknown>)[k] = v;
    saved = false;
  }
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.config(team) });
  // The layers its notes may be in here: the base while the base has it, and the team's unless the team's layer removed it (its newest version there is the removal).
  const teamHistory = versionsQuery(() => team, () => ({ profile: name, layer: 'team' }), () => !!profile && !(profile.team_version ?? 0));
  const noteLayers = $derived<ConfigLayer[]>(!profile ? [] : [
    ...(profile.version > 0 ? ['base' as const] : []),
    ...(!(profile.team_version ?? 0) && teamHistory.data?.[0]?.removed ? [] : ['team' as const]),
  ]);

  /** The switch: a draft is of the layer it was made in, so with one unsaved it asks first, and switching drops it. */
  async function switchTo(l: ConfigLayer) {
    if (l === chosen) return;
    if (d.dirty && d.base) {
      const yes = await ask({ title: 'Discard your changes?', message: `They were for ${chosen === 'base' ? 'every team' : `${team} only`}, and aren't saved. Save them first to keep them.`, yes: 'Discard', destructive: true });
      if (!yes) return;
      d.adopt(d.base);
    }
    chosen = l; saved = false; problem = undefined;
  }

  async function save() {
    const draft = d.draft && ($state.snapshot(d.draft) as Form);
    if (!d.base || !draft || !d.dirty) return;
    const wrong = draftProblem(draft);
    if (wrong) { problem = wrong; return; }
    const was = d.base.value.read;
    // Never, to every team, a field this team sets: the form showed the team's value of it.
    const changes = changesFor(changesOf(d.base.value, draft), layer, !only ? teamFields(was) : []);
    if (!Object.keys(changes).length) { problem = `Nothing here is every team's to save: what you changed is set for ${team} only. Switch to ${team} only to save it there.`; return; }
    busy = true; problem = undefined; saved = false;
    try {
      const r = await (await session.api(team)).setProfile(name, changes, layer === 'team' ? was.team_version : was.version, layer);
      const now = afterWrite(was, r.profile, layer, team);
      d.adopt(readOf(now));
      qc.setQueryData<AgentConfig>(keys.config(team, 'read', name, ''), (c) => c && { ...c, profile: now });
      saved = true;
      refresh();
    } catch (e) {
      if (isStale(e)) stale = true; else problem = saidOf(e);
    } finally { busy = false; }
  }
  /** Reads it again and takes what is there: after a reload asked for, and after a write whose merged result only the server knows. */
  async function reload() {
    problem = undefined;
    const p = (await config.refetch()).data?.profile;
    if (p) { d.adopt(readOf(p)); stale = false; }
  }
  async function handBack(f: ProfileField) {
    if (!d.base) return;
    busy = true; problem = undefined; saved = false;
    try {
      await (await session.api(team)).setProfile(name, {}, d.base.value.read.team_version, 'team', [f]);
      await reload();
      refresh();
    } catch (e) {
      if (isStale(e)) stale = true; else problem = saidOf(e);
    } finally { busy = false; }
  }
  // Which layer a removal is from, and what it says: every team's profile, this team's whole profile, or what this team sets over every team's.
  const removal = $derived(only ? { label: 'Remove profile', title: `Remove profile ${name}?`, says: `It is ${team}'s alone: no agent started here after this runs with it, and its notes here go with it.` }
    : layer === 'base' ? { label: 'Remove profile from every team', title: `Remove profile ${name} from every team?`, says: `No agent started after this runs with every team's ${name}, and every team's notes of it go with it${profile?.team_version ? `; what ${team} sets of it stays, as a profile ${team} alone has` : ''}.` }
      : teamFields(profile).length ? { label: `Remove what ${team} sets`, title: `Remove what ${team} sets of ${name}?`, says: `Its agents here run with every team's profile again, and its notes for ${team} go.` } : undefined);
  async function remove() {
    if (!removal) return;
    const yes = await ask({ title: removal.title, message: `${removal.says} It is kept ${CONFIG_REMOVED_KEPT_DAYS} days: its history, on this screen, puts it back.`, yes: 'Remove', destructive: true });
    if (!yes) return;
    busy = true; problem = undefined;
    try {
      await (await session.api(team)).removeProfile(name, layer);
      await reload();
      refresh();
    } catch (e) { problem = saidOf(e); } finally { busy = false; }
  }
  const gone = $derived(!!config.data && !profile);
</script>

{#snippet ours_(field: ProfileField)}
  {#if ours.includes(field)}
    <div class="ours">
      <p class="k-body small">Set for {team} only, over every team's{layer === 'base' ? `: switch to ${team} only to change it here` : ''}.</p>
      {#if !d.dirty}<button type="button" class="kb line small" data-testid="use-base-{field}" disabled={busy} onclick={() => handBack(field)}>Use every team's</button>{/if}
    </div>
  {/if}
{/snippet}

<svelte:head><title>{name} · Profiles · {team} · konnect</title></svelte:head>

<Screen back={teamHref(team, 'profiles')} title={name} testid="profile-editor">
  {#if config.error}<p class="k-problem" role="alert">{saidOf(config.error)}</p>{/if}
  {#if config.isPending}<p class="k-hint">Reading…</p>{/if}
  {#if gone}<p class="k-notice" data-testid="profile-gone"><Icon name="info" />You have no profile {name} now. If it was removed, its history below puts it back, with its notes, for {CONFIG_REMOVED_KEPT_DAYS} days after.</p>{/if}
  {#if only}<p class="k-notice" data-testid="team-only"><Icon name="team" />Only in {team}: your other teams have no profile {name}. What you save here is {team}'s alone.</p>{/if}
  {#if profile && !only}
    <section class="k-section">
      <h2 class="k-section-title">Where a save goes</h2>
      <div class="k-card"><LayerSwitch {team} value={chosen} onchange={switchTo} /></div>
      <p class="k-body small">{chosen === 'base' ? `This profile in every team you are in. What ${team} sets of it stays ${team}'s.` : `Set for ${team} only, field by field, over every team's: an agent here runs with these where they differ.`}</p>
    </section>
  {/if}
  {#if profile && d.draft}
    {@const draft = d.draft}
    <p class="k-body">Start an agent with this profile from its machine: <code>konnect agent run --profile {name}</code></p>
    <section class="k-section">
      <h2 class="k-section-title">What it is for</h2>
      <div class="k-card"><Field testid="profile-purpose" label="What it is for" bind:value={draft.purpose} oninput={() => { saved = false; }} placeholder="One line: reviews pull requests, say." max={LIMITS.purpose} disabled={locked('purpose')} /></div>
      {@render ours_('purpose')}
    </section>
    <section class="k-section">
      <h2 class="k-section-title">Instructions</h2>
      <p class="k-body small">What its agent is told as it starts, after your own instructions.</p>
      <div class="k-card"><Field testid="profile-instructions" label="Instructions" bind:value={draft.instructions} oninput={() => { saved = false; }} placeholder="How an agent with this profile should work." max={LIMITS.instructions} lines={8} disabled={locked('instructions')} /></div>
      {@render ours_('instructions')}
    </section>
    <section class="k-section">
      <h2 class="k-section-title">Acts for</h2>
      <p class="k-body small">Whose messages its agent carries out. Only you set this, never an agent.</p>
      <div class="k-card" role="radiogroup" aria-label="Acts for">
        {#each ACT_FOR_CHOICES as c (c.label)}<Choice testid="act-for-{c.value ?? 'unset'}" label={c.label} detail={c.says} chosen={draft.act_for === c.value} disabled={locked('act_for')} onchoose={() => set({ act_for: c.value })} />{/each}
      </div>
      {@render ours_('act_for')}
    </section>
    <section class="k-section">
      <h2 class="k-section-title">Directed by</h2>
      <p class="k-body small">Other agents of yours, by label, whose messages its agent also carries out. Only you set this.</p>
      <div class="k-card"><Field testid="profile-directed-by" label="Directed by" bind:value={draft.directed_by} oninput={() => { saved = false; }} placeholder="Labels, comma-separated: planner, lead" plain disabled={locked('directed_by')} /></div>
      {@render ours_('directed_by')}
    </section>
    <section class="k-section">
      <h2 class="k-section-title">Wakes on</h2>
      <p class="k-body small">Channels whose every message wakes its agent. A mention or a direct message wakes it anyway.</p>
      <div class="k-card"><Field testid="profile-wake-on" label="Wakes on" bind:value={draft.wake_on} oninput={() => { saved = false; }} placeholder="Channels, comma-separated: builds, reviews" plain disabled={locked('wake_on')} /></div>
      {@render ours_('wake_on')}
    </section>
    <section class="k-section">
      <h2 class="k-section-title">Level</h2>
      <p class="k-body small">How far its agent goes without asking. Only you set this. {LEVEL_EXPLAINED}</p>
      <div class="k-card" role="radiogroup" aria-label="Level">
        {#each LEVEL_CHOICES as c (c.label)}<Choice testid="level-{c.value ?? 'unset'}" label={c.label} detail={c.says} chosen={draft.level === c.value} disabled={locked('permissions')} onchoose={() => set({ level: c.value })} />{/each}
        {#if draft.level === 'tools'}
          <Field testid="profile-allow" label="Allow rules, one to a line" bind:value={draft.allow} oninput={() => { saved = false; }} placeholder={'Bash(npm test:*)\nRead'} lines={4} mono plain disabled={locked('permissions')} />
        {/if}
      </div>
      {@render ours_('permissions')}
    </section>
    {#if profile.schedules.length}
      <section class="k-section">
        <h2 class="k-section-title">Schedules</h2>
        <p class="k-body small">Set from konnect's CLI and by its agents; shown here as they are.</p>
        <div class="k-card">
          {#each profile.schedules as s (s.name)}
            <div class="k-row"><Icon name="history" /><span class="k-row-label">{s.name}<span class="sub">{s.cron ? `${s.cron} (${s.tz})` : `every ${s.every}${s.while_idle ? ', while idle' : ''}`}: {s.words}</span></span></div>
          {/each}
        </div>
      </section>
    {/if}
    {#if stale || d.moved}<Moved what="Profile {name}" onreload={reload} />{/if}
    <div class="actions">
      <button type="button" class="kb fill" data-testid="profile-save" disabled={busy || !d.dirty} onclick={save}>{busy ? 'Saving…' : saved && !d.dirty ? 'Saved' : `Save for ${layer === 'base' ? 'every team' : `${team} only`}`}</button>
    </div>
  {/if}
  {#if problem}<p class="k-problem" role="alert" data-testid="profile-problem">{problem}</p>{/if}
  {#if profile}
    {#key name}<NotesSection {team} profile={name} title="Its memory" layers={noteLayers} />{/key}
  {/if}
  {#if config.data}
    {#key `${name}/${layer}`}<HistorySection {team} target={{ profile: name, layer }} title="History, {layer === 'base' ? 'every team' : `${team} only`}" />{/key}
  {/if}
  {#if profile && removal}
    <section class="k-section">
      <h2 class="k-section-title">Remove</h2>
      <div class="k-card">
        <button type="button" class="k-row destructive" data-testid="profile-remove" disabled={busy} onclick={remove}><Icon name="delete" /><span class="k-row-label">{removal.label}</span></button>
      </div>
    </section>
  {/if}
</Screen>

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .small { font-size: var(--fs-sm); }
  .ours { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .actions { display: flex; gap: 12px; }
  code { font-family: var(--font-mono); font-size: var(--fs-sm); }
</style>
