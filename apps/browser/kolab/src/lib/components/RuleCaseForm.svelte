<script lang="ts">
  import type { PositionVerdict, WebCase } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { sideWord } from '#lib/util.ts';

  /** A ruling on a case file (D51): it sustains exactly one of the two positions, and overrules the other. */
  let { c }: { c: WebCase } = $props();
  let sustain = $state<string>();
  let text = $state('');
  let replaces = $state('');
  const id = $derived(`rule-${c.case}`);
  const sustained = $derived(c.positions.find((p) => p.position === sustain));
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!sustain) return;
    const verdicts: Record<string, PositionVerdict> = Object.fromEntries(c.positions.map((p) => [p.position, p.position === sustain ? 'sustained' : 'overruled']));
    await app.act.run(() => api(`cases/${encodeURIComponent(c.case)}/rule`, { text, verdicts, replaces: replaces.trim() || undefined }),
      sustained?.seeks === 'change_intent' ? `Ruled: the intent changes. ${c.on.replace(/@\d+/, '')} is marked until a version amends it.` : 'Ruled: the intent stands.');
  }
</script>

<form class="case-form" onsubmit={submit} aria-label="Rule on the case file on {c.on}">
  <fieldset>
    <legend>Rule: sustain one position, which overrules the other</legend>
    {#each c.positions as p (p.position)}
      <label class="choice">
        <input type="radio" name={id} value={p.position} checked={sustain === p.position} onchange={() => { sustain = p.position; }} />
        <span>Sustain {p.actor}’s: {sideWord(p.seeks)}</span>
      </label>
    {/each}
  </fieldset>
  <label for="{id}-text">The ruling, as agents will be served it</label>
  <textarea id="{id}-text" required bind:value={text}></textarea>
  <label for="{id}-rep">What it replaces <span class="why-not">optional</span></label>
  <input id="{id}-rep" type="text" bind:value={replaces} />
  <div class="edit-row"><button type="submit" class="btn primary" disabled={!sustain || !text.trim()}>Rule</button>
    <span class="why-not">{sustained ? (sustained.seeks === 'change_intent' ? 'It changes the intent: the element is marked, with a question to its layer, until a version amends it.' : 'It keeps the intent: whoever couldn’t meet it finds another way.') : 'A ruling never changes once given; a later one says what it replaces.'}</span></div>
</form>
