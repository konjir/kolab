<script lang="ts">
  import { wordDiff } from '#lib/util.ts';

  /** Words removed and added between two texts. */
  let { before, after }: { before: string; after: string } = $props();
</script>

{#each wordDiff(before, after) as p, i (i)}{#if p.kind === 'same'}<span>{p.text}</span>{:else if p.kind === 'del'}<del>{p.text}</del>{:else}<ins>{p.text}</ins>{/if}{/each}
