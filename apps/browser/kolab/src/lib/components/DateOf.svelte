<script lang="ts">
  import type { WorkDate } from '@konjir/types';

  /**
   * A work package's start or finish (WRK9), on the reader's own calendar: an actual date plainly; a
   * forecast muted, with the word "forecast" and what it rests on written after it; no forecast, with the reason.
   */
  let { label, d }: { label: string; d: WorkDate } = $props();
  const day = (at: string) => {
    const t = new Date(at);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  };
</script>

{#if d.kind === 'no_forecast'}<span class="date none">{label}: no forecast ({d.reason})</span>
{:else if d.kind === 'actual'}<span class="date actual">{label} {day(d.at)}</span>
{:else}
  {@const b = d.basis}
  <span class="date forecast">{label} {day(d.at)} <em>forecast</em> <span class="basis">({'size' in b ? `median of ${b.durations} finished ${b.size} in the ${b.from}${b.via ? `, after ${b.via}` : ''}` : `after ${b.via}`})</span></span>
{/if}
