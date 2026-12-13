<script lang="ts" module>
  import type { WebElement, WebNodeView, WorkFields } from '@konjir/types';
  import { addr as addrOf } from '#lib/util.ts';

  const KIND_WORD: Record<string, string> = {
    spec: 'Functional spec', prototype: 'Prototype', binding: 'Technical binding', plan: 'Plan (retired)',
  };
  /** What a node is to its parent (D78): a binding binds its spec; a plan, retired (D104), saw its work move to its binding. */
  const PARENT_WORD: Record<string, string> = { binding: 'binds', plan: 'its work moved to' };

  /**
   * Edits not yet submitted: kept in the page, per node, until submitted or discarded. `replaces` is
   * the session's own draft that came back with changes requested, being edited: its changes are the
   * edits, made on the version it was built on, and submitting them replaces it with a new version.
   */
  interface Draft { changes: Record<string, string>; added: { id: string; text: string; parent?: string; work?: WorkFields }[]; removed: string[]; unlinked: string[]; replaces?: number }
  const EMPTY: Draft = { changes: {}, added: [], removed: [], unlinked: [] };

  /**
   * The version to show when nothing is committed yet: the session's own in review, then its own
   * draft, then the newest in review. Undefined when there is none.
   */
  function pendingSeq(v: WebNodeView, actor: string): number | undefined {
    const newest = (seqs: number[]) => (seqs.length ? Math.max(...seqs) : undefined);
    return newest(v.in_review.filter((r) => r.author === actor).map((r) => r.seq))
      ?? newest(v.drafts.map((d) => d.seq))
      ?? newest(v.in_review.map((r) => r.seq));
  }

  const asElement = (name: string) => (a: { id: string; text: string; work?: WorkFields }): WebElement =>
    ({ id: a.id, parent: null, text: a.text, ...(a.work ? { work: a.work } : {}), address: addrOf(name, null, a.id), queries: [], relies_on: [], relied_on_by: [], marks: [], rulings: [], cases: [] });
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { createQuery, keepPreviousData } from '@tanstack/svelte-query';
  import type { WebOutcome, WebQueriesView, WebVersion, WebVersionsView } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { more as readMore } from '#lib/reads.svelte.ts';
  import { addr, ago, nextElementId } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import AskForm from './AskForm.svelte';
  import DirectRuleForm from './DirectRuleForm.svelte';
  import ElementRow from './ElementRow.svelte';
  import More from './More.svelte';
  import NodeNotice, { settled, type Outcome } from './NodeNotice.svelte';
  import QueryBox from './QueryBox.svelte';
  import ReviewBar from './ReviewBar.svelte';
  import RulingBox from './RulingBox.svelte';

  /**
   * One node, as the prototype's Spec and Binding pages show it: its elements, each with its links,
   * marks, questions and notes beside it; its versions; edits kept as a draft until submitted for
   * review; and the review of a version in review, for whoever is asked to give it.
   */
  let { name, version, focus, kolab, read }: {
    name: string; version?: number; focus?: string;
    /** Another kolab's node, read in place (D49): read only, its committed work alone. */
    kolab?: string;
    /** Opens a version of this node (undefined for the latest). */
    read(version?: number): void;
  } = $props();

  const me = $derived(app.me!);
  let draft = $state<Draft>(EMPTY);
  let editing = $state<string>();
  let asking = $state<string | null>();
  let notice = $state<Outcome>();
  /** The element a case file is being opened on, or a ruling given on (null: the whole node). */
  let casing = $state<string>();
  let ruling = $state<string | null>();

  const revising = $derived(draft.replaces !== undefined);
  const path = $derived(kolab ? `kolabs/${encodeURIComponent(kolab)}/nodes/${encodeURIComponent(name)}` : `nodes/${encodeURIComponent(name)}`);
  const q = createQuery(() => {
    const at = { path, version, actor: me.actor, revising, kolab };
    return {
      queryKey: app.key(JSON.stringify(['node', at.path, at.version ?? null, at.revising])),
      // Nothing committed yet: read the version waiting instead, so its requirements aren't missing.
      // Not while a returned draft is being edited: its edits are made on nothing, and shown as added.
      queryFn: async () => {
        const v = await app.read<WebNodeView>(`${at.path}${at.version ? `?version=${at.version}` : ''}`);
        const waiting = !at.version && !at.kolab && !at.revising && v.reading === null ? pendingSeq(v, at.actor) : undefined;
        return waiting === undefined ? v : app.read<WebNodeView>(`${at.path}?version=${waiting}`);
      },
      // The last version read stays on screen while another loads.
      placeholderData: keepPreviousData,
      enabled: !!app.me,
    };
  }, () => app.cache);
  const view = $derived(q.data);
  const error = $derived(q.error ? (q.error as Error).message : undefined);

  // Older versions, and older questions on the node as a whole, a page at a time (W2.21).
  const older = readMore<WebVersionsView>(() => `${path}/versions`, () => view?.versions_next);
  const olderQueries = readMore<WebQueriesView>(() => `${path}/queries`, () => view?.queries_next);

  // A submission's notice follows its version as the page re-reads it (each change Kolab signals):
  // in review until it commits, comes back with changes requested, or is abandoned. A version
  // folded onto the node's newer version lives on as the fold, so the notice follows the fold.
  $effect(() => {
    if (!view || !notice || view.node.name !== notice.node || !notice.in_review) return;
    const folds = new Map((view.folded ?? []).map((f) => [f.seq, f.into]));
    let seq = notice.seq;
    for (let i = 0; i < 50 && folds.has(seq); i++) seq = folds.get(seq)!;
    const followed = seq !== notice.seq;
    const n: Outcome = followed ? { ...notice, seq, from: notice.from ?? notice.seq, seen: true } : notice;
    const now = view.versions.find((v) => v.seq === seq);
    // Missing from a read made before the submission landed says nothing: gone only once seen in review.
    if (now?.state === 'in_review') { if (followed || !notice.seen) notice = { ...n, seen: true }; }
    else if (now || n.seen) notice = settled(n, now);
  });
  $effect(() => {
    if (!focus || !view) return;
    const id = `el-${focus}`;
    void tick().then(() => document.getElementById(id)?.scrollIntoView({ block: 'center' }));
  });

  const latest = $derived(view?.node.latest ?? null);
  const reading = $derived(view?.reading ?? null);
  const isLatest = $derived(!!reading && reading.seq === latest);
  const inReview = $derived(view?.in_review[0]);
  const mineInReview = $derived(view?.in_review.find((r) => r.author === me.actor));
  const foreign = $derived(!!view?.foreign);
  /** A version not committed (in review, or a draft): read as asked, or because nothing is committed yet. */
  const uncommitted = $derived(!!reading && reading.state !== 'committed');
  const writable = $derived(!!view && !foreign && view.can_write && (isLatest || (latest === null && !uncommitted)) && !mineInReview);
  // Case files and rulings are for those who belong to the kolab's work (D49); a ruling, for a
  // person with Write on the layer, from its role (D51): Kolab decides, the page only offers.
  const committed = $derived(reading?.state === 'committed');
  const belongs = $derived(!foreign && me.access.layers.length > 0);
  const canRule = $derived(!!view && !foreign && view.can_write && me.kind === 'person' && committed);
  const whyNot = $derived(!view ? '' : !view.can_write
    ? (view.node.layer === 'functional' ? 'Engineers can’t change intent. Ask the spec instead.' : 'Product can’t change implementation. Ask the binding instead.')
    : mineInReview ? `Version ${mineInReview.seq} is in review. Edits wait until it is decided.`
    : uncommitted && latest === null ? `Version ${reading?.seq} is ${reading?.state === 'in_review' ? 'in review' : 'a draft'}. Edits wait until it is decided.` : '');
  const changes = $derived(Object.keys(draft.changes).length + draft.added.length + draft.removed.length + draft.unlinked.length);
  const compared = $derived(view?.compared_with && (!isLatest || reading?.state !== 'committed')
    ? new Map(view.compared_with.elements.map((e) => [e.id, e.text])) : undefined);

  const versions = $derived(view ? [...view.versions, ...older.pages.flatMap((p) => p.versions)].sort((a, b) => a.seq - b.seq) : []);
  const nodeQueries = $derived(view ? [...view.queries, ...olderQueries.pages.flatMap((p) => p.queries)] : []);
  const rows = $derived(!view ? [] : reading ? [...view.elements, ...(isLatest || latest === null ? draft.added.map(asElement(name)) : [])] : draft.added.map(asElement(name)));
  // An element with elements under it heads a section: the outline lists them, and each reads as a heading.
  const parents = $derived(new Set((view?.elements ?? []).map((e) => e.parent).filter((p): p is string => !!p)));
  const sections = $derived((view?.elements ?? []).filter((e) => parents.has(e.id)));
  const focusId = $derived(focus?.startsWith(`${name}#`) ? focus.slice(name.length + 1) : undefined);
  // Only once the version asked for is the one shown: the last one stays on screen while it loads.
  const missing = $derived(focusId && reading && reading.seq === (version ?? latest ?? reading.seq) && !rows.some((e) => e.id === focusId) ? focusId : undefined);
  const here = $derived(foreign ? `kj:${view?.kolab}/${name}${reading ? `@${reading.seq}` : ''}` : addr(name, reading?.seq));
  // A section's depth: a top-level section is a level-2 heading, under the document's h1.
  const byId = $derived(new Map((view?.elements ?? []).map((e) => [e.id, e.parent])));
  const level = (id: string) => { let n = 2, p = byId.get(id); while (p && n < 6) { n++; p = byId.get(p); } return n; };

  function save(id: string, text: string) {
    const d = draft;
    if (d.added.some((a) => a.id === id)) draft = { ...d, added: d.added.map((a) => (a.id === id ? { ...a, text } : a)) };
    else {
      const original = view?.elements.find((e) => e.id === id)?.text;
      const next = { ...d.changes };
      if (text === original) delete next[id]; else next[id] = text;
      draft = { ...d, changes: next };
    }
    editing = undefined;
  }
  function add() {
    if (!view) return;
    const ids = [...view.elements.map((e) => e.id), ...draft.added.map((a) => a.id)];
    const id = nextElementId(ids, view.node.layer === 'functional' ? 'R' : 'B');
    draft = { ...draft, added: [...draft.added, { id, text: '' }] };
    editing = id;
  }
  function remove(id: string) {
    const d = draft;
    draft = d.added.some((a) => a.id === id)
      ? { ...d, added: d.added.filter((a) => a.id !== id) }
      : { ...d, removed: [...d.removed, id], changes: Object.fromEntries(Object.entries(d.changes).filter(([k]) => k !== id)) };
    editing = undefined;
  }
  async function submit() {
    if (!view) return;
    const body = {
      base: view.node.latest,
      changes: [
        ...Object.entries(draft.changes).map(([element, text]) => ({ kind: 'override' as const, element, text })),
        ...draft.added.map((a) => ({ kind: 'add' as const, element: a.id, text: a.text, ...(a.parent ? { parent: a.parent } : {}), ...(a.work ? { work: a.work } : {}) })),
        ...draft.removed.map((element) => ({ kind: 'remove' as const, element })),
      ],
      ...(draft.unlinked.length ? { unlink: draft.unlinked } : {}),
      replaces: draft.replaces,
    };
    let out: WebOutcome | undefined;
    const ok = await app.act.run(async () => { out = await api<WebOutcome>(`nodes/${encodeURIComponent(name)}/submit`, body); }, '');
    if (!ok || !out) return;
    notice = { ...out, node: name };
    if (out.committed || out.in_review) { draft = EMPTY; read(undefined); }
    window.scrollTo?.({ top: 0 });
  }
  async function verdict(seq: number, v: 'approve' | 'request_changes', note?: string) {
    let out: WebOutcome | undefined;
    if (await app.act.run(async () => { out = await api<WebOutcome>(`nodes/${encodeURIComponent(name)}/versions/${seq}/review`, { verdict: v, note }); },
      v === 'approve' ? 'Approved' : 'Changes requested. The draft is back with its author.')) {
      if (out) notice = { ...out, node: name };
      read(undefined);
    }
  }
  /**
   * Edits a draft of the session's own that came back: its changes, against the version it was
   * built on, become the page's edits, to change further and resubmit. Only one built on the live
   * version: on an older one, its edits would undo what committed since.
   */
  const revise = (d: WebVersion) => app.act.run(async () => {
    const v = await api<WebNodeView>(`nodes/${encodeURIComponent(name)}?version=${d.seq}`);
    const on = v.compared_with?.seq ?? null;
    if (on !== latest) throw new Error(`${addr(name, d.seq)} was drafted on ${on === null ? 'nothing committed' : `v${on}`}, and v${latest} is committed now. Resubmit it as it is, and Kolab brings it up to date, or abandon it.`);
    const before = new Map((v.compared_with?.elements ?? []).map((e) => [e.id, e.text]));
    const kept = new Set(v.elements.map((e) => e.id));
    draft = {
      changes: Object.fromEntries(v.elements.filter((e) => before.has(e.id) && before.get(e.id) !== e.text).map((e) => [e.id, e.text])),
      added: v.elements.filter((e) => !before.has(e.id)).map((e) => ({ id: e.id, text: e.text, ...(e.parent ? { parent: e.parent } : {}), ...(e.work ? { work: e.work } : {}) })),
      removed: [...before.keys()].filter((id) => !kept.has(id)),
      unlinked: [], replaces: d.seq,
    };
    editing = undefined;
    if (version !== undefined) read(undefined);
  }, `Editing ${addr(name, d.seq)}. Resubmitting puts your edits in a new version in its place.`);
  const versionVerb = (seq: number, verb: 'resubmit' | 'abandon', done: string) =>
    app.act.run(async () => {
      const out = await api<WebOutcome | { state: string }>(`nodes/${encodeURIComponent(name)}/versions/${seq}/${verb}`, {});
      if ('seq' in out) notice = { ...out, node: name };
    }, done);
  const unlink = (edge: string) => {
    draft = { ...draft, unlinked: draft.unlinked.includes(edge) ? draft.unlinked.filter((x) => x !== edge) : [...draft.unlinked, edge] };
  };
</script>

{#if error && !view}
  <p class="empty" role="alert">{error}</p>
{:else if !view}
  <p class="empty">Reading {addr(name)}…</p>
{:else}
  {#if notice}<NodeNotice outcome={notice} layer={view.node.layer} onDismiss={() => { notice = undefined; }} />{/if}
  <section aria-labelledby="doc-title">
    <div class="doc-head">
      <span class="kind">{KIND_WORD[view.node.kind] ?? view.node.kind}</span>
      {#if view.node.parent}<span class="kind">{PARENT_WORD[view.node.kind] ?? 'of'} <Addr text={foreign ? `kj:${view.kolab}/${view.node.parent}` : addr(view.node.parent)} /></span>{/if}
      <h1 id="doc-title">{view.node.title}</h1>
      <Addr text={here} />
      <div class="doc-meta">
        {#if reading}Version {reading.seq}{reading.state === 'committed' ? `, committed by ${reading.author}` : reading.state === 'in_review' ? `, in review, by ${reading.author}` : `, your draft`} {ago(reading.at)}{reading.note ? ` · ${reading.note}` : ''}{:else}Nothing committed yet.{/if}
        {#if reading && !isLatest && reading.state === 'committed'}<span class="reading-old"> · An older version. Read only.</span>{/if}
        {#if uncommitted}<span class="reading-old"> · Not committed yet{latest === null ? ': nothing is, so this is the version waiting' : ''}. Nothing changes for anyone until it’s approved.</span>{/if}
        {#if versions.length > 0}
          <div class="versions" role="group" aria-label="Versions">
            {#if older.more}<button type="button" disabled={older.busy} onclick={older.more}>{older.busy ? 'Reading…' : 'Older …'}</button>{/if}
            {#each versions as v (v.seq)}
              <button type="button" aria-pressed={v.seq === reading?.seq} onclick={() => read(v.seq === latest ? undefined : v.seq)}
                title={v.state === 'committed' ? `Committed by ${v.author}` : v.state === 'in_review' ? `In review, by ${v.author}` : 'Your draft'}>
                v{v.seq}{v.state === 'in_review' ? ' · in review' : v.state === 'drafted' ? ' · draft' : ''}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    </div>
    {#if foreign}
      <div class="foreign mt" role="note">
        <span>Read in place from kolab <b>{view.kolab}</b>: its committed versions, with their questions, and nothing it keeps to its own work. Nothing can be changed or asked from here.</span>
        <button type="button" class="btn quiet" onclick={() => app.go(`read/${view.kolab}`)}>All of {view.kolab}</button>
      </div>
    {/if}
    {#if missing}<p class="notice mt" role="alert">There’s no element {missing} in {here}. It may have been removed or renamed in another version.</p>{/if}
    {#if sections.length > 1}
      <nav class="outline" aria-label="Sections of {view.node.title}">
        {#each sections as s (s.id)}<a href={app.href(`${kolab ? `read/${kolab}` : 'node'}/${name}${version ? `@${version}` : ''}#${s.id}`)}>{s.id}</a>{/each}
      </nav>
    {/if}
    {#if nodeQueries.length > 0}
      <div class="flags mt">
        {#each nodeQueries as nq (nq.id)}<QueryBox query={nq} readOnly={foreign} />{/each}
        <More more={olderQueries.more} busy={olderQueries.busy} what="questions on {addr(name)}" />
      </div>
    {/if}
    {#if view.rulings.length > 0}
      <!-- Rulings on the document as a whole: precedent to look up, folded so the document comes first. -->
      <details class="node-rulings">
        <summary>{view.rulings.length === 1 ? '1 ruling' : `${view.rulings.length} rulings`} on {addr(name)} as a whole</summary>
        <div class="flags">{#each view.rulings as r (r.ruling)}<RulingBox ruling={r} />{/each}</div>
      </details>
    {/if}
  </section>

  <ol class="els" aria-label="Elements">
    {#each rows as e (e.id)}
      <ElementRow {name} {path} element={e}
        seq={reading?.seq ?? null} live={isLatest} {writable} focus={focus === `${name}#${e.id}`}
        text={draft.changes[e.id] ?? draft.added.find((a) => a.id === e.id)?.text ?? e.text}
        removed={draft.removed.includes(e.id)} drafted={e.id in draft.changes || draft.added.some((a) => a.id === e.id)}
        before={compared ? compared.get(e.id) ?? '' : undefined}
        editing={editing === e.id} asking={asking === e.id}
        onEdit={() => { editing = e.id; asking = undefined; }} onCancel={() => { editing = undefined; asking = undefined; }}
        onSave={(t) => save(e.id, t)} onRemove={() => remove(e.id)} unlinked={draft.unlinked}
        {foreign} belongs={belongs && committed} {canRule}
        casing={casing === e.id} onCase={() => { casing = casing === e.id ? undefined : e.id; ruling = undefined; asking = undefined; }}
        ruling={ruling === e.id} onRule={() => { ruling = ruling === e.id ? undefined : e.id; casing = undefined; asking = undefined; }}
        onFormDone={() => { casing = undefined; ruling = undefined; }} section={parents.has(e.id) ? level(e.id) : undefined}
        onUnlink={unlink} onAsk={() => { asking = e.id; editing = undefined; }} />
    {:else}
      <li class="empty">{view.node.layer === 'functional' ? 'No requirements yet.' : 'No elements yet.'} {writable ? 'Add the first one below.' : ''}</li>
    {/each}
  </ol>
  {#if writable}
    <div class="edit-row"><button type="button" class="btn" onclick={add}>Add {view.node.layer === 'functional' ? 'a requirement' : 'an element'}</button>
      <button type="button" class="btn quiet" onclick={() => { asking = asking === null ? undefined : null; }}>Ask about {addr(name)}</button>
      {#if canRule}<button type="button" class="btn quiet" onclick={() => { ruling = ruling === null ? undefined : null; }}>Rule on {addr(name)}</button>{/if}</div>
  {/if}
  {#if !writable && whyNot && (isLatest || (uncommitted && latest === null)) && !foreign}<p class="why-not">{whyNot}</p>{/if}
  {#if ruling === null && reading}<DirectRuleForm {name} seq={reading.seq} onDone={() => { ruling = undefined; }} />{/if}
  {#if asking === null}<AskForm {name} seq={reading?.seq} element={undefined} onDone={() => { asking = undefined; }} />{/if}

  {#each view.drafts as d (d.seq)}
    {@const editable = !foreign && view.can_write && !mineInReview && (d.base === undefined || d.base === latest)}
    {#if draft.replaces === d.seq}
      <div class="notice" role="region" aria-label="Your draft {d.seq}">
        <h2><span class="drafted">Editing your draft</span> <Addr text={addr(name, d.seq)} /></h2>
        <p>{d.note ? `It came back: ${d.note}` : 'Not submitted yet.'} Its changes are marked draft above: edit, add or remove, then resubmit. Your edits go in a new version, and {addr(name, d.seq)} is abandoned in its place.</p>
      </div>
    {:else}
      <div class="notice" role="region" aria-label="Your draft {d.seq}">
        <h2><span class="drafted">Your draft</span> <Addr text={addr(name, d.seq)} /></h2>
        <p>{d.note ? `It came back: ${d.note}` : 'Not submitted yet.'} {editable ? 'Edit it and resubmit, resubmit it as it is, or abandon it.' : 'Resubmit it as it is, or abandon it.'}{!editable && d.base !== undefined && d.base !== latest ? ` It was drafted on ${d.base === null ? 'nothing committed' : `v${d.base}`}; v${latest} is committed now, so resubmitting brings it up to date.` : ''}</p>
        <div class="edit-row">
          <button type="button" class="btn quiet" onclick={() => read(d.seq)}>Read it</button>
          <button type="button" class="btn" onclick={() => versionVerb(d.seq, 'abandon', `Abandoned ${addr(name, d.seq)}`)}>Abandon</button>
          {#if editable}<button type="button" class="btn" disabled={changes > 0} title={changes > 0 ? 'Submit or discard the edits you have first' : undefined} onclick={() => revise(d)}>Edit it</button>{/if}
          <button type="button" class="btn primary" onclick={() => versionVerb(d.seq, 'resubmit', `Resubmitted ${addr(name, d.seq)}`)}>Resubmit{editable ? ' as it is' : ''}</button>
        </div>
      </div>
    {/if}
  {/each}

  {#if inReview}
    <ReviewBar {name} layer={view.node.layer} review={inReview} mine={inReview.author === me.actor} reading={reading?.seq} committed={latest}
      {read} onVerdict={verdict} onAbandon={() => versionVerb(inReview.seq, 'abandon', `Abandoned ${addr(name, inReview.seq)}`)} />
  {/if}
  {#if !inReview && changes > 0}
    <div class="draftbar" role="region" aria-label="Draft">
      <span class="what"><span class="drafted">Draft</span> · {changes} change{changes > 1 ? 's' : ''} to {addr(name)}{revising ? `, in place of your ${addr(name, draft.replaces)}` : ''}. Kolab checks its structure, then another writer of the {view.node.layer} layer reviews it. Nothing changes for anyone until it’s approved.</span>
      <button type="button" class="btn quiet" onclick={() => { draft = EMPTY; editing = undefined; }}>{revising ? 'Stop editing' : 'Discard'}</button>
      <button type="button" class="btn primary" onclick={submit}>{revising ? 'Resubmit for review' : 'Submit for review'}</button>
    </div>
  {/if}
{/if}

<style>
  .mt { margin-top: 12px; }
</style>
