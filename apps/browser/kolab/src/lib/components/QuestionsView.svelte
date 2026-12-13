<script lang="ts">
  import type { WebQueriesView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import More from './More.svelte';
  import QueryBox from './QueryBox.svelte';

  const openRead = paged<WebQueriesView>(() => 'queries?state=open');
  const doneRead = paged<WebQueriesView>(() => 'queries?state=settled');
  const error = $derived(openRead.error ?? doneRead.error);
  const open = $derived(openRead.pages?.flatMap((p) => p.queries) ?? []);
  const done = $derived(doneRead.pages?.flatMap((p) => p.queries) ?? []);
</script>

{#snippet item(q: (typeof open)[number])}
  <li class="qitem">
    <div class="row">
      <button type="button" class="chip" onclick={() => app.go(`node/${q.node}${q.element ? `#${q.element}` : ''}`)}>{q.address}</button>
      {#if q.state === 'open'}<span>{q.layer === app.me?.layer ? 'Waiting on you' : `Waiting on the ${q.layer} layer`}</span>{/if}
    </div>
    <QueryBox query={q} />
  </li>
{/snippet}

{#if error}<p class="empty" role="alert">{error}</p>
{:else if !openRead.pages || !doneRead.pages}<p class="empty">Reading the questions…</p>
{:else}
  <section aria-labelledby="q-open"><h2 class="section-title" id="q-open">Open</h2>
    {#if open.length}<ul class="qlist">{#each open as q (q.id)}{@render item(q)}{/each}</ul>{:else}<p class="empty">No open questions. When an agent can’t tell what you meant, its question lands here.</p>{/if}
    <More more={openRead.more} busy={openRead.busy} what="open questions" />
  </section>
  <section aria-labelledby="q-done"><h2 class="section-title" id="q-done">Answered</h2>
    <p class="why-not lead">Answers are served to every agent as precedent, so a settled question isn’t asked again.</p>
    {#if done.length}<ul class="qlist">{#each done as q (q.id)}{@render item(q)}{/each}</ul>{:else}<p class="empty">Nothing answered yet.</p>{/if}
    <More more={doneRead.more} busy={doneRead.busy} what="answered questions" />
  </section>
{/if}

<style>
  .lead { margin: -6px 0 12px; max-width: 68ch; }
</style>
