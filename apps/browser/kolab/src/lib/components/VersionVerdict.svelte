<script lang="ts">
  import type { WebOutcome, WebVersionReview } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { addr } from '#lib/util.ts';

  /** A version in review, decided from the inbox: approve it, or say what must change. Its address opens it to read first. */
  let { r }: { r: WebVersionReview } = $props();
  let note = $state('');
  const id = $derived(`inbox-note-${r.node}-${r.seq}`);
  const give = (verdict: 'approve' | 'request_changes') => app.act.run(
    () => api<WebOutcome>(`nodes/${encodeURIComponent(r.node)}/versions/${r.seq}/review`, verdict === 'approve' ? { verdict } : { verdict, note }),
    verdict === 'approve' ? `Approved ${r.subject}` : `Changes requested on ${r.subject}. The draft is back with its author.`);
</script>

<div class="qbox">
  <span class="why-not">Version {r.seq} of {addr(r.node)}, by {r.author}{r.product_review ? ': a product review, to check it doesn’t change behavior' : ''}. Its address above opens it, with what it changes. Nothing changes for anyone until it’s approved.</span>
  <label class="why-not" for={id}>What must change, if anything</label>
  <textarea {id} bind:value={note} placeholder="What must change, and why?"></textarea>
  <div class="edit-row">
    <button type="button" class="btn primary" onclick={() => give('approve')}>Approve</button>
    <button type="button" class="btn" disabled={!note.trim()} onclick={() => give('request_changes')}>Request changes</button>
  </div>
</div>
