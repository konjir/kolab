<!--
  A message's images, one at a time over the page: the arrows (or the arrow keys) go between them,
  Escape or the close button or a click outside the image closes it. Download, Make an artifact
  (where the app has artifacts) and Delete (for whoever may delete it) are in its bar.
-->
<script lang="ts">
  import { useQueryClient } from '@tanstack/svelte-query';
  import { sizeOf } from '@konjir/uploads/links';
  import { canMakeArtifact, type Upload } from './api.ts';
  import { uploadsHost } from './context.ts';
  import Glyph from './Glyph.svelte';
  import { changed } from './queries.svelte.ts';

  interface Props { uploads: Upload[]; at: number | null }
  let { uploads, at = $bindable() }: Props = $props();
  const host = uploadsHost();
  const qc = useQueryClient();
  const i = $derived(Math.min(Math.max(0, at ?? 0), uploads.length - 1));
  const u = $derived(uploads[i]!);
  let dialog = $state<HTMLDialogElement>();
  let problem = $state('');

  const close = () => { at = null; };
  const go = (d: number) => { at = (i + d + uploads.length) % uploads.length; };

  $effect(() => {
    dialog?.showModal();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && uploads.length > 1) { e.preventDefault(); go(-1); }
      else if (e.key === 'ArrowRight' && uploads.length > 1) { e.preventDefault(); go(1); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  let making = $state(false);
  async function makeArtifact() {
    if (!host.makeArtifact || making) return;
    problem = '';
    making = true;
    try {
      await host.makeArtifact(u);
      close();
    } catch (e) { problem = (e as Error).message; } finally { making = false; }
  }

  async function remove() {
    problem = '';
    if (!(await host.ask({ title: `Delete ${u.file_name}?`, message: 'It is deleted for everyone: its message says "File deleted".', yes: 'Delete', destructive: true }))) return;
    try {
      await host.api.remove(u.id);
      await changed(qc, host.team);
      close();
    } catch (e) { problem = (e as Error).message; }
  }
</script>

<dialog bind:this={dialog} class="ku-lightbox" aria-label={u.file_name} data-testid="upload-lightbox"
  oncancel={(e) => { e.preventDefault(); close(); }}
  onclick={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="bar">
    <span class="title"><span class="name" data-testid="lightbox-name">{u.file_name}</span><span class="meta">{sizeOf(u.bytes)} · {host.nameOf(u.uploaded_by)}{uploads.length > 1 ? ` · ${i + 1} of ${uploads.length}` : ''}</span></span>
    <a class="tool" href={host.api.contentUrl(u.id, u.file_name, true)} download={u.file_name} aria-label="Download" title="Download" data-testid="lightbox-download"><Glyph name="download" size={20} /></a>
    {#if host.makeArtifact && canMakeArtifact(u)}
      <button type="button" class="tool" aria-label="Make an artifact" title="Make an artifact" onclick={makeArtifact} disabled={making} data-testid="lightbox-make-artifact"><Glyph name="artifact" size={20} /></button>
    {/if}
    {#if u.can_delete}
      <button type="button" class="tool" aria-label="Delete" title="Delete" onclick={remove} data-testid="lightbox-delete"><Glyph name="delete" size={20} /></button>
    {/if}
    <button type="button" class="tool" aria-label="Close" title="Close" onclick={close} data-testid="lightbox-close"><Glyph name="close" size={20} /></button>
  </div>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <div class="stage">
    {#if uploads.length > 1}<button type="button" class="tool nav" aria-label="Previous" onclick={() => go(-1)}><Glyph name="prev" size={24} /></button>{/if}
    <img src={host.api.contentUrl(u.id, u.file_name)} alt={u.file_name} data-testid="lightbox-image" />
    {#if uploads.length > 1}<button type="button" class="tool nav" aria-label="Next" onclick={() => go(1)}><Glyph name="next" size={24} /></button>{/if}
  </div>
</dialog>

<style>
  .ku-lightbox { box-sizing: border-box; width: 100vw; max-width: 100vw; height: 100dvh; max-height: 100dvh; margin: 0; padding: 0; border: 0; background: rgba(0, 0, 0, 0.88); color: #fff; }
  .ku-lightbox[open] { display: flex; flex-direction: column; }
  .ku-lightbox::backdrop { background: transparent; }
  .bar { display: flex; align-items: center; gap: 4px; padding: 10px 12px; padding-top: max(10px, env(safe-area-inset-top)); }
  .title { display: flex; flex: 1; flex-direction: column; min-width: 0; }
  .name, .meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-weight: 600; }
  .meta { font-size: var(--fs-xs); color: rgba(255, 255, 255, 0.78); }
  .tool { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 44px; height: 44px; padding: 0; border: 0; border-radius: var(--r-md); background: none; color: inherit; cursor: pointer; }
  .tool:hover { background: rgba(255, 255, 255, 0.14); }
  /* On the dark stage whatever the theme: a light ring. */
  .tool:focus-visible { outline: 2px solid #fef6bf; outline-offset: 2px; }
  .stage { display: flex; flex: 1; align-items: center; justify-content: center; gap: 8px; min-height: 0; padding: 0 8px 16px; }
  .stage img { max-width: calc(100% - 112px); max-height: 100%; object-fit: contain; }
  .problem { margin: 0 12px; color: #ffb4a8; font-size: var(--fs-sm); }
  @media (max-width: 600px) { .stage img { max-width: 100%; } .nav { position: absolute; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); background: rgba(0, 0, 0, 0.5); } .nav:first-child { left: 16px; } .nav:last-child { right: 16px; } }
</style>
