<script lang="ts" module>
  import type { WebOutcome, WebVersion } from '@konjir/types';

  /**
   * A submission's outcome, on its node; `gone` once it left review without committing or coming
   * back; `from`, the version submitted, when it was folded onto a newer version as `seq`.
   */
  export type Outcome = WebOutcome & { node: string; gone?: boolean; seen?: boolean; from?: number };

  /** What became of a version the notice said was in review, from the version as the page now reads it. */
  export function settled(o: Outcome, now: WebVersion | undefined): Outcome {
    const left = { ...o, in_review: false, stale: false, abandoned: false, cascade_queued: false, reviewers: [] };
    if (now?.state === 'committed') return { ...left, ok: true, committed: true, unreviewed: false, note: null };
    if (now?.state === 'drafted') return { ...left, ok: false, committed: false, note: now.note };
    return { ...left, ok: false, committed: false, note: null, gone: true };
  }
</script>

<script lang="ts">
  import { nobodyCanReview, type Layer } from '@konjir/types';
  import { addr } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import Pill, { type Tone } from './Pill.svelte';

  let { outcome: o, layer, onDismiss }: { outcome: Outcome; layer: Layer; onDismiss(): void } = $props();
  const [tone, word]: [Tone, string] = $derived(o.committed ? ['clean', 'committed'] : o.in_review ? ['question', 'in review'] : o.gone ? ['boundary', 'closed']
    : o.stale ? ['boundary', 'stale'] : o.abandoned ? ['boundary', 'rejected'] : ['boundary', 'changes requested']);
  const at = $derived(addr(o.node, o.seq));
</script>

<section class="notice" role="status">
  <h2><Pill {tone}>{word}</Pill>
    {#if o.committed}Committed <Addr text={at} />{:else if o.in_review}Submitted <Addr text={at} /> for review{:else if o.gone}<Addr text={at} /> is no longer in review{:else if o.stale}<Addr text={at} /> was overtaken{:else if o.abandoned}Didn’t pass the structural checks{:else}Not approved{/if}
  </h2>
  <p>
    {o.from !== undefined && !o.gone ? `Your ${addr(o.node, o.from)} was folded onto the node’s newer version, as v${o.seq}. ` : ''}
    {o.committed ? (o.unreviewed ? 'No one else holds Write on this layer, so Kolab’s structural checks alone committed it.' : 'Approved.') + (o.cascade_queued ? ' Its cascade waits behind an earlier one of this node.' : ' Whatever relied on what changed is marked stale.')
      : o.in_review ? (o.reviewers.length
        ? `Structural checks passed. ${o.reviewers.join(', ')} ${o.reviewers.length > 1 ? 'have each' : 'has'} been asked to review it. Until one approves, nothing downstream changes.`
        : `Structural checks passed. ${nobodyCanReview(layer)} Until then, nothing downstream changes.`)
      : o.stale ? 'Someone else committed to it after this was drafted. Nothing was wrong with your edits: they are still here, on the new version.'
      : o.gone ? 'It was abandoned or rejected. Nothing changed for anyone.'
      : o.note ?? ''}
    {o.abandoned && o.note ? ` ${o.note} Your edits are still here: fix them and submit again.` : ''}
  </p>
  <button type="button" class="btn quiet close" onclick={onDismiss}>Dismiss</button>
</section>
