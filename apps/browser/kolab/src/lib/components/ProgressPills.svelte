<script lang="ts">
  import type { BindingProgress, Progress, ProgressValue } from '@konjir/types';
  import Pill, { type Tone } from './Pill.svelte';

  /**
   * Progress (WRK8), as Kolab computed it when it was read: one pill, or one per binding, naming it
   * (a spec element's, a ruling's), each saying so when work it counts is at risk (WRK6).
   */
  let { progress }: { progress: Progress | BindingProgress[] } = $props();
  const WORD: Record<ProgressValue, string> = { done: 'Done', in_progress: 'In progress', todo: 'To do', no_work: 'No work', not_served: 'Not served' };
  const TONE: Record<ProgressValue, Tone> = { done: 'clean', in_progress: 'stale', todo: 'question', no_work: 'boundary', not_served: 'boundary' };
  const all = $derived((Array.isArray(progress) ? progress : [progress]) as (Progress & { binding?: string })[]);
</script>

<span class="progress" title="Progress, computed as it was read">
  {#each all as p (p.binding ?? '')}
    <Pill tone={p.at_risk ? 'stale' : TONE[p.progress]}>{p.binding ? `${p.binding}: ` : ''}{WORD[p.progress]}{p.at_risk ? ', at risk' : ''}</Pill>
  {/each}
</span>
