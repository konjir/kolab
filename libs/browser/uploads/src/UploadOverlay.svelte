<!-- An image a reference points at, in the lightbox, once it is read: what an image's chip or card opens. -->
<script lang="ts">
  import type { Item } from '@konjir/browser-items';
  import Lightbox from './Lightbox.svelte';
  import { uploadsQuery } from './queries.svelte.ts';

  interface Props { item: Item; close: () => void }
  let { item, close }: Props = $props();
  const q = uploadsQuery(() => [item.id]);
  const u = $derived(q.data?.find((x) => x.id === item.id && !x.deleted));
  let at = $state<number | null>(0);
  $effect(() => { if (at === null || (q.isSuccess && !u)) close(); });
</script>

{#if u && at !== null}<Lightbox uploads={[u]} bind:at />{/if}
