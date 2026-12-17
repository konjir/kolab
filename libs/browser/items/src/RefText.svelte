<!--
  Plain words with their references drawn inline as chips (ItemRef): a person's message, which
  konnect shows as written, but for what it points at.
-->
<script lang="ts">
  import { itemsContext } from './context.svelte.ts';
  import ItemRef from './ItemRef.svelte';

  interface Props { text: string }
  let { text }: Props = $props();
  const items = itemsContext();
  const pieces = $derived(items.references.inline(text));
</script>

{#each pieces as p, i (i)}{#if typeof p === 'string'}{p}{:else}<ItemRef ref={p} />{/if}{/each}
