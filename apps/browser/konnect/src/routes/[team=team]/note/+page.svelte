<!--
  A note's page: its editor (NoteEditor), made afresh for each, so going through history from one
  note straight to another carries nothing across. `?profile=` names whose memory it is in, none the
  person's own; `?fresh=1` is one being written for the first time, the same note once it is saved.
-->
<script lang="ts">
  import { page } from '$app/state';
  import NoteEditor from '#lib/config/NoteEditor.svelte';

  let { data } = $props();
  const name = $derived(page.url.searchParams.get('name') ?? '');
  const profile = $derived(page.url.searchParams.get('profile') ?? '');
  const fresh = $derived(page.url.searchParams.get('fresh') === '1');
</script>

{#key `${data.team}/${profile}/${name}`}<NoteEditor team={data.team} {profile} {name} {fresh} />{/key}
