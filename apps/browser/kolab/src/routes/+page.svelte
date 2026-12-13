<script lang="ts">
  import { konnectHere } from '@konjir/kolab-client';

  const konnect = konnectHere();
</script>

<svelte:head><title>Kolab</title></svelte:head>
<h1>Access</h1>
{#if konnect}<p><a href="{konnect}/hub/c/channel/general?message=m42" data-testid="to-konnect-message">Open #general in konnect, at a message</a></p>{/if}
