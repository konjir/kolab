<script lang="ts">
  import { nobodyCanReview, type Layer, type WebNodeView } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { addr, ago } from '#lib/util.ts';

  /** A version in review: who it waits for, and the verdict, for whoever is asked to give it. */
  let { name, layer, review, mine, reading, committed, read, onVerdict, onAbandon }: {
    name: string; layer: Layer; review: WebNodeView['in_review'][number]; mine: boolean; reading?: number;
    /** The latest committed version, which the page shows unless asked for another. */
    committed: number | null;
    read(v?: number): void; onVerdict(seq: number, v: 'approve' | 'request_changes', note?: string): void; onAbandon(): void;
  } = $props();
  let note = $state('');
  let asking = $state(false);
  // Who can review it now (D65); when nobody else can yet, how to get a reviewer.
  const who = $derived(review.reviewers.join(', '));
  const nobody = $derived(nobodyCanReview(layer));
</script>

<div class="draftbar" role="region" aria-label="In review">
  <span class="what"><span class="drafted">In review</span> · {#if committed !== null && reading === committed && reading !== review.seq}The changes are in <a href={app.href(`node/${name}@${review.seq}`)} onclick={(e) => { e.preventDefault(); read(review.seq); }}>v{review.seq}</a>, submitted by {review.author} {ago(review.at)}. This page shows v{committed}, the committed version. v{review.seq} {who ? `waits for ${who}; nothing changes for anyone until one approves.` : `waits. ${nobody}`}{:else}Version {review.seq} of {addr(name)}, submitted by {review.author} {ago(review.at)}, {who ? `waits for ${who}. Nothing changes for anyone until one approves.` : `waits. ${nobody}`}{/if}</span>
  {#if reading !== review.seq}<button type="button" class="btn quiet" onclick={() => read(review.seq)}>Read v{review.seq}</button>{/if}
  {#if mine}<button type="button" class="btn quiet" onclick={onAbandon}>Abandon</button>{/if}
  {#if review.for_me}
    {#if asking}
      <label class="sr-only" for="changes-note">What must change</label>
      <textarea id="changes-note" bind:value={note} placeholder="What must change, and why?"></textarea>
      <button type="button" class="btn quiet" onclick={() => { asking = false; }}>Cancel</button>
      <button type="button" class="btn primary" disabled={!note.trim()} onclick={() => onVerdict(review.seq, 'request_changes', note)}>Request changes</button>
    {:else}
      <button type="button" class="btn quiet" onclick={() => { asking = true; }}>Request changes</button>
      <button type="button" class="btn primary" onclick={() => onVerdict(review.seq, 'approve')}>Approve</button>
    {/if}
  {/if}
</div>
