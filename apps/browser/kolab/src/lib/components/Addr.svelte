<script lang="ts">
  import { app } from '#lib/app.svelte.ts';
  import { parseKj, routeOf } from '#lib/util.ts';

  /**
   * An address, a link to what it names: the node's page at that version, on that element, read in
   * place if it is another kolab's. Text that isn't a whole `kj:` address shows as it is.
   */
  let { text }: { text: string } = $props();
  const a = $derived(text.startsWith('kj:') ? parseKj(text) : undefined);
</script>

{#if a}<a class="addr" href={app.href(routeOf(a, app.me?.kolab ?? ''))}>{text}</a>{:else}<span class="addr">{text}</span>{/if}
