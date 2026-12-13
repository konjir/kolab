<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { WebCase, WebCasesView, WebMarksView, WebOverview, WebQueriesView, WebQuery, WebReviewsView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { kept } from '#lib/kept.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import { addr, parseKj, routeOf } from '#lib/util.ts';
  import CaseBox from './CaseBox.svelte';
  import InboxItem from './InboxItem.svelte';
  import MarkBox from './MarkBox.svelte';
  import More from './More.svelte';
  import Pill from './Pill.svelte';
  import QueryBox from './QueryBox.svelte';
  import VersionVerdict from './VersionVerdict.svelte';
  import WorkReviewItem from './WorkReviewItem.svelte';

  /**
   * Home: what waits on the person, in the kolab and role they work in (Q6, AUT6). Reviews for their
   * verdict, questions their layer owns, marks on their layer, and case files open on it, each with
   * its count, and each settled here.
   */
  let { overview }: { overview: WebOverview } = $props();
  const me = $derived(app.me!);
  const c = $derived(overview.counts);
  const belongs = $derived(me.access.layers.length > 0);
  // Each list holds every layer's: kept to the person's own, read until it holds what the count counts.
  const onMyLayer = (x: { layer: string }) => x.layer === app.me?.layer;
  const reviews = paged<WebReviewsView>(() => 'reviews');
  const queries = kept<WebQueriesView, WebQuery>(() => 'queries?state=open', (p) => p.queries, onMyLayer, () => c.waiting);
  const marks = kept<WebMarksView, WebMarksView['marks'][number]>(() => 'marks', (p) => p.marks, onMyLayer, () => c.stale);
  const cases = kept<WebCasesView, WebCase>(() => 'cases?state=open', (p) => p.cases, onMyLayer, () => (belongs ? c.cases : 0));
  const forMe = $derived(reviews.pages?.flatMap((p) => p.for_me) ?? []);
  const total = $derived(c.reviews + c.waiting + c.stale + c.cases);
  /** Where an address opens in the page, or undefined for text that isn't one. */
  const routeTo = (address: string) => { const a = parseKj(address); return a ? routeOf(a, me.kolab) : undefined; };
</script>

{#snippet section(id: string, title: string, count: number, empty: string, size: number, body: Snippet, more: (() => void) | undefined, busy: boolean, error: string | undefined, reading: boolean)}
  <section aria-labelledby={id} class="inbox-section">
    <h2 class="section-title" {id}>{title} <span class="count-word">{count}</span></h2>
    {#if error}<p class="empty" role="alert">{error}</p>
    {:else if size === 0}<p class="empty">{reading ? 'Reading…' : count === 0 ? empty : `${empty} It was settled since the count was taken.`}</p>
    {:else}<ul class="inbox">{@render body()}</ul>{/if}
    <More {more} {busy} what={title.toLowerCase()} />
  </section>
{/snippet}

{#snippet kind(word: string)}<span class="kind">{word}</span>{/snippet}

{#snippet reviewItems()}
  {#each forMe as r (r.subject)}
    {#if r.kind === 'version'}
      <InboxItem pill={reviewPill} where={r.subject} text={`submitted by ${r.author}${r.product_review ? ', for a product review' : ''}`} at={r.at} href={`node/${r.node}@${r.seq}`} verb="Review"><VersionVerdict {r} /></InboxItem>
    {:else}
      <InboxItem pill={workPill} where={r.subject} text={`${r.title ?? ''} · by ${r.assignee}`} at={r.at} href={`node/${r.binding}#${r.id}`} verb="Review"><ul class="qlist"><WorkReviewItem {r} /></ul></InboxItem>
    {/if}
  {/each}
{/snippet}
{#snippet reviewPill()}{@render kind('review')}{/snippet}
{#snippet workPill()}{@render kind('work')}{/snippet}
{#snippet casePill()}{@render kind('case file')}{/snippet}

{#snippet queryItems()}
  {#each queries.items ?? [] as q (q.id)}
    <InboxItem where={q.address} text={q.question} at={q.at} href={routeTo(q.address)} verb={q.kind === 'note' ? 'Reply' : 'Answer'}>
      {#snippet pill()}{@render kind(q.kind)}{/snippet}
      <QueryBox query={q} />
    </InboxItem>
  {/each}
{/snippet}

{#snippet markItems()}
  {#each marks.items ?? [] as m (m.id)}
    <InboxItem where={addr(m.node, m.seq, m.element)} text={m.because} at={m.at} href={`node/${m.node}${m.element ? `#${m.element}` : ''}`} verb="Settle">
      {#snippet pill()}<Pill tone="stale">{m.reason.replace(/_/g, ' ')}</Pill>{/snippet}
      <MarkBox mark={m} />
    </InboxItem>
  {/each}
{/snippet}

{#snippet caseItems()}
  {#each cases.items ?? [] as x (x.case)}
    <InboxItem pill={casePill} where={x.on} text={x.question ?? 'a case file'} at={x.opened_at ?? undefined} href={routeTo(x.on) ?? 'cases'} verb="Open"><CaseBox c={x} /></InboxItem>
  {/each}
{/snippet}

<section class="summary" aria-label="Summary">
  <h1>{total ? `${total} thing${total === 1 ? '' : 's'} wait${total === 1 ? 's' : ''} on you` : 'Nothing waits on you'}</h1>
  <span class="fact">In {overview.kolab.title || me.kolab}, working as {me.role}: what only your layer can settle, each settled here. Agents do the rest.</span>
</section>
{@render section('in-reviews', 'Reviews for you', c.reviews, 'No version or work package waits for your verdict.', forMe.length, reviewItems, reviews.more, reviews.busy, reviews.error, !reviews.pages)}
{@render section('in-questions', `Questions ${me.role} answers`, c.waiting, 'No question waits on your layer.', queries.items?.length ?? 0, queryItems, undefined, false, queries.error, !queries.items)}
{@render section('in-marks', 'Marks on your layer', c.stale, 'Nothing on your layer is marked: everything it relies on still holds.', marks.items?.length ?? 0, markItems, undefined, false, marks.error, !marks.items)}
{#if belongs}{@render section('in-cases', 'Case files on your layer', c.cases, 'No case file is open on your layer.', cases.items?.length ?? 0, caseItems, undefined, false, cases.error, !cases.items)}{/if}
<p class="why-not">The spec and each binding are in the rail. <button type="button" class="btn quiet" onclick={() => app.go('work')}>See the work board</button></p>
