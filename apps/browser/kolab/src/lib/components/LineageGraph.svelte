<script lang="ts">
  import type { WebLineageView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { addr } from '#lib/util.ts';
  import { lineageRoute, linKey as key } from './LineageView.svelte';
  import Pill from './Pill.svelte';

  /** Every element in two columns, spec and binding, with a wire for each link: wide screens only. */
  let { data, focus }: { data: Pick<WebLineageView, 'nodes' | 'links'>; focus?: string } = $props();
  let box = $state<HTMLDivElement>();
  let paths = $state<{ d: string; cls: string }[]>([]);
  let size = $state({ w: 0, h: 0 });
  const layers = $derived([data.nodes.filter((n) => n.layer === 'functional'), data.nodes.filter((n) => n.layer === 'technical')]);
  const related = $derived.by(() => {
    const r = new Set<string>();
    if (!focus) return r;
    r.add(focus);
    for (const l of data.links) {
      if (l.target.kolab) continue;
      const s = key(l.source.node, l.source.element), t = key(l.target.node, l.target.element);
      if (s === focus) r.add(t);
      if (t === focus) r.add(s);
    }
    return r;
  });
  const stale = $derived(new Set(data.links.filter((l) => l.mark).map((l) => key(l.source.node, l.source.element))));

  // The wires are drawn once the columns are laid out, and again as they resize.
  $effect(() => {
    const el = box;
    const links = data.links;
    const f = focus;
    const rel = related;
    if (!el) return;
    const draw = () => {
      const b = el.getBoundingClientRect();
      size = { w: b.width, h: b.height };
      const out: { d: string; cls: string }[] = [];
      for (const l of links) {
        if (l.target.kolab) continue;
        const s = el.querySelector<HTMLElement>(`[data-lin="${CSS.escape(key(l.source.node, l.source.element))}"]`);
        const t = el.querySelector<HTMLElement>(`[data-lin="${CSS.escape(key(l.target.node, l.target.element))}"]`);
        if (!s || !t) continue;
        const sr = s.getBoundingClientRect(), tr = t.getBoundingClientRect();
        const leftToRight = tr.left < sr.left;
        const x1 = (leftToRight ? tr.right : tr.left) - b.left, y1 = tr.top + tr.height / 2 - b.top;
        const x2 = (leftToRight ? sr.left : sr.right) - b.left, y2 = sr.top + sr.height / 2 - b.top;
        const mid = (x1 + x2) / 2;
        const on = f && rel.has(key(l.source.node, l.source.element)) && rel.has(key(l.target.node, l.target.element));
        out.push({ d: `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`, cls: ['wire', l.mark ? 'stale' : '', on ? 'on' : '', f && !on ? 'dim' : ''].join(' ') });
      }
      paths = out;
    };
    draw();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  });
</script>

{#snippet column(nodes: WebLineageView['nodes'], label: string)}
  <div class="lin-col">
    {#each nodes as n (n.name)}
      <div class="lin-node">
        <h3>{label} · <button type="button" class="chip" onclick={() => app.go(`node/${n.name}`)}>{addr(n.name, n.seq)}</button></h3>
        {#each n.elements as e (e.id)}
          {@const k = key(n.name, e.id)}
          <button type="button" data-lin={k} aria-pressed={focus === k} onclick={() => app.go(focus === k ? 'lineage' : lineageRoute(n.name, e.id))}
            class={['node', focus && (related.has(k) ? 'on' : 'dim'), stale.has(k) && 'is-stale']}>
            <span class="nid">{e.id}{#if stale.has(k)}<Pill tone="stale">stale</Pill>{/if}</span><span class="ntext">{e.text}</span>
          </button>
        {/each}
      </div>
    {:else}<p class="why-not">Nothing committed in this layer yet.</p>{/each}
  </div>
{/snippet}

<div class="lineage" bind:this={box}>
  {@render column(layers[0], 'Spec')}
  <div class="gutter" aria-hidden="true"></div>
  {@render column(layers[1], 'Bindings')}
  <svg class="wires" aria-hidden="true" viewBox="0 0 {size.w || 1} {size.h || 1}">{#each paths as p, i (i)}<path class={p.cls} d={p.d} />{/each}</svg>
</div>
<div class="lin-legend"><span><i class="swatch"></i>holds</span><span><i class="swatch stale"></i>stale: what it relies on changed since this link was checked</span></div>

<style>
  .lin-node { display: grid; gap: 6px; }
</style>
