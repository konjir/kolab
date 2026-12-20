<!--
  The Library (docs/plans/konnect-references.md, "Library"; it was Artifacts): what the team has
  made and sent, newest first, in two tabs, Artifacts (@konjir/browser-artifacts' ArtifactList,
  narrowed by kind and by who made them) and Files (@konjir/browser-uploads' UploadList, the files
  sent, narrowed by type and by who sent them), both searched by the words in their titles. Every
  one the person can see, from Home; or, with `?in=` (`#channel`, a member), one conversation's,
  from its header. The tab is in the address (`?tab=files`), so Back and a link keep it. New
  artifact in the bar makes one: in the conversation shown, or, for the team's, in the channel or
  direct message the person picks; posted, it opens.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { ArtifactList, NewArtifactButton, PublishDialog, artifactsHost, type Destination, type Draft } from '@konjir/browser-artifacts';
  import { UploadList } from '@konjir/browser-uploads';
  import { channelsQuery, meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { displayName, isGone } from '#lib/names.ts';
  import NavTabs from '#lib/NavTabs.svelte';
  import { conversationHref, teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const host = artifactsHost();
  const where = $derived(page.url.searchParams.get('in') ?? undefined);
  const back = $derived(where ? (where.startsWith('#') ? conversationHref(data.team, 'channel', where.slice(1)) : conversationHref(data.team, 'dm', where)) : teamHome(data.team));

  const me = meQuery(() => data.team);
  const channels = channelsQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const memberList = $derived(members.data?.members);
  const whereLabel = $derived(where && !where.startsWith('#') ? displayName(where, memberList) : where);
  const title = $derived(where ? `Library of ${whereLabel}` : 'Library');
  const destinations = $derived<Destination[]>([
    ...(channels.data?.channels ?? []).map((c) => ({ to: `#${c.channel}`, label: `#${c.channel}` })),
    ...(memberList ?? []).filter((m) => m.actor !== me.data?.actor && !isGone(m.actor))
      .map((m) => ({ to: m.actor, label: displayName(m.actor, memberList) })),
  ]);
  let draft = $state<Draft>();

  type Tab = 'artifacts' | 'files';
  const TABS = [{ id: 'artifacts', title: 'Artifacts' }, { id: 'files', title: 'Files' }] as const;
  const tab = $derived<Tab>(page.url.searchParams.get('tab') === 'files' ? 'files' : 'artifacts');
  function choose(t: Tab) {
    const q = new URLSearchParams(page.url.search);
    if (t === 'files') q.set('tab', 'files');
    else q.delete('tab');
    const s = q.toString();
    void goto(`${page.url.pathname}${s ? `?${s}` : ''}`, { replace: true, reset: false });
  }
  let query = $state('');
  // Files are searched by the server: once the typing pauses.
  let asked = $state('');
  $effect(() => { const q = query.trim(); const t = setTimeout(() => { asked = q; }, q ? 200 : 0); return () => clearTimeout(t); });
</script>

<svelte:head><title>{title} · {data.team} · konnect</title></svelte:head>

<Screen {back} {title} testid="artifacts">
  {#snippet bar()}<NewArtifactButton words onclick={() => { draft = {}; }} />{/snippet}
  <div class="library" data-testid="library">
    <NavTabs id="library" label="Library" tabs={TABS} selected={tab} onselect={choose} />
    <input class="k-input" type="search" bind:value={query} placeholder={tab === 'files' ? 'Search files by name' : 'Search artifacts by title'}
      aria-label={tab === 'files' ? 'Search files by name' : 'Search artifacts by title'} autocomplete="off" spellcheck="false" data-testid="library-search" />
    <div role="tabpanel" id="library-{tab}-panel" aria-labelledby="library-{tab}-tab">
      {#key `${tab} ${where}`}
        {#if tab === 'files'}<UploadList in={where} query={asked} />{:else}<ArtifactList in={where} {query} />{/if}
      {/key}
    </div>
  </div>
</Screen>
<PublishDialog {draft} to={where} toLabel={whereLabel} {destinations}
  onClose={() => { draft = undefined; }} onPosted={(a) => host.go(host.openHref(a.id))} />

<style>
  .library { display: flex; flex-direction: column; gap: 12px; }
</style>
