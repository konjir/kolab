<script lang="ts">
  import type { WebQuery } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { answerQuery, citesOf } from '#lib/marks.ts';
  import { ago } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import Linked from './Linked.svelte';
  import Pill from './Pill.svelte';

  /** A question or a note beside what it is about (Q5), with the answer, or the form to give it. */
  let { query: q, readOnly }: { query: WebQuery; readOnly?: boolean } = $props();
  let answer = $state('');
  let cites = $state('');
  const me = $derived(app.me!);
  const owner = $derived(!readOnly && q.layer === me.layer && me.access.layers.includes(q.layer));
  const settledByMark = $derived(q.mark !== null && q.mark_reason !== 'role_boundary');

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (await app.act.run(() => answerQuery(q.id, answer, citesOf(cites)), 'Answered')) { answer = ''; cites = ''; }
  }
</script>

<div class="qbox" data-query={q.id}>
  <div class="by">
    {#if q.state === 'answered'}<Pill tone="clean">answered</Pill>{:else if q.state === 'withdrawn'}<Pill tone="boundary">withdrawn</Pill>{:else if q.mark_reason === 'role_boundary'}<Pill tone="boundary">boundary</Pill>{:else}<Pill tone="question">{q.kind === 'note' ? 'note' : 'asks'}</Pill>{/if}
    {' '}{q.raised_by ?? 'Kolab'} {q.kind === 'note' ? 'noted' : 'asked'} {ago(q.at)} on <Addr text={q.address} />
    {#if q.state === 'open' && q.handed_off_at}{' '}<Pill tone="boundary">waits on a person</Pill> <span class="why-not">a job handed it over {ago(q.handed_off_at)}</span>{/if}
  </div>
  {#if q.quote}<div class="why-not">“{q.quote}”</div>{/if}
  <blockquote>{#if readOnly}{q.question}{:else}<Linked text={q.question} />{/if}</blockquote>
  {#if q.state === 'answered'}
    <div class="a"><span class="why-not">{q.answered_by} answered</span><br />{#if readOnly || !q.answer}{q.answer}{:else}<Linked text={q.answer} />{/if}
      {#if q.cites?.length}<div class="why-not" aria-label="Cites">Cites {#each q.cites as c, i (c)}<span>{i ? ', ' : ''}{#if c.startsWith('kj:')}<Addr text={c} />{:else}ruling <span class="mono">{c}</span>{/if}</span>{/each}</div>{/if}
    </div>
  {:else if q.state === 'withdrawn'}
    <div class="a"><span class="why-not">Kolab withdrew it</span><br />{q.answer}</div>
  {:else if settledByMark}
    <span class="why-not">{q.mark_reason === 'ruled' ? 'It settles when a version amends the element.' : 'It settles with its mark.'}</span>
  {:else if readOnly}
    <span class="why-not">Open, in its own kolab.</span>
  {:else if owner}
    <form class="ask-form" onsubmit={submit}>
      <label class="why-not" for="ans-{q.id}">{q.kind === 'note' ? 'Reply. A reply to a note marks nothing.' : 'Answer. If it settles intent, amend the spec too, so everyone who depends on it hears.'}</label>
      <textarea id="ans-{q.id}" required bind:value={answer}></textarea>
      <label class="why-not" for="cites-{q.id}">Cites (optional): the committed elements (kj:spec@3#R1) or ruling ids it rests on, separated by spaces.</label>
      <input id="cites-{q.id}" bind:value={cites} />
      <div class="edit-row"><button type="submit" class="btn primary" disabled={!answer.trim()}>{q.kind === 'note' ? 'Reply' : 'Answer'}</button></div>
    </form>
  {:else}
    <span class="why-not">Waiting on the {q.layer} layer.</span>
  {/if}
</div>
