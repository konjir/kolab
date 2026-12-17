<!--
  A reference to a file on a line of its own (docs/plans/konnect-references.md, "In a message"): a
  card as an artifact's is, never the message's own attachment, so it says what it is and where it
  was sent: an image's thumbnail or the file's glyph, its name, and `1.2 MB · #general · bo · 3d`.
  An image opens the lightbox; any other file its page. Make an artifact, where the app has
  artifacts.
-->
<script lang="ts">
  import { itemsContext, metaOf, type ItemCardProps } from '@konjir/browser-items';
  import { uploadsHost } from './context.ts';
  import Glyph from './Glyph.svelte';
  import UploadOverlay from './UploadOverlay.svelte';

  let { item }: ItemCardProps = $props();
  const host = uploadsHost();
  const items = itemsContext();
  const href = $derived(items.hrefOf(item));
  const image = $derived(item.glyph === 'image');
  let lightbox = $state(false);
  let making = $state(false);
  let problem = $state('');

  function open(e: MouseEvent) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (image) lightbox = true;
    else items.host.go(href);
  }
  async function makeArtifact() {
    if (!host.makeArtifact || making) return;
    problem = '';
    making = true;
    try { await host.makeArtifact({ id: item.id, file_name: item.title }); } catch (e) { problem = (e as Error).message; } finally { making = false; }
  }
</script>

<div class="ku-card" data-testid="upload-card" data-upload={item.id}>
  <a class="main" {href} onclick={open}>
    <span class="kind">{#if item.thumb}<img src={item.thumb} alt="" loading="lazy" />{:else}<Glyph name={image ? 'image' : item.glyph === 'video' ? 'video' : item.glyph === 'audio' ? 'audio' : 'file'} size={22} />{/if}</span>
    <span class="text">
      <span class="title" data-testid="upload-card-title">{item.title}</span>
      <span class="meta">{metaOf(item, host.nameOf)}</span>
    </span>
  </a>
  {#if host.makeArtifact && item.where?.to !== null && !item.pending}
    <button type="button" class="act" aria-label="Make an artifact of {item.title}" title="Make an artifact" disabled={making} onclick={makeArtifact} data-testid="upload-make-artifact"><Glyph name="artifact" size={18} /></button>
  {/if}
</div>
{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
{#if lightbox}<UploadOverlay {item} close={() => { lightbox = false; }} />{/if}

<style>
  .ku-card { display: flex; align-items: stretch; box-sizing: border-box; width: 100%; max-width: 460px; min-height: 64px; margin-top: 6px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink); overflow: hidden; }
  .ku-card:hover { border-color: var(--accent); }
  .main { display: flex; flex: 1; align-items: center; gap: 12px; min-width: 0; padding: 10px; color: inherit; text-decoration: none; }
  .main:hover { background: color-mix(in srgb, var(--accent-soft) 55%, var(--surface-raised)); color: inherit; }
  .main:focus-visible, .act:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .kind { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 40px; height: 40px; overflow: hidden; border-radius: var(--r-md); background: var(--accent-soft); color: var(--accent); }
  .kind img { width: 100%; height: 100%; object-fit: cover; }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .title, .meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title { font-weight: 700; font-size: var(--fs-md); }
  .meta { font-size: var(--fs-xs); color: var(--ink-muted); }
  .act { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--tap, 36px); padding: 0; border: 0; border-left: 1px solid var(--line); background: none; color: var(--ink-muted); cursor: pointer; }
  .act:hover:not(:disabled) { background: var(--accent-soft); color: var(--accent); }
  .act:disabled { opacity: 0.5; cursor: progress; }
  .problem { margin: 4px 0 0; color: var(--boundary); font-size: var(--fs-sm); }
</style>
