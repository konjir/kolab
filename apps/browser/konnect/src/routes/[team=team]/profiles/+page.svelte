<!--
  Profiles, from You (the Expo app's agent-profiles.tsx): the person's profiles, each saying how an
  agent that runs with it behaves (konnect agent run --profile <name>), and a name to make a new one,
  for every team or for this team only. Under them, the profiles removed among the latest changes,
  each opening its screen, whose history puts it back; and the latest changes to any of it, the
  person's and their agents', each opening the version it wrote.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { CONFIG_REMOVED_KEPT_DAYS, MAX_PROFILES, type AgentProfileLine, type ConfigLayer } from '@konjir/types';
  import { asName, didOf, isTeamOnly, layerOf, profileNameProblem, removedProfiles, saidOf, teamFields, whatOf, whenOf } from '#lib/agent-config.ts';
  import Field from '#lib/config/Field.svelte';
  import LayerSwitch from '#lib/config/LayerSwitch.svelte';
  import { changesQuery, profilesQuery } from '#lib/queries.svelte.ts';
  import { profileHref, teamHref, versionHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  /** How many of the latest changes the list shows: each profile's and note's own history has the rest. */
  const RECENT = 10;

  let { data } = $props();
  const qc = useQueryClient();
  const profiles = profilesQuery(() => data.team);
  const changes = changesQuery(() => data.team);
  const removed = $derived(profiles.data ? removedProfiles(changes.data, profiles.data.map((x) => x.name)) : []);
  let name = $state('');
  let layer = $state<ConfigLayer>('base');
  let busy = $state(false);
  let problem = $state<string>();

  async function create(e: SubmitEvent) {
    e.preventDefault();
    problem = profileNameProblem(name, (profiles.data ?? []).map((x) => x.name));
    if (problem) return;
    busy = true;
    try {
      // The layer named either way: one that names none never makes a profile in every team beside one this team alone has.
      await (await session.api(data.team)).setProfile(name, {}, undefined, layer);
      void qc.invalidateQueries({ queryKey: keys.config(data.team) });
      const href = profileHref(data.team, name, layer === 'team' ? 'team' : undefined);
      name = '';
      await goto(href);
    } catch (err) { problem = saidOf(err); } finally { busy = false; }
  }
  /** What a profile's row says of its layers: one only this team has, or one whose fields this team sets some of. */
  const layersOf = (p: AgentProfileLine) => (isTeamOnly(p) ? `${data.team} only` : teamFields(p).length ? `${data.team} sets some` : undefined);
</script>

<svelte:head><title>Profiles · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'agents')} title="Profiles" testid="profiles">
  <p class="k-body">A profile says how an agent that runs with it behaves: what it is told, whose messages it carries out, which channels wake it. Start an agent with one from its machine: <code>konnect agent run --profile</code>, then its name.</p>
  {#if profiles.error}<p class="k-problem" role="alert">{saidOf(profiles.error)}</p>{/if}
  <section class="k-section">
    <h2 class="k-section-title">Your profiles</h2>
    <div class="k-card">
      {#if profiles.isPending}<p class="k-hint">Reading…</p>{/if}
      {#if profiles.data?.length === 0}<p class="k-hint">No profiles yet.</p>{/if}
      {#each profiles.data ?? [] as p (p.name)}
        {@const said = [layersOf(p), p.purpose].filter(Boolean).join(': ')}
        <a class="k-row" href={profileHref(data.team, p.name)} data-testid="profile-{p.name}">
          <Icon name="profiles" /><span class="k-row-label">{p.name}{#if said}<span class="sub">{said}</span>{/if}</span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
      {/each}
    </div>
  </section>

  <section class="k-section">
    <h2 class="k-section-title">New profile</h2>
    <p class="k-body">Its name is how an agent is started with it: lowercase letters, digits and -. You keep at most {MAX_PROFILES} in each layer.</p>
    <form class="k-card" onsubmit={create}>
      <Field testid="new-profile" label="A new profile's name" bind:value={name} oninput={(v) => { name = asName(v); }} placeholder="reviewer" plain disabled={busy} />
      <LayerSwitch team={data.team} testid="new-profile-layer" value={layer} onchange={(l) => { layer = l; }} label="Where the new profile is kept" />
      <p class="k-hint">{layer === 'base' ? 'In every team you are in.' : `In ${data.team} alone: your other teams don't have it.`}</p>
      <button type="submit" class="k-row" data-testid="new-profile-create" disabled={busy}><Icon name="add" /><span class="k-row-label">{busy ? 'Making it…' : `Make the profile for ${layer === 'base' ? 'every team' : `${data.team} only`}`}</span></button>
    </form>
    {#if problem}<p class="k-problem" role="alert" data-testid="new-profile-problem">{problem}</p>{/if}
  </section>

  {#if removed.length}
    <section class="k-section">
      <h2 class="k-section-title">Removed</h2>
      <p class="k-body">Removed among your latest changes, and kept {CONFIG_REMOVED_KEPT_DAYS} days from then. Open one: its history puts it back, with its notes.</p>
      <div class="k-card">
        {#each removed as v (v.profile)}
          <a class="k-row" href={profileHref(data.team, v.profile, layerOf(v.from) === 'team' ? 'team' : undefined)} data-testid="removed-{v.profile}">
            <Icon name="profiles" /><span class="k-row-label">{v.profile}<span class="sub">removed {whenOf(v.written_at)}{layerOf(v.from) === 'team' ? ` from ${data.team}` : ''}</span></span><span class="chev"><Icon name="chevron" size={16} /></span>
          </a>
        {/each}
      </div>
    </section>
  {/if}

  {#if changes.data?.length}
    <section class="k-section">
      <h2 class="k-section-title">Latest changes</h2>
      <p class="k-body">Yours and your agents', newest first. Open one to see what it wrote, and to put a version back: a profile or a note that was removed comes back that way, for {CONFIG_REMOVED_KEPT_DAYS} days.</p>
      <div class="k-card">
        {#each changes.data.slice(0, RECENT) as v (`${v.from ?? ''}/${v.profile}/${v.note ?? ''}/${v.version}`)}
          <a class="k-row" href={versionHref(data.team, { profile: v.profile, note: v.note, version: v.version, layer: layerOf(v.from) })}
            data-testid="change-{v.profile || 'own'}-{v.note ?? 'profile'}-{v.version}{layerOf(v.from) === 'team' ? '-team' : ''}">
            <Icon name={v.note ? 'note' : v.profile ? 'profiles' : 'instructions'} />
            <span class="k-row-label">{v.written_by} {didOf(v)} {whatOf(v)}<span class="sub">Version {v.version}{v.by_agent ? ', by an agent of yours' : ''} · {whenOf(v.written_at)}</span></span>
            <span class="chev"><Icon name="chevron" size={16} /></span>
          </a>
        {/each}
      </div>
    </section>
  {/if}
</Screen>

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  code { font-family: var(--font-mono); font-size: var(--fs-sm); }
</style>
