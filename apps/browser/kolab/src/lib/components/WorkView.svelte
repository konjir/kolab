<script lang="ts">
  import type { WebWorkView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import { addr } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import DateOf from './DateOf.svelte';
  import Linked from './Linked.svelte';
  import More from './More.svelte';
  import Pill from './Pill.svelte';

  /**
   * The work board (PLN12, PLN19): each binding's work packages by state, as on an agile board, with
   * which are blocked and why, which are at risk, and who holds each. Agents pull work through MCP or
   * kolab work; the board only shows it.
   */
  type WorkItem = WebWorkView['work'][number];
  type WorkFilter = 'all' | 'ready' | 'blocked' | 'at_risk' | 'mine';
  const STATES: { state: WorkItem['state']; label: string }[] = [
    { state: 'todo', label: 'To do' }, { state: 'in_progress', label: 'In progress' }, { state: 'in_review', label: 'In review' }, { state: 'done', label: 'Done' },
  ];
  const FILTERS: { key: WorkFilter; label: string; test(w: WorkItem): boolean }[] = [
    { key: 'all', label: 'All', test: () => true },
    { key: 'ready', label: 'Ready', test: (w) => w.ready },
    { key: 'blocked', label: 'Blocked', test: (w) => w.blocked.length > 0 && !w.milestone && w.state !== 'done' },
    { key: 'at_risk', label: 'At risk', test: (w) => !!w.at_risk },
    { key: 'mine', label: 'Held by me or my agents', test: (w) => w.yours },
  ];
  const read = paged<WebWorkView>(() => 'work?limit=200');
  let filter = $state<WorkFilter>('all');
  const all = $derived(read.pages?.flatMap((p) => p.work).filter((w) => !w.removed_in) ?? []);
  const shown = $derived(all.filter(FILTERS.find((f) => f.key === filter)!.test));
  const bindings = $derived([...new Set(all.map((w) => w.binding))]);
  const done = $derived(all.filter((w) => w.state === 'done' && !w.milestone).length);
  const real = $derived(all.filter((w) => !w.milestone).length);
</script>

{#if read.error}<p class="empty" role="alert">{read.error}</p>
{:else if !read.pages}<p class="empty">Reading the work…</p>
{:else}
  <section class="summary" aria-label="Summary">
    <h1>Work</h1>
    <span class="fact"><b>{done}</b> of {real} work package{real === 1 ? '' : 's'} done</span>
    <span class="fact"><b>{all.filter((w) => w.ready).length}</b> ready</span>
    <span class="fact"><b>{all.filter(FILTERS[2].test).length}</b> blocked</span>
    <span class="fact"><b>{all.filter((w) => w.at_risk).length}</b> at risk</span>
  </section>
  <div class="seg filters" role="radiogroup" aria-label="Show">
    {#each FILTERS as f (f.key)}<button type="button" role="radio" aria-checked={filter === f.key} onclick={() => { filter = f.key; }}>{f.label}</button>{/each}
  </div>
  {#if !all.length}<p class="empty">No work is planned yet. A work package is a binding element with a work field: plan it in the binding.</p>{/if}
  {#each bindings as b (b)}
    {@const mine = shown.filter((w) => w.binding === b)}
    <section aria-labelledby="wb-{b}">
      <h2 class="section-title" id="wb-{b}"><a href={app.href(`node/${b}`)}>{addr(b)}</a></h2>
      <div class="board">
        {#each STATES as s (s.state)}
          {@const col = mine.filter((w) => w.state === s.state)}
          <section class="column" aria-label="{s.label}, {col.length}">
            <h3>{s.label} <span class="count-word">{col.length}</span></h3>
            <ul>
              {#each col as w (w.work)}
                <li class={['card', w.at_risk && 'risk']}>
                  <a href={app.href(`node/${w.binding}#${w.id}`)} class="card-id">{w.id}</a>
                  <span class="card-text"><Linked text={w.text.split('\n')[0]} /></span>
                  <span class="card-facts">
                    {#if w.milestone}<span class="kind">milestone</span>{/if}
                    {#if w.ready}<Pill tone="clean">ready</Pill>{/if}
                    {#if w.at_risk}<Pill tone="stale">at risk</Pill>{/if}
                    {#if w.approved}<Pill tone="clean">approved, to release</Pill>{/if}
                    {#if w.found_built}<Pill tone="clean">found built</Pill>{/if}
                    {#if w.size}<span>{w.size}</span>{/if}
                    {#if w.assignee}<span>{w.assignee}</span>{/if}
                  </span>
                  {#if w.blocked.length > 0 && !w.milestone && w.state !== 'done'}
                    <span class="blocked">Blocked: {#each w.blocked as bl, i (i)}{i ? ', ' : ''}{#if bl.reason === 'depends_on'}{`${bl.work.split('#')[1]} isn’t done`}{:else}{bl.reason === 'question' ? 'a question on ' : 'a case file on '}<Addr text={bl.on} />{/if}{/each}</span>
                  {/if}
                  {#if w.start && w.finish}<span class="card-dates"><DateOf label="start" d={w.start} /> <DateOf label="finish" d={w.finish} /></span>{/if}
                </li>
              {/each}
            </ul>
          </section>
        {/each}
      </div>
    </section>
  {/each}
  <More more={read.more} busy={read.busy} what="work packages" />
  <p class="why-not">Progress and forecasts per spec element come with W8.7 and W8.8. <button type="button" class="btn quiet" onclick={() => app.go('connect')}>Put a machine to work</button></p>
{/if}
