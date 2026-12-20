<!--
  An upload's own page, `/<team>/uploads/<id>/<name>` (docs/plans/konnect-uploads.md, "The app"):
  the address its message's link has, so the link opens anywhere. It shows the file, or offers it
  to download, with who sent it and where. Its title is the file's name as the upload has it, not
  as the address does: a link ends in a short ASCII form of it.
-->
<script lang="ts">
  import { page } from '$app/state';
  import { UploadView, uploadsQuery } from '@konjir/browser-uploads';
  import { teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const id = $derived(page.params.id!.toUpperCase());
  const q = uploadsQuery(() => [id]);
  const name = $derived(q.data?.find((u) => u.id === id)?.file_name ?? 'File');
</script>

<svelte:head><title>{name} · {data.team} · konnect</title></svelte:head>

<Screen back={teamHome(data.team)} bare testid="upload-page">
  {#snippet heading()}<h1 class="k-bar-title">{name}</h1>{/snippet}
  <div class="body">
    {#key id}<UploadView {id} />{/key}
  </div>
</Screen>

<style>
  .body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
</style>
