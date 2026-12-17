<!--
  A message's files (docs/plans/konnect-uploads.md, "The app"), under its words: images in a grid,
  each opening the lightbox; video and sound that play in place; any other file a chip that
  downloads it. One deleted says "File deleted". Uploaded HTML, SVG and PDF are only ever chips:
  nothing but raster images, video and sound is drawn in the page.

  Anyone can type a link on a line of its own, so a link shows as the message's file only when it
  holds (linkHolds): it is to the installation's own origin, and the upload went with this message
  (`messageId`), or is one of `ownPending`, the reader's own still being sent. Any other is a
  reference (docs/plans/konnect-references.md, "Attachments vs references"): where the app reads
  references (@konjir/browser-items), its card, or a locked chip for one the reader can't open;
  anything else (a relative link, another host's) stays as the words it was. A file's chip offers
  Make an artifact, where the app has artifacts.
-->
<script lang="ts">
  import { linkHolds, shapeOf, sizeOf, type UploadRef } from '@konjir/uploads/links';
  import { ItemRef, maybeItems } from '@konjir/browser-items';
  import { canMakeArtifact, type Upload } from './api.ts';
  import { uploadsHost } from './context.ts';
  import Glyph from './Glyph.svelte';
  import Lightbox from './Lightbox.svelte';
  import { uploadsQuery } from './queries.svelte.ts';

  interface Props {
    refs: UploadRef[];
    /** The message they are in. */
    messageId: string;
    /** The reader's own uploads that this message, a local copy of one being sent, carries. */
    ownPending?: readonly string[];
  }
  let { refs, messageId, ownPending = [] }: Props = $props();
  const host = uploadsHost();
  const items = maybeItems();
  const q = uploadsQuery(() => refs.map((r) => r.id));
  const byId = $derived(new Map((q.data ?? []).map((u) => [u.id, u])));

  type Shown = { ref: UploadRef; u?: Upload; shape: 'image' | 'video' | 'audio' | 'file' | 'gone' | 'reading' | 'words' };
  const shown = $derived<Shown[]>(refs.map((ref) => {
    const u = byId.get(ref.id);
    if (u && linkHolds(ref, u, messageId, ownPending)) return { ref, u, shape: u.deleted ? 'gone' : shapeOf(u.content_type) };
    // Read, and it doesn't hold, or isn't among them (not the reader's to see, or no upload at all): words.
    return { ref, shape: q.isSuccess || u ? 'words' : 'reading' };
  }));
  const images = $derived(shown.filter((s) => s.shape === 'image'));
  const others = $derived(shown.filter((s) => s.shape !== 'image'));
  let lightbox = $state<number | null>(null);
  const url = (u: Upload, download = false) => host.api.contentUrl(u.id, u.file_name, download);
  let making = $state<string>();
  let problem = $state('');
  async function makeArtifact(u: Upload) {
    if (!host.makeArtifact || making) return;
    problem = '';
    making = u.id;
    try { await host.makeArtifact(u); } catch (e) { problem = (e as Error).message; } finally { making = undefined; }
  }
</script>

<div class="ku-files" data-testid="message-uploads">
  {#if images.length}
    <div class="grid" class:one={images.length === 1} data-testid="upload-images">
      {#each images as s, i (s.ref.id)}
        <button type="button" class="tile" aria-label="Open {s.u!.file_name}" onclick={() => { lightbox = i; }} data-testid="upload-image" data-upload={s.ref.id}>
          <img src={url(s.u!)} alt={s.u!.file_name} loading="lazy" />
        </button>
      {/each}
    </div>
  {/if}
  {#each others as s (s.ref.id)}
    {#if s.shape === 'video'}
      <figure class="media" data-testid="upload-video" data-upload={s.ref.id}>
        <!-- svelte-ignore a11y_media_has_caption -->
        <video controls preload="metadata" src={url(s.u!)}></video>
        <figcaption><a href={url(s.u!, true)} download={s.u!.file_name}>{s.u!.file_name}</a> · {sizeOf(s.u!.bytes)}</figcaption>
      </figure>
    {:else if s.shape === 'audio'}
      <figure class="media sound" data-testid="upload-audio" data-upload={s.ref.id}>
        <audio controls preload="metadata" src={url(s.u!)}></audio>
        <figcaption><a href={url(s.u!, true)} download={s.u!.file_name}>{s.u!.file_name}</a> · {sizeOf(s.u!.bytes)}</figcaption>
      </figure>
    {:else if s.shape === 'file'}
      <div class="file">
        <a class="chip" href={url(s.u!, true)} download={s.u!.file_name} data-testid="upload-file" data-upload={s.ref.id}>
          <span class="icon"><Glyph name="file" size={20} /></span>
          <span class="text"><span class="name">{s.u!.file_name}</span><span class="meta">{sizeOf(s.u!.bytes)} · {s.u!.content_type}</span></span>
          <span class="icon plain"><Glyph name="download" /></span>
        </a>
        {#if host.makeArtifact && canMakeArtifact(s.u!)}
          <button type="button" class="act" aria-label="Make an artifact of {s.u!.file_name}" title="Make an artifact" disabled={making === s.u!.id}
            onclick={() => makeArtifact(s.u!)} data-testid="upload-make-artifact"><Glyph name="artifact" size={18} /></button>
        {/if}
      </div>
    {:else if s.shape === 'gone'}
      <div class="chip gone" data-testid="upload-gone" data-upload={s.ref.id}>
        <span class="icon"><Glyph name="gone" size={20} /></span>
        <span class="text"><span class="name">File deleted</span><span class="meta">{s.u!.file_name}</span></span>
      </div>
    {:else if s.shape === 'words'}
      {@const ref = items?.references.parse(s.ref.link)}
      {#snippet words()}<p class="words" data-testid="upload-words" data-upload={s.ref.id}>{s.ref.text}</p>{/snippet}
      {#if ref}<div class="ref" data-testid="upload-reference" data-upload={s.ref.id}><ItemRef {ref} card fallback={words} /></div>{:else}{@render words()}{/if}
    {:else}
      <div class="chip" aria-busy="true" data-upload={s.ref.id}>
        <span class="icon"><Glyph name="file" size={20} /></span>
        <span class="text"><span class="name">{s.ref.name}</span><span class="meta">{q.isError ? `Couldn't read it: ${q.error?.message}` : 'Reading…'}</span></span>
      </div>
    {/if}
  {/each}
</div>

{#if problem}<p class="problem" role="alert">{problem}</p>{/if}

{#if lightbox !== null && images.length}
  <Lightbox uploads={images.map((s) => s.u!)} bind:at={lightbox} />
{/if}

<style>
  .ku-files { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; max-width: 460px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 4px; }
  .grid.one { grid-template-columns: minmax(0, 320px); }
  .tile { display: block; aspect-ratio: 1; padding: 0; overflow: hidden; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-sunken); cursor: zoom-in; }
  .tile:hover { border-color: var(--accent); }
  .tile:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .one .tile { aspect-ratio: auto; max-height: 320px; }
  .tile img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .one .tile img { height: auto; max-height: 320px; object-fit: contain; }
  .media { margin: 0; }
  .media video { display: block; width: 100%; max-height: 360px; border-radius: var(--r-md); background: #000; }
  .media audio { display: block; width: 100%; }
  figcaption { margin-top: 2px; font-size: var(--fs-xs); color: var(--ink-muted); }
  figcaption a { color: inherit; text-decoration: underline; text-decoration-color: var(--line-strong); }
  .chip { display: flex; align-items: center; gap: 10px; box-sizing: border-box; width: 100%; min-height: 56px; padding: 8px 10px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink); text-decoration: none; }
  a.chip:hover { border-color: var(--accent); background: color-mix(in srgb, var(--accent-soft) 55%, var(--surface-raised)); color: var(--ink); }
  a.chip:hover .icon.plain { color: var(--accent); }
  .file { display: flex; align-items: stretch; gap: 4px; }
  .file .chip { flex: 1; min-width: 0; }
  .act { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--tap, 36px); padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink-muted); cursor: pointer; }
  .act:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
  .act:disabled { opacity: 0.5; cursor: progress; }
  .act:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .ref { display: flex; flex-direction: column; align-items: flex-start; }
  .ref :global(.ka-card), .ref :global(.ku-card), .ref :global(.ki-chip.block) { margin-top: 0; }
  .problem { margin: 4px 0 0; color: var(--boundary); font-size: var(--fs-sm); }
  .words { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink); }
  .chip.gone { border-style: dashed; color: var(--ink-muted); }
  .icon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 40px; height: 40px; border-radius: var(--r-md); background: var(--accent-soft); color: var(--accent); }
  .icon.plain { width: auto; background: none; color: var(--ink-muted); }
  .gone .icon { background: var(--surface-sunken); color: var(--ink-muted); }
  .text { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
  .name, .meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-size: var(--fs-md); font-weight: 600; }
  .meta { font-size: var(--fs-xs); color: var(--ink-muted); }
</style>
