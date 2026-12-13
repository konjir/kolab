<script lang="ts">
  import type { WebOverview } from '@konjir/types';

  /** A kolab with nothing written yet: where to start, and what there is. */
  let { overview: o }: { overview: WebOverview } = $props();
  const lead = $derived.by(() => {
    const { stale, waiting, reviews } = o.counts;
    const parts = [
      stale ? `${stale} element${stale > 1 ? 's are' : ' is'} stale on your layer` : '',
      waiting ? `${waiting} question${waiting > 1 ? 's wait' : ' waits'} on you` : '',
      reviews ? `${reviews} review${reviews > 1 ? 's wait' : ' waits'} for you` : '',
    ].filter(Boolean);
    const l = !o.nodes.length ? 'Nothing written yet. Start with the spec.' : parts.length ? `${parts.join(', ')}.` : 'Everything holds.';
    return l.charAt(0).toUpperCase() + l.slice(1);
  });
</script>

<section class="summary" aria-label="Summary">
  <p class="summary-lead">{lead}</p>
  {#each o.nodes.filter((n) => n.latest !== null).slice(0, 4) as n (n.name)}<span class="fact">{n.title} <b class="mono">v{n.latest}</b></span>{/each}
  <span class="fact"><b>{o.counts.open}</b> open question{o.counts.open === 1 ? '' : 's'} in total</span>
</section>
