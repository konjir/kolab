<script lang="ts" module>
  /** How many pages of documents Lineage reads before it stops and says so. */
  const LINEAGE_PAGES = 20;
  export const linKey = (node: string, el: string | null) => `${node}#${el ?? ''}`;
  export const lineageRoute = (node: string, el: string | null) => `lineage/${node}${el ? `#${el}` : ''}`;
</script>

<script lang="ts">
  import type { WebLineageView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import { addr } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import LineageGraph from './LineageGraph.svelte';
  import Linked from './Linked.svelte';
  import More from './More.svelte';
  import Pill from './Pill.svelte';

  /** What depends on what: each wire a link from an element to what it relies on, pinned to the version it was checked against. */
  let { focus }: { focus?: string } = $props();
  const read = paged<WebLineageView>(() => 'lineage');
  // Every document, a page at a time, so that what relies on an element is all there to list.
  const loaded = $derived(read.pages?.length ?? 0);
  const reading = $derived(!!read.more && loaded < LINEAGE_PAGES);
  $effect(() => { if (reading && !read.busy) read.more?.(); });
  let words = $state('');
  let graph = $state(false);
  const data = $derived(read.pages && { nodes: read.pages.flatMap((p) => p.nodes), links: read.pages.flatMap((p) => p.links) });
  const text = $derived.by(() => {
    const t = new Map<string, string>();
    for (const n of data?.nodes ?? []) { t.set(linKey(n.name, null), n.title); for (const e of n.elements) t.set(linKey(n.name, e.id), e.text); }
    return t;
  });
  const links = $derived(data?.links ?? []);
  const reliesOn = $derived(focus ? links.filter((l) => linKey(l.source.node, l.source.element) === focus) : []);
  // A link into another kolab never names an element here, whatever its name.
  const reliedOnBy = $derived(focus ? links.filter((l) => !l.target.kolab && linKey(l.target.node, l.target.element) === focus) : []);
  const fNode = $derived(focus ? focus.slice(0, focus.indexOf('#')) : undefined);
  const fEl = $derived(focus ? focus.slice(focus.indexOf('#') + 1) || null : null);
  const q = $derived(words.trim().toLowerCase());
  const found = $derived(q ? (data?.nodes ?? []).flatMap((n) => n.elements.map((e) => ({ node: n.name, id: e.id, text: e.text })))
    .filter((e) => `${addr(e.node, null, e.id)} ${e.text}`.toLowerCase().includes(q)) : []);
  const stale = $derived(links.filter((l) => l.mark));
  const stopped = $derived(!!read.more && !reading);
  type Link = WebLineageView['links'][number];
</script>

<!-- An element in another kolab (D49) is read there, in place; it has no lineage here. -->
{#snippet entry(node: string, element: string | null, kolab?: string | null, l?: Link, extra?: 'pinned' | 'stale' | 'relies')}
  <li class="lin-item">
    {#if kolab}
      <button type="button" class="chip" onclick={() => app.go(`read/${kolab}/${node}${element ? `#${element}` : ''}`)}>{`kj:${kolab}/${node}${element ? `#${element}` : ''}`}</button>
    {:else}
      <button type="button" class="chip" onclick={() => app.go(lineageRoute(node, element))}>{addr(node, null, element)}</button>
    {/if}
    {#if l && extra === 'pinned'}
      {#if l.mark}<Pill tone="stale">stale</Pill>{/if}<span class="why-not">pinned to @{l.target.seq}{l.target.latest && l.target.latest !== l.target.seq ? `, now @${l.target.latest}` : ''}</span>
    {:else if l && extra === 'stale'}
      {#if l.mark}<Pill tone="stale">stale</Pill>{/if}
    {:else if l && extra === 'relies'}
      <span class="why-not">relies on <Addr text={l.target.kolab ? `kj:${l.target.kolab}/${l.target.node}@${l.target.seq}${l.target.element ? `#${l.target.element}` : ''}` : addr(l.target.node, l.target.seq, l.target.element)} />, which changed since</span>
    {/if}
    {#if !kolab && text.has(linKey(node, element))}<span class="lin-text"><Linked text={text.get(linKey(node, element))!} /></span>{/if}
  </li>
{/snippet}

{#if read.error}<p class="empty" role="alert">{read.error}</p>
{:else if !data}<p class="empty">Reading the lineage…</p>
{:else}
  <section aria-labelledby="lin-title">
    <h2 class="section-title" id="lin-title">What depends on what</h2>
    <p class="why-not lead">An element relies on what it links to, pinned to the version it was checked against. Find an element to see both ways.</p>
    <form class="search" role="search" onsubmit={(e) => { e.preventDefault(); if (found.length === 1) app.go(lineageRoute(found[0].node, found[0].id)); }}>
      <label for="lin-search">Find an element</label>
      <input id="lin-search" type="search" bind:value={words} autocomplete="off" aria-describedby="lin-count" />
      <span id="lin-count" class="hint" role="status">{q ? `${found.length} element${found.length === 1 ? '' : 's'} match${found.length > 50 ? ', the first 50 shown' : ''}.` : `${data.links.length} links${reading ? ', reading more…' : stopped ? ' in the documents read so far' : ''}.`} Its name, such as R12, or words in it.</span>
    </form>
    {#if q}
      {#if found.length}<ul class="lin-list">{#each found.slice(0, 50) as e (linKey(e.node, e.id))}{@render entry(e.node, e.id)}{/each}</ul>{:else}<p class="empty">No element matches.</p>{/if}
    {/if}
    {#if focus && fNode}
      <article class="lin-focus" aria-labelledby="lin-focus">
        <div class="row"><h3 id="lin-focus" class="addr">{addr(fNode, null, fEl)}</h3>
          <button type="button" class="btn" onclick={() => app.go(`node/${fNode}${fEl ? `#${fEl}` : ''}`)}>Open in its document</button></div>
        {#if text.has(focus)}<p>{text.get(focus)}</p>{:else}<p class="why-not">Not in this kolab’s committed documents{read.more ? ' read so far' : ''}.</p>{/if}
        <div class="lin-ways">
          <section aria-labelledby="lin-on"><h4 id="lin-on">Relies on ({reliesOn.length})</h4>
            {#if reliesOn.length}<ul class="lin-list">{#each reliesOn as l (l.edge)}{@render entry(l.target.node, l.target.element, l.target.kolab, l, 'pinned')}{/each}</ul>{:else}<p class="why-not">Nothing.</p>{/if}</section>
          <section aria-labelledby="lin-by"><h4 id="lin-by">Relied on by ({reliedOnBy.length})</h4>
            {#if reliedOnBy.length}<ul class="lin-list">{#each reliedOnBy as l (l.edge)}{@render entry(l.source.node, l.source.element, undefined, l, 'stale')}{/each}</ul>{:else}<p class="why-not">Nothing{reading ? ' yet: more documents are being read' : stopped ? ' in the documents read so far' : ''}.</p>{/if}</section>
        </div>
      </article>
    {/if}
    {#if !focus && !q}
      {#if stale.length}
        <section aria-labelledby="lin-stale"><h3 id="lin-stale" class="section-title">Stale links ({stale.length})</h3>
          <ul class="lin-list">{#each stale as l (l.edge)}{@render entry(l.source.node, l.source.element, undefined, l, 'relies')}{/each}</ul></section>
      {:else}<p class="empty">No link is stale. Find an element above to see what it relies on and what relies on it.</p>{/if}
    {/if}
    {#if stopped}<p class="why-not">Lineage stopped reading after {loaded} pages of documents: read on for the rest.</p><More more={read.more} busy={read.busy} what="documents" />{/if}
    <details class="lin-graph" bind:open={graph}>
      <summary>The whole graph: {data.nodes.length} document{data.nodes.length === 1 ? '' : 's'}, {data.links.length} links</summary>
      {#if graph}<LineageGraph {data} {focus} />{/if}
    </details>
  </section>
{/if}

<style>
  .lead { margin: 0 0 12px; max-width: 68ch; }
</style>
