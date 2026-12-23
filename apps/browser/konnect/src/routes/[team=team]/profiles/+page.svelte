<!--
  Profiles: the person's profiles in this team, each saying how an agent that runs with it behaves
  (konnect agent run --profile <name>); a name to make a new one, or to copy one from another team
  of theirs; and one row to Changes, where every write is kept and a removed profile is put back
  (docs/plans/konnect-control-board.md, step 3).
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { MAX_PROFILES } from '@konjir/types';
  import { asName, profileNameProblem, saidOf } from '#lib/agent-config.ts';
  import CopyFrom from '#lib/config/CopyFrom.svelte';
  import Field from '#lib/config/Field.svelte';
  import { profilesQuery } from '#lib/queries.svelte.ts';
  import { changesHref, profileHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const qc = useQueryClient();
  const profiles = profilesQuery(() => data.team);
  let name = $state('');
  let busy = $state(false);
  let problem = $state<string>();

  async function create(e: SubmitEvent) {
    e.preventDefault();
    problem = profileNameProblem(name, (profiles.data ?? []).map((x) => x.name));
    if (problem) return;
    busy = true;
    try {
      await (await session.api(data.team)).setProfile(name, {});
      void qc.invalidateQueries({ queryKey: keys.config(data.team) });
      const href = profileHref(data.team, name);
      name = '';
      await goto(href);
    } catch (err) { problem = saidOf(err); } finally { busy = false; }
  }
</script>

<svelte:head><title>Profiles · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'agents')} title="Profiles" testid="profiles">
  <p class="k-body">A profile says how an agent that runs with it behaves: what it is told, whose messages it carries out, which channels wake it. Your profiles here are kept in {data.team}. Get start command, on a profile's page, gives you the command that starts an agent with it.</p>
  {#if profiles.error}<p class="k-problem" role="alert">{saidOf(profiles.error)}</p>{/if}
  <section class="k-section">
    <h2 class="k-section-title">Your profiles</h2>
    <div class="k-card">
      {#if profiles.isPending}<p class="k-hint">Reading…</p>{/if}
      {#if profiles.data?.length === 0}<p class="k-hint">No profiles yet.</p>{/if}
      {#each profiles.data ?? [] as p (p.name)}
        <a class="k-row" href={profileHref(data.team, p.name)} data-testid="profile-{p.name}">
          <Icon name="profiles" /><span class="k-row-label">{p.name}{#if p.purpose}<span class="sub">{p.purpose}</span>{/if}</span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
      {/each}
    </div>
  </section>

  <section class="k-section">
    <h2 class="k-section-title">New profile</h2>
    <p class="k-body">Its name is how an agent is started with it: lowercase letters, digits and -. You keep at most {MAX_PROFILES} in {data.team}.</p>
    <form class="k-card" onsubmit={create}>
      <Field testid="new-profile" label="A new profile's name" bind:value={name} oninput={(v) => { name = asName(v); }} placeholder="reviewer" plain disabled={busy} />
      <button type="submit" class="k-row" data-testid="new-profile-create" disabled={busy}><Icon name="add" /><span class="k-row-label">{busy ? 'Making it…' : `Make the profile in ${data.team}`}</span></button>
    </form>
    {#if problem}<p class="k-problem" role="alert" data-testid="new-profile-problem">{problem}</p>{/if}
    <CopyFrom team={data.team} what="profile" have={(profiles.data ?? []).map((x) => x.name)} />
  </section>

  <div class="k-card">
    <a class="k-row" href={changesHref(data.team)} data-testid="changes-all"><Icon name="history" /><span class="k-row-label">Changes</span><span class="k-row-detail">every write</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
  </div>
</Screen>

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
</style>
