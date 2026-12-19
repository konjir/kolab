<!--
  An upload's own page in the app, where its message's link goes (`/<team>/uploads/<id>/<name>`):
  the file, an image drawn and video or sound playing, any other file offered to download; who sent
  it and where, with a way to its message; Make an artifact of it, where the app has artifacts;
  Delete for whoever may. One deleted, or that the person
  can't see, says so.
-->
<script lang="ts">
  import { useQueryClient } from '@tanstack/svelte-query';
  import { shapeOf, sizeOf } from '@konjir/uploads/links';
  import { canMakeArtifact } from './api.ts';
  import { uploadsHost } from './context.ts';
  import Glyph from './Glyph.svelte';
  import { changed, uploadsQuery } from './queries.svelte.ts';

  interface Props { id: string }
  let { id }: Props = $props();
  const host = uploadsHost();
  const qc = useQueryClient();
  const q = uploadsQuery(() => [id]);
  const u = $derived(q.data?.find((x) => x.id === id));
  const shape = $derived(u && !u.deleted ? shapeOf(u.content_type) : undefined);
  const inline = $derived(u ? host.api.contentUrl(u.id, u.file_name) : '');
  const download = $derived(u ? host.api.contentUrl(u.id, u.file_name, true) : '');
  const where = $derived(u ? host.conversationHref?.(u.conversation, u.message_id) : undefined);
  let problem = $state('');

  let making = $state(false);
  async function makeArtifact() {
    if (!u || !host.makeArtifact || making) return;
    problem = '';
    making = true;
    try { await host.makeArtifact(u); } catch (e) { problem = (e as Error).message; } finally { making = false; }
  }

  async function remove() {
    if (!u) return;
    problem = '';
    if (!(await host.ask({ title: `Delete ${u.file_name}?`, message: 'It is deleted for everyone: its message says "File deleted".', yes: 'Delete', destructive: true }))) return;
    try {
      await host.api.remove(u.id);
      await changed(qc, host.team);
    } catch (e) { problem = (e as Error).message; }
  }
</script>

<section class="ku-view" data-testid="upload-view">
  {#if q.isPending}
    <p class="note">Reading…</p>
  {:else if q.isError}
    <p class="note" role="alert">Couldn't read it: {q.error?.message}</p>
  {:else if !u || u.deleted}
    <div class="gone" data-testid="upload-gone">
      <Glyph name="gone" size={32} />
      <h1>File deleted</h1>
      <p class="note">It was deleted, or it's in a conversation you can't read.</p>
    </div>
  {:else}
    <header>
      <span class="title"><h1 data-testid="upload-name">{u.file_name}</h1>
        <span class="meta">{sizeOf(u.bytes)} · {u.content_type} · sent by {host.nameOf(u.uploaded_by)} in {#if where}<a href={where}>{u.conversation}</a>{:else}{u.conversation}{/if}</span></span>
      <a class="button" href={download} download={u.file_name} data-testid="upload-download"><Glyph name="download" />Download</a>
      {#if host.makeArtifact && canMakeArtifact(u)}<button type="button" class="button" onclick={makeArtifact} disabled={making} data-testid="upload-make-artifact"><Glyph name="artifact" />{making ? 'Making…' : 'Make an artifact'}</button>{/if}
      {#if u.can_delete}<button type="button" class="button" onclick={remove} data-testid="upload-delete"><Glyph name="delete" />Delete</button>{/if}
    </header>
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
    <div class="body">
      {#if shape === 'image'}
        <img src={inline} alt={u.file_name} />
      {:else if shape === 'video'}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video controls src={inline}></video>
      {:else if shape === 'audio'}
        <audio controls src={inline}></audio>
      {:else}
        <div class="file"><Glyph name="file" size={40} /><p class="note">konnect doesn't open this kind of file here: download it to open it.</p></div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .ku-view { display: flex; flex-direction: column; gap: 12px; box-sizing: border-box; height: 100%; padding: 16px; overflow: auto; color: var(--ink); }
  header { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .title { display: flex; flex: 1; flex-direction: column; min-width: 0; }
  h1 { margin: 0; overflow-wrap: anywhere; font-size: var(--fs-xl); }
  .meta, .note { font-size: var(--fs-sm); color: var(--ink-muted); }
  .meta a { color: inherit; }
  .button { display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box; height: var(--tap, 36px); padding: 0 14px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink); font: inherit; font-size: var(--fs-sm); font-weight: 600; text-decoration: none; cursor: pointer; }
  .button:hover { border-color: var(--accent); }
  .body { display: flex; flex: 1; align-items: center; justify-content: center; min-height: 0; }
  .body img, .body video { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: var(--r-md); }
  .body audio { width: min(100%, 480px); }
  .file, .gone { display: flex; flex-direction: column; align-items: center; gap: 8px; color: var(--ink-muted); text-align: center; }
  .gone { margin: auto; }
  .gone h1 { color: var(--ink); }
  .problem { margin: 0; color: var(--boundary); font-size: var(--fs-sm); }
</style>
