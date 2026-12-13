<script lang="ts">
  import type { WebActivityView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import { ago, parseKj, routeOf } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import More from './More.svelte';

  /**
   * What Kolab records, newest first, with who did it: filtered by actor, by kind and by words, and
   * every address a link to where it points.
   */
  /** The kind of an activity line, from its verb: what the filter offers. Each anchored on the verb the server's activity() begins its text with. */
  const KINDS: { key: string; label: string; test: RegExp }[] = [
    { key: 'nodes', label: 'Nodes made', test: /^made kj:/ },
    { key: 'versions', label: 'Versions', test: /^(committed kj:|submitted kj:|kj:\S+ was rejected)/ },
    { key: 'reviews', label: 'Reviews', test: /^(approved kj:|requested changes on kj:)/ },
    { key: 'questions', label: 'Questions and notes', test: /^(asked about kj:|left a note on kj:)/ },
    { key: 'marks', label: 'Marks', test: /^marked kj:/ },
    { key: 'cases', label: 'Case files and rulings', test: /^(opened a case file on kj:|took the other side of the case file on kj:|ruled on kj:)/ },
  ];
  const read = paged<WebActivityView>(() => 'activity');
  let actor = $state('');
  let kind = $state('');
  let words = $state('');
  const all = $derived(read.pages?.flatMap((p) => p.items) ?? []);
  const actors = $derived([...new Set(all.map((l) => l.actor))].sort());
  const items = $derived.by(() => {
    const k = KINDS.find((x) => x.key === kind);
    const w = words.trim().toLowerCase();
    return all.filter((l) => (!actor || l.actor === actor) && (!k || k.test.test(l.text)) && (!w || `${l.actor} ${l.text}`.toLowerCase().includes(w)));
  });
  const here = $derived(app.me?.kolab ?? '');
</script>

{#if read.error}<p class="empty" role="alert">{read.error}</p>
{:else if !read.pages}<p class="empty">Reading the activity…</p>
{:else}
  <section aria-labelledby="act-title"><h2 class="section-title" id="act-title">Activity</h2>
    <p class="why-not lead">From what Kolab records: nodes as they were made, versions as they were written, verdicts, questions and marks, each with who made it. “kolab” is Kolab itself, acting on its own.</p>
    <form class="filters-row" role="search" aria-label="Filter the activity" onsubmit={(e) => e.preventDefault()}>
      <div class="field"><label for="act-actor">Who</label>
        <select id="act-actor" bind:value={actor}><option value="">Anyone</option>{#each actors as x (x)}<option value={x}>{x}</option>{/each}</select></div>
      <div class="field"><label for="act-kind">What</label>
        <select id="act-kind" bind:value={kind}><option value="">Everything</option>{#each KINDS as x (x.key)}<option value={x.key}>{x.label}</option>{/each}</select></div>
      <div class="field"><label for="act-words">Words or address</label>
        <input id="act-words" type="search" bind:value={words} autocomplete="off" /></div>
    </form>
    <p class="why-not" role="status">{items.length === all.length ? `${all.length} shown` : `${items.length} of ${all.length} shown`}{read.more ? '; read more below to filter further back' : ''}.</p>
    <ol class="log">{#each items as l, i (i)}
      <li><time datetime={l.at}>{ago(l.at)}</time><span><span class="actor">{l.actor}</span> {#each l.text.split(/(kj:[^\s·:]+)/) as part, j (j)}{#if part.startsWith('kj:')}{@const a = parseKj(part)}{#if a}<a class="addr" href={app.href(routeOf(a, here))}>{part}</a>{:else}<Addr text={part} />{/if}{:else}{part}{/if}{/each}</span></li>
    {/each}</ol>
    <More more={read.more} busy={read.busy} what="activity" />
  </section>
{/if}

<style>
  .lead { margin: -6px 0 12px; max-width: 68ch; }
</style>
