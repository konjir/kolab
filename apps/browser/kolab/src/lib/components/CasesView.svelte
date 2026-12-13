<script lang="ts">
  import type { WebCasesView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import CaseBox from './CaseBox.svelte';
  import More from './More.svelte';

  /** The kolab's case files and its rulings: what is disputed, and the precedent (konjir_list_cases, konjir_list_rulings). */
  const cases = paged<WebCasesView>(() => 'cases?state=all');
  const all = $derived(cases.pages?.flatMap((p) => p.cases) ?? []);
  const open = $derived(all.filter((c) => c.state === 'open'));
  const settled = $derived(all.filter((c) => c.state !== 'open'));
</script>

{#if cases.error}<p class="empty" role="alert">{cases.error}</p>
{:else if !cases.pages}<p class="empty">Reading the case files…</p>
{:else if !cases.pages[0].belongs}
  <p class="empty">Case files and rulings belong to this kolab’s work: only those with Write on a layer of it see them (D49). You hold {app.me?.access.level ?? 'no access'} here.</p>
{:else}
  <section aria-labelledby="c-open"><h2 class="section-title" id="c-open">Open case files</h2>
    <p class="why-not lead">A disagreement the two sides couldn’t settle: one position each, with its evidence, until a person with Write on its layer who isn’t a party rules. Open one from the element it is about.</p>
    {#if open.length}<ul class="qlist">{#each open as c (c.case)}<li class="qitem"><CaseBox {c} /></li>{/each}</ul>{:else}<p class="empty">No open case files. Nothing is in dispute.</p>{/if}
  </section>
  <p class="why-not">The rulings given, on case files and directly, are precedent: <button type="button" class="btn quiet" onclick={() => app.go('rulings')}>search them in Rulings</button></p>
  {#if settled.length > 0}
    <section aria-labelledby="c-settled"><h2 class="section-title" id="c-settled">Settled case files</h2>
      <ul class="qlist">{#each settled as c (c.case)}<li class="qitem"><CaseBox {c} /></li>{/each}</ul>
    </section>
  {/if}
  <More more={cases.more} busy={cases.busy} what="case files" />
{/if}

<style>
  .lead { margin: -6px 0 12px; max-width: 68ch; }
</style>
