<!--
  The composer's `#` picker (docs/plans/konnect-references.md, "In the composer"): things in the
  team whose titles have `query`, under a heading for each kind (Channels, Artifacts, Files, each up
  to `limit`), those of the conversation written in (`to`) first, then the newest. Nothing typed
  yet: the channels, then this conversation's newest, then the team's. Each row has the item's
  glyph or an image's thumbnail, its title, and `Document · #general · bo · 3d`; one from a direct
  conversation other than this one says who can open it ("Only you and @bo can open this"), since
  its title goes into this message whoever reads it.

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
  import { hintOf, metaOf } from './format.ts';
  import Glyph from './Glyph.svelte';
  import { glyphOf } from './glyphs.ts';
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
        {@const hint = hintOf(item, to)}
        <button type="button" role="option" id={rowId(i)} class="ki-option" aria-selected={i === active} data-testid="item-option" data-kind={item.kind} data-item={item.id}
          onpointerdown={(e) => e.preventDefault()} onpointermove={() => { active = i; }} onclick={() => onpick(item)}>
          <span class="mark" class:thumb={!!item.thumb}>
            {#if item.thumb}<img src={item.thumb} alt="" loading="lazy" />{:else}<Glyph name={glyphOf(item.glyph)} size={18} />{/if}
          </span>
          <span class="text">
            <span class="title">{item.kind === 'channel' ? `#${item.title}` : item.title}</span>
            {#if item.kind !== 'channel'}<span class="meta">{metaOf(item, items.host.nameOf)}</span>{/if}
            {#if hint}<span class="hint" data-testid="item-hint">{hint}</span>{/if}
          </span>
        </button>
      {/each}
    </div>
  {/each}
  {#if creating}
    {@const i = list.length}
    <button type="button" role="option" id={rowId(i)} class="ki-option create" aria-selected={i === active} data-testid="item-create-channel" data-item={creating.id}
      onpointerdown={(e) => e.preventDefault()} onpointermove={() => { active = i; }} onclick={() => onpick(creating)}>
      <span class="mark"><Glyph name="channel" size={18} /></span>
      <span class="text"><span class="title">Create #{creating.id}</span><span class="meta">A new channel, followed by you</span></span>
    </button>
  {/if}
</div>

<style>
  .ki-picker { display: flex; flex-direction: column; gap: 2px; max-height: min(360px, 50vh); overflow-y: auto; padding: 4px; }
  .ki-heading { margin: 6px 8px 2px; font-size: var(--fs-xs); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
  .ki-empty { margin: 0; padding: 10px; font-size: var(--fs-sm); color: var(--ink-muted); }
  .ki-option { display: flex; align-items: center; gap: 10px; box-sizing: border-box; width: 100%; min-height: var(--tap); padding: 5px 8px; border: 0; border-radius: var(--r-sm); background: none; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
  .ki-option[aria-selected='true'] { background: var(--accent-soft); box-shadow: inset 2px 0 var(--accent); }
  .mark { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 32px; height: 32px; overflow: hidden; border-radius: var(--r-sm); background: var(--surface-sunken); color: var(--accent); }
  .mark.thumb { background: var(--surface-sunken); }
  .mark img { width: 100%; height: 100%; object-fit: cover; }
  .text { display: flex; flex: 1; flex-direction: column; min-width: 0; }
  .title, .meta, .hint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title { font-size: var(--fs-sm); font-weight: 600; }
  .meta { font-size: var(--fs-xs); color: var(--ink-muted); }
  .hint { font-size: var(--fs-xs); color: var(--stale); font-weight: 600; }
  .create { margin-top: 2px; border-top: 1px solid var(--line); border-radius: 0 0 var(--r-sm) var(--r-sm); }
  .create .mark { background: var(--accent-soft); }
  .create .title { color: var(--accent); }
</style>
