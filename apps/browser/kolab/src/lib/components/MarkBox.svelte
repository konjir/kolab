<script lang="ts">
  import type { WebMark } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { markVerb, markWord } from '#lib/marks.ts';
  import { addr } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import Diff from './Diff.svelte';
  import Linked from './Linked.svelte';
  import Pill from './Pill.svelte';

  /** A mark beside its element, with what changed and what settles it (LNK6, OVR8). */
  let { mark: m, onRevise }: { mark: WebMark; onRevise?: () => void } = $props();
  const mine = $derived(app.me!.layer === m.layer);
  let amending = $state(false);
  let text = $state('');
  const word = $derived(markWord(m));
  const tone = $derived(word === 'orphaned' || word === 'boundary' ? 'boundary' : 'stale');
  const clear = () => app.act.run(() => markVerb(m.id, 'clear', {}), 'Cleared: it still holds');
  const resolve = (resolution: string, t?: string) => app.act.run(() => markVerb(m.id, 'resolve', { resolution, text: t }), 'Resolved. It is precedent now for the same change elsewhere.');
  const amend = () => { text = m.override?.mine ?? ''; amending = true; };
</script>

<div class="markbox" class:boundary={tone === 'boundary'} data-mark={m.id}>
  <div class="head">
    <Pill {tone}>{word}</Pill>
    {#if m.target}
      <span><Addr text={addr(m.target.node, null, m.target.element)} /> {m.target.after === null ? `is gone in version ${m.target.now}` : `changed in version ${m.target.now}`}. This element was written against version {m.target.pinned}.</span>
    {:else if m.override}
      <span>The parent {m.override.parent_now === null ? 'removed' : 'changed'} <Addr text={m.override.element} />, which this variant overrides.</span>
    {:else}
      <span><Linked text={m.because} /></span>
    {/if}
  </div>
  {#if m.target && m.target.before !== null}<div class="diff"><Diff before={m.target.before} after={m.target.after ?? ''} /></div>{/if}
  {#if m.override}
    <div class="diff">
      <div class="why-not">Parent, then and now</div>
      <Diff before={m.override.parent_before ?? ''} after={m.override.parent_now ?? ''} />
      <div class="why-not says">This variant says</div>
      <span>{m.override.mine ?? '(removed here)'}</span>
    </div>
  {/if}
  <div class="edit-row">
    {#if !mine}
      <span class="why-not">Waiting on the {m.layer} layer to settle it.</span>
    {:else if m.override}
      {#if amending}
        <label class="sr-only" for="amend-{m.id}">Amended text</label>
        <textarea id="amend-{m.id}" bind:value={text}></textarea>
        <button type="button" class="btn primary" disabled={!text.trim()} onclick={() => resolve('amend', text)}>Amend</button>
        <button type="button" class="btn quiet" onclick={() => { amending = false; }}>Cancel</button>
      {:else}
        <button type="button" class="btn" onclick={() => resolve('reaffirm')}>Keep ours</button>
        <button type="button" class="btn" onclick={() => resolve('adopt_parent')}>{m.override.parent_now === null ? 'Drop it' : 'Adopt the parent\'s'}</button>
        <button type="button" class="btn" onclick={amend}>Amend</button>
        <span class="why-not">Your ruling becomes precedent for the same change.</span>
      {/if}
    {:else if m.reason === 'ruled'}
      {#if onRevise}<button type="button" class="btn" onclick={onRevise}>Revise {m.element ?? m.node}</button>{/if}
      <span class="why-not">A ruling changed the intent. Amend {m.element ?? 'it'} to say what the ruling says and commit it: that version settles this. It can’t be cleared by hand.</span>
    {:else if m.reason === 'rebase_failed' || m.reason === 'role_boundary'}
      <span class="why-not">{m.next || 'Answer its question to settle it.'}</span>
    {:else}
      {#if m.target?.after === null}
        <span class="why-not">What it relied on is gone: re-link it, or revise it.</span>
      {:else}
        <button type="button" class="btn" onclick={clear}>Still holds</button>
      {/if}
      {#if onRevise}<button type="button" class="btn" onclick={onRevise}>Revise {m.element}</button>{/if}
      <span class="why-not">Check it against the new text: clear it if it still holds, or revise it.</span>
    {/if}
  </div>
</div>

<style>
  .says { margin-top: 6px; }
</style>
