<!--
  A team's artifacts (docs/plans/konnect-artifacts.md, "Finding one"), newest first: every one the
  person can see, from Home and Browse; or, with `?in=` (`#channel`, a member), one conversation's,
  from its header. Narrowed by kind and by who made them (@konjir/browser-artifacts' ArtifactList).
  New artifact in the bar makes one: in the conversation shown, or, for the team's, in the channel
  or direct message the person picks; posted, it opens.
-->
<script lang="ts">
  import { page } from '$app/state';
  import { ArtifactList, NewArtifactButton, PublishDialog, artifactsHost, type Destination, type Draft } from '@konjir/browser-artifacts';
  import { channelsQuery, meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { displayName, isGone } from '#lib/names.ts';
  import { conversationHref, teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const host = artifactsHost();
  const where = $derived(page.url.searchParams.get('in') ?? undefined);
  const back = $derived(where ? (where.startsWith('#') ? conversationHref(data.team, 'channel', where.slice(1)) : conversationHref(data.team, 'dm', where)) : teamHome(data.team));
  const title = $derived(where ? `Artifacts in ${where}` : 'Artifacts');

  const me = meQuery(() => data.team);
  const channels = channelsQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const memberList = $derived(members.data?.members);
  const destinations = $derived<Destination[]>([
    ...(channels.data?.channels ?? []).map((c) => ({ to: `#${c.channel}`, label: `#${c.channel}` })),
    ...(memberList ?? []).filter((m) => m.actor !== me.data?.actor && !isGone(m.actor))
      .map((m) => ({ to: m.actor, label: displayName(m.actor, memberList) })),
  ]);
  let draft = $state<Draft>();
</script>

<svelte:head><title>{title} · {data.team} · konnect</title></svelte:head>

<Screen {back} {title} testid="artifacts">
  {#snippet bar()}<NewArtifactButton words onclick={() => { draft = {}; }} />{/snippet}
  {#key where}<ArtifactList in={where} />{/key}
</Screen>
<PublishDialog {draft} to={where} toLabel={where && !where.startsWith('#') ? displayName(where, memberList) : where} {destinations}
  onClose={() => { draft = undefined; }} onPosted={(a) => host.go(host.openHref(a.id))} />
