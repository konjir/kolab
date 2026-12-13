<script lang="ts">
  import type { WebForeignKolab } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import More from './More.svelte';

  /**
   * Another kolab, read in place (D49): its nodes at their latest committed version, read only. Its
   * drafts, reviews, links, marks, case files and rulings stay private to its work.
   */
  let { kolab, onOpen }: { kolab: string; onOpen(kolab: string): void } = $props();
  const read = paged<WebForeignKolab>(() => `kolabs/${encodeURIComponent(kolab)}/nodes`);
  const k = $derived(read.pages?.[0].kolab);
  const committed = $derived(read.pages?.flatMap((p) => p.nodes).filter((n) => n.latest !== null) ?? []);
</script>

{#if read.error}<p class="empty" role="alert">{read.error}</p>
{:else if !k}<p class="empty">Reading {kolab}…</p>
{:else}
  <section class="summary" aria-label="Kolab {k.id}">
    <h1>{k.title || k.id}</h1>
    <span class="fact"><span class="addr">kj:{k.id}/…</span> · {k.visibility} · owned by {k.owner} · you hold {k.access.level}</span>
  </section>
  <div class="foreign" role="note">
    <span>Read in place, from your session in another kolab: its committed work only. Its drafts, reviews, links, marks, case files and rulings stay with those who work in it.</span>
    {#if k.access.layers.length > 0}<button type="button" class="btn" onclick={() => onOpen(k.id)}>Work in {k.id}</button>{/if}
  </div>
  <section aria-labelledby="fk-nodes"><h2 class="section-title" id="fk-nodes">Documents</h2>
    {#if committed.length}<ul class="qlist">{#each committed as n (n.name)}
      <li class="qitem"><div class="row">
        <button type="button" class="chip" onclick={() => app.go(`read/${k.id}/${n.name}`)}>kj:{k.id}/{n.name}@{n.latest}</button>
        <span>{n.title} · {n.kind.replace(/_/g, ' ')}</span></div></li>
    {/each}</ul>{:else}<p class="empty">Nothing committed there yet.</p>{/if}
    <More more={read.more} busy={read.busy} what="documents" />
  </section>
{/if}
