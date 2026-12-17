<!--
  A team's artifacts (docs/plans/konnect-artifacts.md, "Finding one"), newest first: every one the
  person can see, from Home and Browse; or, with `?in=` (`#channel`, a member), one conversation's,
  from its header. Narrowed by kind and by who made them (@konjir/browser-artifacts' ArtifactList).
-->
<script lang="ts">
  import { page } from '$app/state';
  import { ArtifactList } from '@konjir/browser-artifacts';
  import { conversationHref, teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const where = $derived(page.url.searchParams.get('in') ?? undefined);
  const back = $derived(where ? (where.startsWith('#') ? conversationHref(data.team, 'channel', where.slice(1)) : conversationHref(data.team, 'dm', where)) : teamHome(data.team));
  const title = $derived(where ? `Artifacts in ${where}` : 'Artifacts');
</script>

<svelte:head><title>{title} · {data.team} · konnect</title></svelte:head>

<Screen {back} {title} testid="artifacts">
  {#key where}<ArtifactList in={where} />{/key}
</Screen>
