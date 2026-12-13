<script lang="ts">
  import type { WebRuling } from '@konjir/types';
  import { recordedLater } from '#lib/cases.ts';
  import { ago } from '#lib/util.ts';
  import AddrChip from './AddrChip.svelte';
  import Linked from './Linked.svelte';
  import ProgressPills from './ProgressPills.svelte';

  /** A ruling beside what it rules on: precedent in its kolab (CASE4), never changed once given. */
  let { ruling: r, showOn }: { ruling: WebRuling; showOn?: boolean } = $props();
</script>

<div class="rulingbox" data-ruling={r.ruling}>
  <div class="head">
    <span class="kind">{r.ref ? `ruling ${r.ref}` : 'ruling'}</span>
    <span>{r.effect === 'change_intent' ? 'Changes the intent' : r.effect === 'keep_intent' ? 'Keeps the intent: find another way to meet it as written' : 'Precedent'}{#if showOn !== false}{' '}· on <AddrChip address={r.on} />{/if}</span>
    {#if r.progress}<ProgressPills progress={r.progress} />{/if}
  </div>
  <blockquote><Linked text={r.text} /></blockquote>
  {#if r.replaces}<div class="why-not">Replaces: {r.replaces}</div>{/if}
  <div class="by">{r.ruled_by} ruled{r.ruled_at ? (recordedLater(r) ? ` on ${r.ruled_at.slice(0, 10)}, recorded ${ago(r.recorded_at!)}` : ` ${ago(r.ruled_at)}`) : ''}{r.case ? ', on a case file' : ', directly'}. It is precedent here: agents are served it, so it isn’t argued again.</div>
</div>
