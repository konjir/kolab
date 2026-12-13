<script lang="ts">
  import type { WebElement, WebLink, WebQueriesView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { markWord } from '#lib/marks.ts';
  import { more as readMore } from '#lib/reads.svelte.ts';
  import { addr } from '#lib/util.ts';
  import AskForm from './AskForm.svelte';
  import CaseBox from './CaseBox.svelte';
  import Diff from './Diff.svelte';
  import DirectRuleForm from './DirectRuleForm.svelte';
  import Linked from './Linked.svelte';
  import MarkBox from './MarkBox.svelte';
  import More from './More.svelte';
  import OpenCaseForm from './OpenCaseForm.svelte';
  import Pill from './Pill.svelte';
  import ProgressPills from './ProgressPills.svelte';
  import QueryBox from './QueryBox.svelte';
  import RulingBox from './RulingBox.svelte';
  import RulingLinked from './RulingLinked.svelte';
  import WorkFields from './WorkFields.svelte';

  interface Props {
    /** The node's API path: an element's older questions are read from it a page at a time. */
    path: string;
    name: string; element: WebElement;
    seq: number | null; live: boolean; writable: boolean; focus: boolean;
    text: string; removed: boolean; drafted: boolean; before?: string; editing: boolean; asking: boolean;
    onEdit(): void; onCancel(): void; onSave(text: string): void; onRemove(): void; onAsk(): void;
    /** Links dropped in the draft (konjir_draft's unlink), and toggling one. */
    unlinked: string[]; onUnlink(edge: string): void;
    /** Read in place from another kolab: nothing to do but read. */
    foreign: boolean;
    /** The person may open a case file here (D49), or rule directly (D51); and whether either form is open. */
    belongs: boolean; canRule: boolean; casing: boolean; ruling: boolean;
    onCase(): void; onRule(): void; onFormDone(): void;
    /** The element heads a section: its text reads as a heading of this level. */
    section?: number;
  }
  let p: Props = $props();
  const e = $derived(p.element);
  let value = $state('');
  $effect(() => { if (p.editing) value = p.text; });
  const olderQueries = readMore<WebQueriesView>(() => `${p.path}/queries?element=${encodeURIComponent(p.element.id)}`, () => p.element.queries_next);
  const queries = $derived([...e.queries, ...olderQueries.pages.flatMap((pg) => pg.queries)]);
  const open = $derived(queries.filter((q) => q.state === 'open'));

  /** Copies an address, and says so. */
  function copy(text: string) {
    const done = () => app.say(`Copied ${text}`);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, done); else done();
  }
</script>

{#snippet chip(l: WebLink, side: 'target' | 'source')}
  {@const end = l[side]}
  {@const n = end.node}
  {@const el = end.element}
  <button type="button" class="chip" class:stale={!!l.mark} onclick={() => app.go(`node/${n}${el ? `#${el}` : ''}`)}
    title={side === 'target' ? `Pinned to ${addr(n, end.seq, el)}${l.target.latest && l.target.latest !== end.seq ? `; now at v${l.target.latest}` : ''}` : addr(n, end.seq, el)}>
    {n === p.name ? '' : `${n}`}{el ? `${n === p.name ? '' : '#'}${el}` : ''}{#if side === 'target'}{' '}<span aria-hidden="true">@</span>{end.seq}{/if}
  </button>
{/snippet}

{#snippet words()}
  {#if p.before !== undefined && p.before !== p.text}<Diff before={p.before} after={p.text} />
  <!-- Another kolab's text names its own nodes, not this one's: it stays as written. -->
  {:else if p.foreign}{p.text}{:else if p.belongs}<RulingLinked text={p.text} />{:else}<Linked text={p.text} />{/if}
{/snippet}

<li class="el" class:target={p.focus} id="el-{p.name}#{e.id}">
  <div class="id">
    <button type="button" title="Copy {e.address}" onclick={() => copy(e.address)}>{e.id}</button>
    {#if p.drafted || p.removed}<div class="drafted">{p.removed ? 'removed' : 'draft'}</div>{/if}
  </div>
  <div class="text">
    {#if p.editing}
      <label class="why-not" for="ed-{e.id}">Edit {e.id}</label>
      <textarea id="ed-{e.id}" bind:value {@attach (t) => t.focus()}></textarea>
      <div class="edit-row">
        <button type="button" class="btn primary" onclick={() => p.onSave(value)}>Keep in draft</button>
        <button type="button" class="btn quiet" onclick={p.onCancel}>Cancel</button>
        <button type="button" class="btn quiet" onclick={p.onRemove}>Remove {e.id}</button>
      </div>
    {:else if p.section}
      <p class="section-head" class:struck={p.removed} role="heading" aria-level={p.section}>{@render words()}</p>
    {:else}
      <p class:struck={p.removed}>{@render words()}</p>
    {/if}
    {#if e.work || e.work_state}<WorkFields work={e.work ?? {}} state={e.work_state} name={p.name} />{/if}
    {#if e.progress}<div class="links">progress <ProgressPills progress={e.progress} /></div>{/if}
    {#if e.relies_on.length > 0}
      <div class="links">relies on {#each e.relies_on as l (l.edge)}
        <span class:struck={p.unlinked.includes(l.edge)}>
          {@render chip(l, 'target')}
          {#if p.writable}<button type="button" class="btn quiet unlink"
            aria-label="{p.unlinked.includes(l.edge) ? 'Keep' : 'Remove'} the link to {addr(l.target.node, null, l.target.element)}"
            onclick={() => p.onUnlink(l.edge)}>{p.unlinked.includes(l.edge) ? 'keep' : 'unlink'}</button>{/if}
        </span>
      {/each}</div>
    {/if}
    {#if e.relied_on_by.length > 0}<div class="links">relied on by {#each e.relied_on_by as l (l.edge)}{@render chip(l, 'source')}{/each}</div>{/if}
  </div>
  {#if !p.editing}
    <div class="acts">
      {#if e.marks[0]}<Pill tone={markWord(e.marks[0]) === 'orphaned' ? 'boundary' : 'stale'}>{markWord(e.marks[0])}</Pill>{:else if e.relies_on.length}<Pill tone="clean">holds</Pill>{/if}
      {#if open.length > 0}<Pill tone="question">asks</Pill>{/if}{#if e.cases.length > 0}<Pill tone="boundary">disputed</Pill>{/if}
      {#if p.writable && !p.removed}<button type="button" class="btn quiet" aria-label="Edit {e.id}" onclick={p.onEdit}>Edit</button>{/if}
      {#if p.seq !== null && !p.foreign}<button type="button" class="btn quiet" aria-label="Ask about {e.id}" onclick={p.onAsk}>Ask</button>{/if}
      {#if p.seq !== null && p.belongs && !p.drafted}<button type="button" class="btn quiet" aria-label="Dispute {e.id}" onclick={p.onCase} title="Open a case file: a disagreement about this element that you couldn’t settle">Dispute</button>{/if}
      {#if p.seq !== null && p.canRule && !p.drafted}<button type="button" class="btn quiet" aria-label="Rule on {e.id}" onclick={p.onRule} title="Rule on this element directly, with no case file behind it">Rule</button>{/if}
    </div>
  {/if}
  {#if e.marks.length > 0 || queries.length > 0 || e.cases.length > 0 || e.rulings.length > 0 || p.asking || p.casing || p.ruling}
    <div class="flags">
      {#each e.marks as m (m.id)}<MarkBox mark={m} onRevise={p.writable ? p.onEdit : undefined} />{/each}
      {#each e.cases as c (c.case)}<CaseBox {c} />{/each}
      {#each e.rulings as r (r.ruling)}<RulingBox ruling={r} showOn={r.seq !== p.seq} />{/each}
      {#each queries as q (q.id)}<QueryBox query={q} readOnly={p.foreign} />{/each}
      <More more={olderQueries.more} busy={olderQueries.busy} what="questions on {e.id}" />
      {#if p.asking}<AskForm name={p.name} seq={p.seq ?? undefined} element={e.id} onDone={p.onCancel} />{/if}
      {#if p.casing && p.seq !== null}<OpenCaseForm name={p.name} seq={p.seq} element={e.id} onDone={p.onFormDone} />{/if}
      {#if p.ruling && p.seq !== null}<DirectRuleForm name={p.name} seq={p.seq} element={e.id} onDone={p.onFormDone} />{/if}
    </div>
  {/if}
</li>

<style>
  .struck { text-decoration: line-through; }
  .unlink { --kb-h: 24px; font-size: 12px; }
</style>
