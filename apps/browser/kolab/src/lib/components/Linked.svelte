<script lang="ts" module>
  /** A `kj:` address as prose writes it: up to a space or the punctuation around it, without a closing full stop. */
  const ADDRESS = /(kj:[^\s·:,;()"“”'’]*[^\s·:,;()"“”'’.?!])/;
  /** Prose split into words and the addresses between them, each address at an odd index. */
  export const splitAddresses = (text: string) => text.split(ADDRESS);
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import Addr from './Addr.svelte';

  /**
   * Prose with each address it mentions made a link to what it names (apps/web's withAddrLinks).
   * `rest` renders the words between, as for the rulings they cite.
   */
  let { text, rest }: { text: string; rest?: Snippet<[string]> } = $props();
</script>

{#each splitAddresses(text) as p, i (i)}{#if i % 2}<Addr text={p} />{:else if rest}{@render rest(p)}{:else}{p}{/if}{/each}
