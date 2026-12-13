<script lang="ts">
  import { app } from '#lib/app.svelte.ts';
  import { parseKj, routeOf } from '#lib/util.ts';

  /** An address in the page: a chip that opens it, in place if it is another kolab's. */
  let { address }: { address: string } = $props();
  const a = $derived(parseKj(address));
</script>

{#if a}<button type="button" class="chip" onclick={() => app.go(routeOf(a, app.me?.kolab ?? ''))}>{address}</button>{:else}<code>{address}</code>{/if}
