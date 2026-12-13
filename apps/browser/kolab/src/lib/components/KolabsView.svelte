<script lang="ts">
  import { untrack } from 'svelte';
  import { KINDS, LAYER_OF_KIND, RETIRED_KINDS, type Kind, type WebOverview } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { kolabStatus, waitingStatus } from '#lib/kolabs.ts';
  import { addr } from '#lib/util.ts';

  /** All kolabs the signed-in actor can reach. A session works in one; the others need a session of their own. */
  let { overview, onCreated, onOpen, onRead, onCreateKolab, start }: {
    overview: WebOverview; onCreated(name: string): void; onOpen(kolab: string): void;
    /** Reads another kolab's committed work in place, without leaving this session's kolab (D49). */
    onRead?(kolab: string): void;
    onCreateKolab?(name: string, title: string): Promise<boolean>;
    /** Only the form for a new document: an empty kolab's first page, and the rail's New document. */
    start?: boolean;
  } = $props();
  let kTitle = $state('');
  let kName = $state('');
  let kTouched = $state(false);
  const slug = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  let kind = $state<Kind>(untrack(() => (overview.me.layer === 'functional' ? 'spec' : 'binding')));
  let title = $state('');
  let name = $state('');
  // A kolab holds one spec (KON1, D77): once it has one, a product session makes prototypes.
  const hasSpec = $derived(overview.nodes.some((n) => n.kind === 'spec'));
  // No plan is made any more (D104): a binding holds its own work.
  const kinds = $derived(KINDS.filter((k) => LAYER_OF_KIND[k] === overview.me.layer && !(k === 'spec' && hasSpec) && !RETIRED_KINDS.includes(k)));
  const shown = $derived(kinds.includes(kind) ? kind : kinds[0]);

  async function create(e: SubmitEvent) {
    e.preventDefault();
    const k = shown, t = title, n = name;
    if (await app.act.run(() => api('nodes', { kind: k, title: t, name: n }), `Created ${addr(n)}`)) { onCreated(n); title = ''; name = ''; }
  }
  async function createKolab(e: SubmitEvent) {
    e.preventDefault();
    if (onCreateKolab && await onCreateKolab(kName, kTitle)) { kTitle = ''; kName = ''; kTouched = false; }
  }
</script>

{#if !start}
  <section class="summary" aria-label="Kolabs">
    <h1>Kolabs</h1>
    <span class="fact">A kolab is one project with a hard edge. Its one spec, the bindings built on it, their links and questions stay inside it.</span>
  </section>
  <section aria-label="Your kolabs"><div class="kgrid">
    {#each overview.kolabs as k (k.id)}
      <article class={['kcard', k.current && 'current']} aria-labelledby="k-{k.id}">
        <div class="khead"><h3 id="k-{k.id}">{k.title || k.id}</h3><span class="slug">{k.id}</span>{#if k.current}<span class="kind">Open now</span>{/if}</div>
        <p>{k.visibility} · owned by {k.owner}</p>
        {#if k.current}<p class="kstatus">{kolabStatus(overview.counts)}</p>{:else if k.waiting}<p class="kstatus">{waitingStatus(k.waiting)}</p>{/if}
        <div class="kfoot"><span class="why-not">{k.current ? `You work here as ${overview.me.name} (${overview.me.role}).` : `You hold ${k.access.level ?? 'no access'} here.`}</span>
          {#if !k.current}<span class="edit-row flush">
            {#if onRead}<button type="button" class="btn" onclick={() => onRead(k.id)} title="Its committed work, read only, without leaving this kolab">Read here</button>{/if}
            <button type="button" class="btn primary" onclick={() => onOpen(k.id)} title="This session ends, and one opens there">Open</button></span>{/if}</div>
      </article>
    {/each}
  </div></section>
  <section class="newk" aria-labelledby="k-new">
    <h2 class="section-title" id="k-new">New kolab</h2>
    <p class="why-not">A kolab of your own, private until you share it. You’ll work in it as {overview.me.name} ({overview.me.role}); this session ends and one opens there.</p>
    <form onsubmit={createKolab}>
      <div class="field"><label for="kTitle">Name</label>
        <input id="kTitle" bind:value={kTitle} maxlength={60} autocomplete="off" aria-describedby="kTitle-hint" oninput={() => { if (!kTouched) kName = slug(kTitle); }} />
        <span class="hint" id="kTitle-hint">What people read, for example “Billing”.</span></div>
      <div class="field"><label for="kName">Short name</label>
        <input id="kName" bind:value={kName} maxlength={40} autocomplete="off" spellcheck={false} oninput={() => { kTouched = true; }} />
        <span class="hint">Lowercase letters, digits and hyphens, unique across all of Konjir so the kolab can move to another owner. Its addresses are <span class="addr">kj:{kName || 'billing'}/…</span>, or just <span class="addr">kj:…</span> inside it.</span></div>
      <div class="edit-row"><button type="submit" class="btn primary" disabled={!kTitle.trim() || !kName.trim()}>Create kolab</button></div>
    </form>
  </section>
{/if}
{#if start && overview.me.access.layers.includes(overview.me.layer)}
  <section class="newk" aria-labelledby="n-new">
    <h2 class="section-title" id="n-new">New document in {overview.kolab.id}</h2>
    <p class="why-not">Your role writes the {overview.me.layer} layer. Its name is its address: <span class="addr">kj:{name || 'name'}</span>.</p>
    <form onsubmit={create}>
      <div class="field"><label for="nKind">Kind</label>
        <select id="nKind" value={shown} onchange={(e) => { kind = e.currentTarget.value as Kind; }}>{#each kinds as k (k)}<option value={k}>{k.replace(/_/g, ' ')}</option>{/each}</select>
        {#if shown === 'binding'}<span class="hint">It binds this kolab’s spec{hasSpec ? '' : ', which it needs first'}. Its elements are its decisions and its work packages.</span>{/if}</div>
      <div class="field"><label for="nTitle">Title</label><input id="nTitle" bind:value={title} aria-describedby="nTitle-hint" />
        <span class="hint" id="nTitle-hint">For example “Checkout”.</span></div>
      <div class="field"><label for="nName">Name</label><input id="nName" bind:value={name} spellcheck={false} />
        <span class="hint">For example “checkout”. No spaces, and no “/”, “@”, “#” or “~”. Unique in this kolab.</span></div>
      <div class="edit-row"><button type="submit" class="btn primary" disabled={!title.trim() || !name.trim()}>Create</button></div>
    </form>
  </section>
{/if}

<style>
  .flush { margin-top: 0; }
</style>
