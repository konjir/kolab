<script lang="ts">
  import type { WebWorkState, WorkFields } from '@konjir/types';
  import { addr } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import Linked from './Linked.svelte';
  import Pill from './Pill.svelte';

  /**
   * A work package's fields (PLN1, D98), read only, with where it stands (PLN12, W5.1b): its state,
   * who holds it and until when its lease runs, and why it is blocked (PLN19). They are written
   * through konjir_draft; agents pull and release work through MCP.
   */
  let { work, state, name }: { work: WorkFields; state?: WebWorkState; name: string } = $props();
  const STATE_LABEL: Record<WebWorkState['state'], string> = { todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done' };
  const facts = $derived([
    work.milestone ? (work.target_date ? `Milestone, due ${work.target_date}` : 'Milestone') : '',
    work.size ? `Size ${work.size}` : '',
    work.repo ? `In ${work.repo}` : '',
    work.release ? 'Done once released' : '',
  ].filter(Boolean));
  const held = $derived(!state ? '' : state.state === 'in_progress' && state.assignee
    ? ` · ${state.assignee}${state.lease_until ? `, lease until ${new Date(state.lease_until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`
    : state.assignee && state.state !== 'todo' ? ` · ${state.assignee}` : '');
</script>

<dl class="work" aria-label="Work package">
  {#if state}
    <div class="work-state">
      <dt>State</dt>
      <dd><Pill tone={state.state === 'done' ? 'clean' : state.blocked.length && !state.milestone ? 'question' : 'stale'}>{STATE_LABEL[state.state]}</Pill>{#if state.approved}{' '}<Pill tone="clean">Approved, waiting for its release</Pill>{/if}{#if state.at_risk}{' '}<Pill tone="stale">At risk</Pill>{/if}{held}
        {#if state.blocked.length > 0 && !state.milestone}<span class="blocked"> · Blocked by {#each state.blocked as b, i (i)}<span>{i ? ', ' : ''}{#if b.reason === 'depends_on'}{`${b.work.replace(`kj:${name}#`, '')} (${STATE_LABEL[b.state]})`}{:else}{b.reason === 'question' ? 'an open question on ' : 'an open case file on '}<Addr text={b.on} />{/if}</span>{/each}</span>{/if}</dd>
    </div>
  {/if}
  {#if facts.length > 0}<div><dt class="sr-only">Kind</dt><dd>{facts.join(' · ')}</dd></div>{/if}
  {#if work.done_when}<div><dt>Done when</dt><dd><Linked text={work.done_when} /></dd></div>{/if}
  {#if work.depends_on?.length}<div><dt>{work.milestone ? 'Members' : 'Depends on'}</dt><dd>{#each work.depends_on as d (d)}<code title={addr(name, null, d)}>{d}</code>{/each}</dd></div>{/if}
</dl>
