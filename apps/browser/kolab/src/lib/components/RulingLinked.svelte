<script lang="ts">
  import { app } from '#lib/app.svelte.ts';
  import Linked from './Linked.svelte';

  /**
   * Element text with each ruling it cites ("Source: D12, D47") made a link to that ruling, and each
   * address it mentions a link to what it names (apps/web's withRulingLinks). Addresses first: an
   * element's name in one, as kj:kolab#D12, is no ruling.
   */
  let { text }: { text: string } = $props();
  const RULING_REF = /\b(D\d{1,4})\b/;
</script>

<Linked {text}>
  {#snippet rest(words: string)}{#each words.split(RULING_REF) as p, i (i)}{#if i % 2}<a class="ref" href={app.href(`rulings/${p}`)}>{p}</a>{:else}{p}{/if}{/each}{/snippet}
</Linked>
