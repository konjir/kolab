<script lang="ts">
  import type { WebReviewsView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import { ago } from '#lib/util.ts';
  import Linked from './Linked.svelte';
  import More from './More.svelte';
  import Pill from './Pill.svelte';
  import WorkReviewItem from './WorkReviewItem.svelte';

  const read = paged<WebReviewsView>(() => 'reviews');
  const data = $derived(read.pages && {
    for_me: read.pages.flatMap((p) => p.for_me), mine: read.pages.flatMap((p) => p.mine), by_agents: read.pages.flatMap((p) => p.by_agents ?? []),
  });
</script>

{#if read.error}<p class="empty" role="alert">{read.error}</p>
{:else if !data}<p class="empty">Reading the reviews…</p>
{:else}
  <section aria-labelledby="r-mine"><h2 class="section-title" id="r-mine">Waiting for your review</h2>
    {#if data.for_me.length}<ul class="qlist">{#each data.for_me as r (r.subject)}
      {#if r.kind === 'work'}<WorkReviewItem {r} />
      {:else}
        <li class="qitem"><div class="row"><Pill tone="question">in review</Pill>
          <button type="button" class="chip" onclick={() => app.go(`node/${r.node}@${r.seq}`)}>{r.subject}</button>
          <span>by {r.author} · {ago(r.at)}</span>{#if r.product_review}<span class="why-not">product review: check it doesn’t change behavior</span>{/if}</div></li>
      {/if}
    {/each}</ul>{:else}<p class="empty">Nothing waits for your review.</p>{/if}
  </section>
  <section aria-labelledby="r-yours"><h2 class="section-title" id="r-yours">What you submitted</h2>
    {#if data.mine.length}<ul class="qlist">{#each data.mine as r (r.subject)}
      <li class="qitem">
        <div class="row"><Pill tone={r.state === 'committed' ? 'clean' : r.state === 'in_review' ? 'question' : 'boundary'}>{r.state.replace('_', ' ')}</Pill>
          <button type="button" class="chip" onclick={() => app.go(`node/${r.node}@${r.seq}`)}>{r.subject}</button></div>
        {#each r.verdicts.filter((v) => v.state !== 'open' && v.state !== 'withdrawn') as v (v.reviewer)}
          <div class="a"><span class="why-not">{v.reviewer} {v.state === 'approved' ? 'approved' : 'requested changes'}</span>{#if v.note}<br /><Linked text={v.note} />{/if}</div>
        {/each}
      </li>
    {/each}</ul>{:else}<p class="empty">You haven’t submitted anything for review in this kolab.</p>{/if}
  </section>
  <section aria-labelledby="r-agents"><h2 class="section-title" id="r-agents">What your agents reviewed</h2>
    {#if data.by_agents.length}<ul class="qlist">{#each data.by_agents as v (`${v.subject}:${v.reviewer}:${v.at}`)}
      <li class="qitem">
        <div class="row"><Pill tone={v.state === 'approved' ? 'clean' : 'boundary'}>{v.state === 'approved' ? 'approved' : 'changes requested'}</Pill>
          <button type="button" class="chip" onclick={() => app.go(v.seq !== null ? `node/${v.node}@${v.seq}` : `node/${v.node}#${v.element}`)}>{v.subject}</button>
          <span>by {v.reviewer} · {ago(v.at)}</span>{#if v.product_review}<span class="why-not">product review</span>{/if}</div>
        {#if v.note}<div class="a"><Linked text={v.note} /></div>{/if}
      </li>
    {/each}</ul>{:else}<p class="empty">None of your agents has reviewed anything in this kolab.</p>{/if}
  </section>
  <More more={read.more} busy={read.busy} what="reviews" />
{/if}
