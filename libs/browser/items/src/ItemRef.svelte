<!--
  One reference in a message, read live for the reader (konjir_read_items, batched with the rest of
  the page's and cached by link): a chip inside a sentence, or, with `card`, its kind's card on a
  line of its own (a chip where the kind has none). A channel's is drawn from the team's channels,
  with nothing to read. One the reader can't open is a locked chip and one deleted says so; one
  that isn't anything of the team's (`unknown`), or can't be read, stays as the message wrote it
  (`fallback`, else its text).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import type { Item } from '@konjir/items';
  import { READ_STALE_MS, itemKeys, itemsContext } from './context.svelte.ts';
  import ItemChip from './ItemChip.svelte';
  import type { Ref } from './references.ts';

  interface Props { ref: Ref; card?: boolean; fallback?: Snippet }
  let { ref, card = false, fallback }: Props = $props();
  const items = itemsContext();
  const channel = $derived(ref.kind === 'channel');
  const q = createQuery(() => ({
    queryKey: itemKeys.read(items.team, ref.link),
    queryFn: () => items.load(ref.link),
    staleTime: READ_STALE_MS,
    enabled: ref.kind !== 'channel',
  }));
  const read = $derived(q.data);
  const view = $derived(items.view(ref.kind));
  const channelItem = $derived<Item>({ kind: 'channel', id: ref.id, title: ref.id, href: '', ref: `#${ref.id}`, where: null, by: null, at: '', glyph: 'channel' });
</script>

{#if channel}<ItemChip {ref} item={channelItem} status="ok" />{:else if read?.state === 'ok'}{#if card && view?.card}{@const Card = view.card}<Card item={read.item} {ref} />{:else}<ItemChip {ref} item={read.item} status="ok" block={card} />{/if}{:else if read?.state === 'forbidden' || read?.state === 'gone'}<ItemChip {ref} status={read.state} block={card} />{:else if read?.state === 'unknown' || (q.isError && !read)}{#if fallback}{@render fallback()}{:else}{ref.raw}{/if}{:else}<ItemChip {ref} status="reading" block={card} />{/if}
