<!--
  A team's artifacts, newest first (docs/plans/konnect-artifacts.md, "Finding one"): one
  conversation's (`in`), from its header's Library button, or the whole team's, from the Library,
  which can be narrowed by kind, by who made it, and by words in the title (`query`).
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { KINDS, type ArtifactKind } from '@konjir/artifacts/kinds';
  import { artifactsHost } from './context.ts';
  import { KIND_GLYPHS, KIND_WORDS, ago, versionWords } from './format.ts';
  import Glyph from './Glyph.svelte';
  import { artifactsQuery } from './queries.svelte.ts';

  interface Props {
    /** One conversation's: `#name`, or a member's name. */
    in?: string;
    /** Who made them, as the list starts. */
    madeBy?: string;
    /** Words their titles have. */
    query?: string;
  }
  let { in: where, madeBy: firstMaker = '', query = '' }: Props = $props();
  const host = artifactsHost();
  let kind = $state<ArtifactKind | ''>('');
  let madeBy = $state('');
  $effect(() => { madeBy = firstMaker; });
  // The words go to the server, once typing pauses, so an artifact older than the first page is found too.
  let words = $state(untrack(() => query.trim().toLowerCase()));
  $effect(() => {
    const w = query.trim().toLowerCase();
    const t = setTimeout(() => { words = w; }, w ? 200 : 0);
    return () => clearTimeout(t);
  });
  const q = artifactsQuery(() => ({ in: where, madeBy: madeBy || undefined, query: words || undefined }));
  const all = $derived(q.data?.artifacts ?? []);
  const shown = $derived(all.filter((a) => (!kind || a.kind === kind)));
  const makers = $derived([...new Set([...all.map((a) => a.made_by), ...(madeBy ? [madeBy] : [])])].sort());

  function open(e: MouseEvent, href: string) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    host.go(href);
  }
</script>

<div class="ka-list" data-testid="artifact-list">
  <div class="filters">
    <label><span class="sr">Kind</span>
      <select class="k-input" bind:value={kind} data-testid="artifact-filter-kind">
        <option value="">Every kind</option>
        {#each KINDS as k (k)}<option value={k}>{KIND_WORDS[k]}</option>{/each}
      </select>
    </label>
    <label><span class="sr">Made by</span>
      <select class="k-input" bind:value={madeBy} data-testid="artifact-filter-maker">
        <option value="">Anyone</option>
        {#each makers as m (m)}<option value={m}>{host.nameOf(m)}</option>{/each}
      </select>
    </label>
  </div>
  <div class="k-card">
    {#if q.isPending}<p class="k-hint">Reading…</p>
    {:else if q.isError}<p class="k-hint k-problem" role="alert">Couldn't read them: {q.error?.message}</p>
    {:else if !shown.length}<p class="k-hint" data-testid="artifact-list-empty">{words && !all.length ? `No artifact called “${query.trim()}”.` : all.length ? 'None of that kind.' : where ? `Nothing has been posted as an artifact in ${where} yet.` : 'No artifacts yet.'}</p>{/if}
    {#each shown as a (a.id)}
      {@const href = host.openHref(a.id)}
      <a class="k-row" {href} onclick={(e) => open(e, href)} data-testid="artifact-row" data-artifact={a.id}>
        <Glyph name={KIND_GLYPHS[a.kind]} size={20} />
        <span class="k-row-label"><span class="title">{a.title}</span>
          <span class="meta">{KIND_WORDS[a.kind]} · {versionWords(a.latest_version, a.latest_version)} · {host.nameOf(a.made_by)}{where ? '' : ` · ${a.conversation}`} · {ago(a.version.made_at)}</span></span>
        {#if a.public}<span class="pub" title="Has a public link"><Glyph name="globe" size={16} label="Public" /></span>{/if}
      </a>
    {/each}
  </div>
</div>

<style>
  .ka-list { display: flex; flex-direction: column; gap: 12px; }
  .filters { display: flex; gap: 8px; flex-wrap: wrap; }
  .filters label { flex: 1; min-width: 140px; }
  .filters select { width: 100%; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .title { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pub { color: var(--accent); }
</style>
