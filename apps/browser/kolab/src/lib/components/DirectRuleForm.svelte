<script lang="ts">
  import type { RulingEffect } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { addr } from '#lib/util.ts';

  /** A ruling given directly, with no case file behind it (CASE3, D16), on an element or the whole node. */
  let { name, seq, element, onDone }: { name: string; seq: number; element?: string; onDone(): void } = $props();
  let text = $state('');
  let effect = $state<RulingEffect>();
  let replaces = $state('');
  const id = $derived(`drule-${element ?? name}`);
  const at = $derived(addr(name, seq, element));
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!effect) return;
    const eff = effect;
    if (await app.act.run(() => api('rulings', { node: name, seq, element, text, effect: eff, replaces: replaces.trim() || undefined }),
      eff === 'change_intent' ? 'Ruled: the intent changes. It is marked until a version amends it.' : 'Ruled: the intent stands.')) onDone();
  }
</script>

<form class="qbox case-form" onsubmit={submit} aria-label="Rule directly on {at}">
  <p class="why-not flush">A ruling given directly, with no case file behind it. It supersedes any case file still open on {element ? 'the element' : 'it'}, and is precedent from now on.</p>
  <fieldset>
    <legend>The ruling</legend>
    {#each ['change_intent', 'keep_intent'] as const as s (s)}
      <label class="choice"><input type="radio" name="{id}-effect" checked={effect === s} onchange={() => { effect = s; }} />
        <span>{s === 'change_intent' ? 'Changes the intent: it is marked until a version amends it' : 'Keeps the intent: find another way to meet it as written'}</span></label>
    {/each}
  </fieldset>
  <label for="{id}-text">What it says, as agents will be served it</label>
  <textarea id="{id}-text" required bind:value={text}></textarea>
  <label for="{id}-rep">What it replaces <span class="why-not">optional</span></label>
  <input id="{id}-rep" type="text" bind:value={replaces} />
  <div class="edit-row"><button type="submit" class="btn primary" disabled={!effect || !text.trim()}>Rule</button>
    <button type="button" class="btn quiet" onclick={onDone}>Cancel</button></div>
</form>

<style>
  .flush { margin: 0; }
</style>
