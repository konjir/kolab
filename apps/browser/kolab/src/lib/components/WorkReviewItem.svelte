<script lang="ts">
  import type { WebWorkOutcome, WebWorkReview } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { ago } from '#lib/util.ts';
  import EvidenceList from './EvidenceList.svelte';
  import Linked from './Linked.svelte';
  import Pill from './Pill.svelte';

  /**
   * A work package In review that waits for the session's verdict (WRK5, PLN16; W5.8): the package, its
   * done-when, its assignee and the evidence this submission brought (earlier rounds folded away), the
   * repository and whether it is confirmed, and Approve or Request changes, as konjir_review work=… gives them.
   */
  let { r }: { r: WebWorkReview } = $props();
  let asking = $state(false);
  let note = $state('');
  const noteId = $derived(`work-note-${r.binding}-${r.id}`);

  /** What a verdict on a work package came to, as Kolab answered it. */
  function workOutcome(o: WebWorkOutcome): string {
    if (o.state === 'done') {
      const c = o.confirmed_repositories;
      return `Approved ${o.work}: it is Done.${c.length ? ` Your approval confirms ${c.join(', ')}.` : ''}`;
    }
    return o.state === 'in_progress' ? `Changes requested on ${o.work}. It is back with ${o.assignee}, In progress, and they are told.`
      : `Changes requested on ${o.work}. Its assignee no longer writes the technical layer, so it is To do, for anyone to pull.`;
  }
  const verdict = (v: 'approve' | 'request_changes') => app.act.run(
    () => api<WebWorkOutcome>(`work/${encodeURIComponent(r.binding)}/${encodeURIComponent(r.id)}/review`, v === 'approve' ? { verdict: v } : { verdict: v, note }),
    v === 'approve' ? `Approved ${r.subject}.` : `Changes requested on ${r.subject}.`, workOutcome);
</script>

<li class="qitem workreview" aria-label="Work package {r.subject}">
  <div class="row"><Pill tone="question">in review</Pill>
    <button type="button" class="chip" onclick={() => app.go(`node/${r.binding}#${r.id}`)}>{r.subject}</button>
    <span>work package by {r.assignee} · submitted {ago(r.at)}</span>
    {#if r.open_marks}<Pill tone="stale">at risk</Pill>{/if}
    {#if r.findings.length}<Pill tone="stale">acceptance failed</Pill>{/if}</div>
  {#if r.missing}<p class="why-not" role="alert">Kolab couldn’t read this package’s details just now. Open it on its binding, or read it with kolab read_work.</p>
  {:else}<div class="q">{#if r.title}<Linked text={r.title} />{:else}{r.title}{/if}</div>{/if}
  <dl class="work-fields">
    <dt>Done when</dt><dd>{#if r.done_when}<Linked text={r.done_when} />{:else}<span class="why-not">Not given: check the work against what it says above.</span>{/if}</dd>
    {#if r.note}<dt>Its note</dt><dd><Linked text={r.note} /></dd>{/if}
    <dt>This submission</dt>
    <dd>{#if r.evidence.length}<EvidenceList items={r.evidence} more={r.evidence_more} />{:else}<span class="why-not">No evidence since it last went In progress.</span>{/if}</dd>
    {#if r.earlier_count}<dt>Earlier rounds</dt><dd>
      <details><summary>{r.earlier_count} item{r.earlier_count > 1 ? 's' : ''} of evidence from before it last went In progress</summary>
        <EvidenceList items={r.earlier} more={r.earlier_count - r.earlier.length} /></details></dd>{/if}
    {#if r.findings.length}<dt>Failed acceptance checks</dt><dd>
      <ul class="evidence">{#each r.findings as f (`${f.evidence}-${f.element}`)}<li>
        <span class="mono">{f.element}</span> · failed in {f.recorded_by}’s test run, {ago(f.at)}</li>{/each}</ul>
      <span class="why-not">Each stays on its record whatever your verdict.</span></dd>{/if}
    <dt>Repository</dt>
    <dd>{#if r.repository}<span class="mono">{r.repository.url}</span> · {r.repository.confirmed ? 'confirmed'
      : 'not confirmed yet: approving confirms it, unless you registered it or built this package'}{:else}<span class="why-not">None named.</span>{/if}</dd>
  </dl>
  <p class="why-not">
    {r.open_marks ? `${r.open_marks === 1 ? 'An open mark says' : `${r.open_marks} open marks say`} something it serves or relies on changed since its work began: check it against the latest. ` : ''}
    Evidence is {r.assignee}’s claim. Check it against the done-when in the repository before approving.
  </p>
  <div class="edit-row">
    {#if asking}
      <label class="sr-only" for={noteId}>What must change</label>
      <textarea id={noteId} bind:value={note} placeholder="What must change, and why?"></textarea>
      <button type="button" class="btn quiet" onclick={() => { asking = false; }}>Cancel</button>
      <button type="button" class="btn primary" disabled={!note.trim()} onclick={() => verdict('request_changes')}>Request changes</button>
    {:else}
      <button type="button" class="btn quiet" onclick={() => { asking = true; }}>Request changes</button>
      <button type="button" class="btn primary" onclick={() => verdict('approve')}>Approve</button>
    {/if}
  </div>
</li>
