<!--
  Plain words with their references drawn inline as chips (ItemRef): a person's message, which
  konnect shows as written, but for what it points at, and for an address written out in it
  (urls.ts), which is a link, opened in a new tab.
-->
<script lang="ts">
  import { itemsContext } from './context.svelte.ts';
  import ItemRef from './ItemRef.svelte';
  import { urlsIn } from './urls.ts';

  interface Props { text: string }
  let { text }: Props = $props();
  const items = itemsContext();
  const pieces = $derived(items.references.inline(text));
</script>

{#each pieces as p, i (i)}{#if typeof p === 'string'}{#each urlsIn(p) as u, j (j)}{#if typeof u === 'string'}{u}{:else}<a href={u.href} target="_blank" rel="noopener noreferrer">{u.href}</a>{/if}{/each}{:else}<ItemRef ref={p} />{/if}{/each}

<style>
  a { color: var(--accent); text-decoration: underline; }
</style>
