<script lang="ts">
  import type { WebCase } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { lines } from '#lib/cases.ts';

  /** The other side of a case file: a claim and its evidence. */
  let { c, onDone }: { c: WebCase; onDone(): void } = $props();
  let claim = $state('');
  let evidence = $state('');
  const id = $derived(`pos-${c.case}`);
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (await app.act.run(() => api(`cases/${encodeURIComponent(c.case)}/positions`, { claim, evidence: lines(evidence) }), 'Your position is on the case file. A person rules on it now.')) onDone();
  }
</script>

<form class="case-form" onsubmit={submit}>
  <label for="{id}-claim">Your position: the other side</label>
  <textarea id="{id}-claim" required bind:value={claim} placeholder="What you claim, and why the other position is wrong"></textarea>
  <label for="{id}-ev">Evidence, one per line</label>
  <textarea id="{id}-ev" required bind:value={evidence} placeholder="kj: addresses, a commit, a file and line, a test run"></textarea>
  <div class="edit-row"><button type="submit" class="btn primary" disabled={!claim.trim() || !lines(evidence).length}>Take the other side</button>
    <button type="button" class="btn quiet" onclick={onDone}>Cancel</button></div>
</form>
