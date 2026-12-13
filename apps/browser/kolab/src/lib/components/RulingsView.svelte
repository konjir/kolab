<script lang="ts">
  import { untrack } from 'svelte';
  import type { WebRulingsView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import More from './More.svelte';
  import RulingBox from './RulingBox.svelte';

  /**
   * The rulings: precedent in this kolab (CASE4), newest first, searchable by their name and their
   * words. `focus` is a ruling's name from the address (/rulings/D104), shown and scrolled to.
   */
  let { focus }: { focus?: string } = $props();
  const me = $derived(app.me!);
  // A ruling named in the address is read by its name, however old; otherwise the newest, to search.
  // Rulings are named in capitals (D104): a hand-typed /rulings/d104 finds the same one.
  const ref = $derived(focus && /^d\d+$/i.test(focus) ? focus.toUpperCase() : focus);
  const read = paged<WebRulingsView>(() => (ref ? `rulings?ref=${encodeURIComponent(ref)}` : 'rulings?limit=200'));
  let q = $state(untrack(() => focus ?? ''));
  // The search shows the ruling the address names; leaving it clears the search, unless the person is typing one of their own.
  let shownRef = untrack(() => ref);
  $effect(() => {
    const now = ref;
    untrack(() => { q = now ? now : q === shownRef ? '' : q; shownRef = now; });
  });
  const belongs = $derived(me.access.layers.length > 0);
  $effect(() => {
    // The route takes only a name of letters, digits, '.', '_' and '-', so it is safe in a selector.
    if (focus && read.pages) document.querySelector(`[data-ref="${focus}"]`)?.scrollIntoView?.({ block: 'start' });
  });
  const all = $derived(read.pages?.flatMap((p) => p.rulings) ?? []);
  const words = $derived(q.trim().toLowerCase());
  const exact = $derived(/^d\d+$/i.test(words));
  const shown = $derived(!words ? all : all.filter((r) => (exact ? r.ref?.toLowerCase() === words : `${r.ref ?? ''} ${r.text} ${r.on}`.toLowerCase().includes(words))));

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (/^d\d+$/i.test(q.trim())) app.go(`rulings/${q.trim().toUpperCase()}`); else if (focus) app.go('rulings');
  }
</script>

<!-- Rulings belong to the kolab's work (D49): a reader who holds only Read sees none, and is told why. -->
{#if !belongs}<p class="empty">Rulings belong to this kolab’s work: only those with Write on a layer of it see them (D49). You hold {me.access.level ?? 'no access'} here.</p>
{:else if read.error}<p class="empty" role="alert">{read.error}</p>
{:else if !read.pages}<p class="empty">Reading the rulings…</p>
{:else}
  <section class="summary" aria-label="Summary">
    <h1>Rulings</h1>
    <span class="fact">Precedent in {me.kolab}, newest first: agents are served it, so a settled question isn’t argued again.</span>
  </section>
  <form class="search" role="search" onsubmit={submit}>
    <label for="r-search">Search the rulings</label>
    <input id="r-search" type="search" bind:value={q} oninput={() => { if (ref && q !== ref) app.go('rulings'); }} autocomplete="off" aria-describedby="r-count" />
    <span id="r-count" class="hint" role="status">{words ? `${shown.length} of ${all.length}${read.more ? '+' : ''} match` : `${all.length}${read.more ? '+' : ''} rulings`}. A name such as D104 finds that ruling.</span>
  </form>
  {#if shown.length}
    <ul class="qlist">{#each shown as r (r.ruling)}<li class="qitem" data-ref={r.ref ?? undefined}><RulingBox ruling={r} /></li>{/each}</ul>
  {:else}<p class="empty">{words ? `No ruling ${exact ? 'is called' : 'mentions'} “${q.trim()}”${read.more ? ' among those read: read more below' : ''}.` : 'No rulings yet.'}</p>{/if}
  <More more={read.more} busy={read.busy} what="rulings" />
{/if}
