<!--
  The composer's `#` picker (docs/plans/konnect-references.md, "In the composer"): things in the
  team whose titles have `query`, under a heading for each kind (Channels, Artifacts, Files, each up
  to `limit`), those of the conversation written in (`to`) first, then the newest. Nothing typed
  yet: the channels, then this conversation's newest, then the team's. Each row is an ItemOption
  (which the app's finder draws too): the item's glyph or an image's thumbnail, its title, and
  `Document · #general · bo · 3d`; one from a direct conversation other than this one says who can
  open it ("Only you and @bo can open this"), since its title goes into this message whoever reads it.

  The composer keeps the focus in its field and moves `active` with the arrow keys; `options` is
  the rows in order, for it to take the active one. Searching waits for the typing to pause; until
  the results for what is typed now are in, the last ones stay, and `fresh` is false: a key that
  takes a row should wait, rather than take one for an older query.

  When what is typed is a channel's name that no channel has, and the host makes channels, the last
  row is Create #name (createRow): picked, the composer makes the channel, then puts `#name` in.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { createQuery, keepPreviousData } from '@tanstack/svelte-query';
  import type { Item } from '@konjir/items';
  import { itemKeys, itemsContext } from './context.svelte.ts';
  import Glyph from './Glyph.svelte';
  import ItemOption from './ItemOption.svelte';
  import { NEW_CHANNEL_NAME, createRow } from './composer.ts';

  interface Props {
    query: string;
    /** The conversation written in, as sending names it (`#general`, or a member). */
    to?: string;
    active?: number;
    options?: Item[];
    /** Whether `options` are the results for `query` as it is now. */
    fresh?: boolean;
    onpick: (item: Item) => void;
    limit?: number;
    /** Its id, for the field's aria-controls and aria-activedescendant. */
    id?: string;
  }
  let { query, to, active = $bindable(0), options = $bindable([]), fresh = $bindable(false), onpick, limit = 4, id = 'ki-picker' }: Props = $props();
  const items = itemsContext();

  let asked = $state(untrack(() => query));
  $effect(() => {
    const q = query;
    const t = setTimeout(() => { asked = q; }, q ? 150 : 0);
    return () => clearTimeout(t);
  });
  const found = createQuery(() => ({
    queryKey: [...itemKeys.find(items.team, asked, to), limit],
    queryFn: () => items.host.find({ query: asked, ...(to ? { in: to } : {}), limit }),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  }));
  const list = $derived(found.data?.items ?? []);
  const groups = $derived.by(() => {
    const out: { kind: string; heading: string; rows: { item: Item; i: number }[] }[] = [];
    list.forEach((item, i) => {
      const last = out.at(-1);
      if (last?.kind === item.kind) last.rows.push({ item, i });
      else out.push({ kind: item.kind, heading: items.heading(item.kind), rows: [{ item, i }] });
    });
    return out;
  });
  // Create #name, last, once the results for it are in and none of them, nor any channel the team has, is it.
  const creating = $derived(items.host.makeChannel && NEW_CHANNEL_NAME.test(asked) && asked === query && found.isSuccess && !found.isPlaceholderData
    && !list.some((i) => i.kind === 'channel' && i.id === asked) && !items.host.channels.includes(asked) ? createRow(asked) : undefined);
  const rows = $derived(creating ? [...list, creating] : list);
  $effect(() => { options = rows; });
  $effect(() => { fresh = found.isSuccess && !found.isPlaceholderData && asked === query; });
  $effect(() => { if (active >= rows.length) active = Math.max(0, rows.length - 1); });

  let root = $state<HTMLElement>();
  $effect(() => {
    void active;
    root?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });
  const rowId = (i: number) => `${id}-${i}`;
</script>

<div class="ki-picker" {id} bind:this={root} role="listbox" aria-label="Link to a channel, an artifact or a file" data-testid="item-picker" data-fresh={fresh} aria-busy={found.isFetching}>
  {#if found.isPending}
    <p class="ki-empty">Searching…</p>
  {:else if found.isError && !list.length}
    <p class="ki-empty" role="alert">Couldn't search: {found.error?.message}</p>
  {:else if !list.length && !creating}
    <p class="ki-empty" data-testid="item-picker-empty">{asked ? `Nothing called “${asked}”.` : 'Nothing to link to yet.'}</p>
  {/if}
  {#each groups as g (g.kind)}
    <div role="group" aria-labelledby="{id}-{g.kind}">
      <p class="ki-heading" id="{id}-{g.kind}">{g.heading}</p>
      {#each g.rows as { item, i } (`${item.kind}:${item.id}`)}
        <ItemOption {item} id={rowId(i)} selected={i === active} {to} onhover={() => { active = i; }} onpick={() => onpick(item)} />
      {/each}
    </div>
  {/each}
  {#if creating}
    {@const i = list.length}
    <ItemOption item={creating} id={rowId(i)} selected={i === active} class="create" testid="item-create-channel" onhover={() => { active = i; }} onpick={() => onpick(creating)}>
      <span class="mark"><Glyph name="channel" size={18} /></span>
      <span class="text"><span class="title">Create #{creating.id}</span><span class="meta">A new channel, followed by you</span></span>
    </ItemOption>
  {/if}
</div>

<style>
  .ki-picker { display: flex; flex-direction: column; gap: 2px; max-height: min(360px, 50vh); overflow-y: auto; padding: 4px; }
  .ki-heading { margin: 6px 8px 2px; font-size: var(--fs-xs); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
  .ki-empty { margin: 0; padding: 10px; font-size: var(--fs-sm); color: var(--ink-muted); }
  .ki-picker :global(.ki-option.create) { margin-top: 2px; border-top: 1px solid var(--line); border-radius: 0 0 var(--r-sm) var(--r-sm); }
  .ki-picker :global(.create .mark) { background: var(--accent-soft); }
  .ki-picker :global(.create .title) { color: var(--accent); }
</style>
