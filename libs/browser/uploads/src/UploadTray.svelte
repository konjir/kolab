<!--
  The files attached to the message being written (UploadDraft), above the composer's field: each
  a chip with its name, its size, a picture of an image, a bar while it goes up, and a button that
  takes it out (or, if it couldn't go up, tries again).
-->
<script lang="ts">
  import { sizeOf } from '@konjir/uploads/links';
  import type { UploadDraft } from './draft.svelte.ts';
  import Glyph from './Glyph.svelte';

  interface Props { draft: UploadDraft; note?: string }
  let { draft, note }: Props = $props();
</script>

{#if draft.items.length || note}
  <div class="ku-tray" data-testid="upload-tray">
    {#each draft.items as it (it.key)}
      <div class="chip" class:failed={it.state === 'failed'} data-testid="upload-chip" data-state={it.state} title={it.error ?? it.name}>
        <span class="thumb">
          {#if it.preview}<img src={it.preview} alt="" />{:else}<Glyph name="file" />{/if}
        </span>
        <span class="text">
          <span class="name">{it.name}</span>
          <span class="meta">{it.state === 'failed' ? (it.error ?? "Couldn't upload it") : it.state === 'uploading' ? `${Math.round(it.progress * 100)}% of ${sizeOf(it.bytes)}` : sizeOf(it.bytes)}</span>
        </span>
        {#if it.state === 'failed'}
          <button type="button" class="act" aria-label="Try {it.name} again" title="Try again" onclick={() => draft.retry(it.key)} data-testid="upload-retry"><Glyph name="retry" size={16} /></button>
        {/if}
        <button type="button" class="act" aria-label="Remove {it.name}" title="Remove" onclick={() => draft.remove(it.key)} data-testid="upload-remove"><Glyph name="close" size={16} /></button>
        {#if it.state === 'uploading'}
          <span class="bar" role="progressbar" aria-label="Uploading {it.name}" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(it.progress * 100)}><span style:width="{it.progress * 100}%"></span></span>
        {/if}
      </div>
    {/each}
    {#if note}<p class="note" role="status">{note}</p>{/if}
  </div>
{/if}

<style>
  .ku-tray { display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 8px 0; }
  .chip { position: relative; display: flex; align-items: center; gap: 8px; box-sizing: border-box; max-width: 260px; min-width: 0; padding: 6px 4px 6px 6px; overflow: hidden; border: 1px solid var(--line-strong, #ccc); border-radius: var(--r-md, 8px); background: var(--surface-raised, #fff); color: var(--ink); }
  .chip.failed { border-color: var(--boundary); }
  .thumb { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 36px; height: 36px; overflow: hidden; border-radius: 6px; background: var(--accent-soft); color: var(--accent); }
  .thumb img { width: 100%; height: 100%; object-fit: cover; }
  .text { display: flex; flex-direction: column; min-width: 0; }
  .name, .meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-size: 13px; font-weight: 600; }
  .meta { font-size: 12px; color: var(--ink-muted); }
  .failed .meta { color: var(--boundary); }
  .act { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--ink-muted); cursor: pointer; }
  .act:hover { background: var(--accent-soft); color: var(--ink); }
  .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: var(--line); }
  .bar span { display: block; height: 100%; background: var(--accent); transition: width 0.15s; }
  .note { flex-basis: 100%; margin: 0; font-size: 12.5px; color: var(--ink-muted); }
</style>
