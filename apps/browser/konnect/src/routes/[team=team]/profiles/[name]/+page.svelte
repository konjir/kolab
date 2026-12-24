<!-- A profile's page: its editor (ProfileEditor), made afresh for each, so going from one profile straight to another, as the finder does, carries nothing across. -->
<script lang="ts">
  import { page } from '$app/state';
  import ProfileEditor from '#lib/config/ProfileEditor.svelte';

  let { data } = $props();
  const name = $derived(page.params.name!);
</script>

{#key `${data.team}/${name}`}<ProfileEditor team={data.team} {name} />{/key}
