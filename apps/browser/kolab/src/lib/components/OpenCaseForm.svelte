<script lang="ts">
  import { untrack } from 'svelte';
  import type { RulingEffect } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { lines } from '#lib/cases.ts';
  import { addr } from '#lib/util.ts';

  /** Opens a case file on an element (CASE1, CASE5): the question in dispute and the opener's position. */
  let { name, seq, element, onDone }: { name: string; seq: number; element: string; onDone(): void } = $props();
  let question = $state('');
  let claim = $state('');
  let evidence = $state(untrack(() => addr(name, seq, element)));
  let seeks = $state<RulingEffect>('change_intent');
  const id = $derived(`case-${element}`);
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (await app.act.run(() => api('cases', { node: name, seq, element, question, claim, evidence: lines(evidence), seeks }),
      'Case file opened. It waits for the other side, then a person rules. Nothing is blocked meanwhile.')) onDone();
  }
</script>

<form class="qbox case-form" onsubmit={submit} aria-label="Open a case file on {addr(name, seq, element)}">
  <p class="why-not flush">A case file is for a disagreement the two sides couldn’t settle. Most things need an answer, not a ruling: ask first.</p>
  <label for="{id}-q">The question in dispute</label>
  <textarea id="{id}-q" required bind:value={question}></textarea>
  <fieldset>
    <legend>Your position seeks to</legend>
    {#each ['change_intent', 'keep_intent'] as const as s (s)}
      <label class="choice"><input type="radio" name="{id}-side" checked={seeks === s} onchange={() => { seeks = s; }} />
        <span>{s === 'change_intent' ? 'Change the intent: it can’t be met as written' : 'Keep the intent as written'}</span></label>
    {/each}
  </fieldset>
  <label for="{id}-claim">Your claim</label>
  <textarea id="{id}-claim" required bind:value={claim}></textarea>
  <label for="{id}-ev">Evidence, one per line</label>
  <textarea id="{id}-ev" required bind:value={evidence}></textarea>
  <div class="edit-row"><button type="submit" class="btn primary" disabled={!question.trim() || !claim.trim() || !lines(evidence).length}>Open case file</button>
    <button type="button" class="btn quiet" onclick={onDone}>Cancel</button></div>
</form>

<style>
  .flush { margin: 0; }
</style>
