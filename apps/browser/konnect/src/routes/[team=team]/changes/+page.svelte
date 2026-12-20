<!--
  Changes (docs/plans/konnect-control-board.md, step 3): the person's latest writes to their
  instructions, profiles and notes in this team, theirs and their agents', newest first. Narrowed in
  its address (changesHref) to one profile, one note or their own instructions, it lists that one's
  versions. Each row opens the version's page, which shows what it held and puts it back; a profile
  or a note that was removed is a row saying so, and comes back that way. The one history: a
  profile's, a note's and the instructions' pages each lead here with a row. Instructions never
  written have no version yet: that reads as nothing written, not as an error.
-->
<script lang="ts">
  import { page } from '$app/state';
  import { Icon } from '@konjir/browser-ui';
  import { CONFIG_REMOVED_KEPT_DAYS } from '@konjir/types';
  import { didOf, isUnwritten, saidOf, whatOf, whenOf } from '#lib/agent-config.ts';
  import { changesQuery, versionsQuery } from '#lib/queries.svelte.ts';
  import { changesTarget, noteHref, profileHref, teamHref, versionHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const of = $derived(changesTarget(page.url.searchParams));
  // One or the other is read, never both: the latest writes to all of it, or one thing's versions.
  const all = changesQuery(() => data.team, () => !of);
  const one = versionsQuery(() => data.team, () => of ?? { profile: '' }, () => !!of);
  const list = $derived(of ? one : all);
  // Instructions never written have no version, which konnect refuses rather than listing none: nothing written yet, and no error.
  const unwritten = $derived(!!of && isUnwritten(one.error));
  const title = $derived(of ? `Changes to ${whatOf(of)}` : 'Changes');
  const back = $derived(!of ? teamHref(data.team, 'profiles') : of.note ? noteHref(data.team, of.profile, of.note) : of.profile ? profileHref(data.team, of.profile) : teamHref(data.team, 'instructions'));
</script>

<svelte:head><title>{title} · {data.team} · konnect</title></svelte:head>

<Screen {back} {title} testid="changes">
  <p class="k-body">{of ? `Every write to ${whatOf(of)} in ${data.team} is kept as a version` : `Your latest writes in ${data.team}, and your agents'`}, newest first. Open one to see what it held, and to put it back: a profile or a note that was removed comes back that way, for {CONFIG_REMOVED_KEPT_DAYS} days.</p>
  {#if list.error && !unwritten}<p class="k-problem" role="alert">{saidOf(list.error)}</p>{/if}
  <div class="k-card">
    {#if list.isPending}<p class="k-hint">Reading…</p>{/if}
    {#if list.data?.length === 0 || unwritten}<p class="k-hint" data-testid="no-changes">Nothing written yet.</p>{/if}
    {#each list.data ?? [] as v (`${v.profile}/${v.note ?? ''}/${v.version}`)}
      <a class="k-row" class:removed={v.removed} href={versionHref(data.team, { profile: v.profile, note: v.note, version: v.version })}
        data-testid="change-{v.profile || 'own'}-{v.note ?? 'profile'}-{v.version}">
        <Icon name={v.note ? 'note' : v.profile ? 'profiles' : 'instructions'} />
        <span class="k-row-label">{v.written_by} {didOf(v)} {whatOf(v)}<span class="sub">Version {v.version}{v.by_agent ? ', by an agent of yours' : ''} · {whenOf(v.written_at)}</span></span>
        <span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
    {/each}
  </div>
</Screen>

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
</style>
