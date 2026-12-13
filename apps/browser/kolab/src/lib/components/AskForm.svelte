<script lang="ts">
  import type { QueryKind } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { addr } from '#lib/util.ts';
  import Addr from './Addr.svelte';

  /** Asks about a node or an element, or leaves a note on it: it goes to the layer that owns it. */
  let { name, seq, element, onDone }: { name: string; seq?: number; element?: string; onDone(): void } = $props();
  let text = $state('');
  let kind = $state<QueryKind>('question');
  const id = $derived(`ask-${element ?? name}`);

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    if (await app.act.run(() => api('queries', { node: name, seq, element, kind, text }), kind === 'note' ? 'Noted. It waits for the layer that owns it.' : 'Asked. It went to the layer that owns the answer.')) onDone();
  }
</script>

<form class="qbox ask-form" onsubmit={submit}>
  <label for={id}>{kind === 'note' ? 'Leave a note on' : 'Ask about'} <Addr text={addr(name, seq, element)} />. It goes to the layer that owns it.</label>
  <div class="seg kind-seg" role="radiogroup" aria-label="Kind">
    {#each ['question', 'note'] as const as k (k)}<button type="button" role="radio" aria-checked={kind === k} onclick={() => { kind = k; }}>{k === 'question' ? 'Question' : 'Note'}</button>{/each}
  </div>
  <textarea id={id} required bind:value={text} {@attach (el) => el.focus()}
    placeholder={kind === 'note' ? 'What are you going ahead with, and why?' : 'What isn’t clear, and what are the options?'}></textarea>
  <div class="edit-row"><button type="submit" class="btn primary" disabled={!text.trim()}>{kind === 'note' ? 'Leave note' : 'Ask'}</button>
    <button type="button" class="btn quiet" onclick={onDone}>Cancel</button></div>
</form>

<style>
  .kind-seg { justify-self: start; }
  textarea { width: 100%; min-height: 84px; resize: vertical; background: var(--surface-sunken); border: 1px solid var(--line-strong); border-radius: var(--r-hair); padding: 8px 10px; line-height: 1.5; box-sizing: border-box; }
</style>
