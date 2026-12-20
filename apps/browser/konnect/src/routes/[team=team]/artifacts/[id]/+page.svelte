<!--
  An artifact's own page, `/<team>/artifacts/<id>[?v=<n>]` (docs/plans/konnect-artifacts.md,
  "Phone"): the address its link has, so a link opens anywhere. A phone opens one here, full
  screen with the usual back bar; a desk here from Open in new tab, or a link followed. Back
  returns to the message it was opened from, else to its conversation.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { ArtifactView, artifactHref, versionOf } from '@konjir/browser-artifacts';
  import { goBack } from '#lib/back.ts';
  import { teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const id = $derived(page.params.id!);
  const version = $derived(versionOf(page.url.searchParams.get('v')));
  let title = $state<string>();
</script>

<svelte:head><title>{title ?? 'Artifact'} · {data.team} · konnect</title></svelte:head>

<Screen back={teamHome(data.team)} bare testid="artifact-page">
  {#snippet heading()}<h1 class="k-bar-title" data-testid="artifact-page-title">{title ?? 'Artifact'}</h1>{/snippet}
  <div class="body">
    <ArtifactView {id} {version} layout="screen" bind:title
      onVersion={(v) => void goto(artifactHref(data.team, id, v), { replace: true, reset: false })}
      onDeleted={() => goBack(teamHome(data.team))} />
  </div>
</Screen>

<style>
  .body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
</style>
