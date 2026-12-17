<!--
  A public link's page, `/a/<token>` (docs/plans/konnect-artifacts.md, "Public links"), for
  anyone, signed in or not: a fixed banner saying who made it and that it isn't a page of
  konnect's, the version that was published, Download, and "Made with konnect". A link taken
  down (or never made) says only that there is nothing there.
-->
<script lang="ts">
  import type { Component } from 'svelte';
  import { ArtifactHttpError, publicArtifactApi, type PublicArtifact } from './api.ts';
  import ArtifactViewer from './ArtifactViewer.svelte';
  import { KIND_WORDS, sizeOf } from './format.ts';
  import Glyph from './Glyph.svelte';
  import { publicSource } from './source.ts';
  import { PREVIEWED } from '@konjir/artifacts/kinds';

  interface Props {
    token: string;
    markdown?: Component<{ source: string }>;
    /** Where "Made with konnect" leads. */
    home?: string;
    /** The page's title, once known. */
    title?: string;
  }
  let { token, markdown, home = '/', title = $bindable() }: Props = $props();
  const api = $derived(publicArtifactApi(token));
  let a = $state<PublicArtifact>();
  let missing = $state(false);
  let problem = $state('');
  let mode = $state<'preview' | 'code'>('preview');
  $effect(() => {
    const at = api;
    a = undefined; missing = false; problem = '';
    let live = true;
    at.get().then((x) => { if (live) { a = x; title = x.title; } }, (e: unknown) => {
      if (!live) return;
      if (e instanceof ArtifactHttpError && e.status === 404) missing = true;
      else problem = e instanceof Error ? e.message : String(e);
    });
    return () => { live = false; };
  });
  const source = $derived(a ? publicSource(api, a) : undefined);
</script>

<div class="ka-public" data-testid="public-artifact">
  {#if missing}
    <div class="state" data-testid="public-missing"><h1>There's nothing at this link</h1><p>It may have been taken down.</p></div>
  {:else if problem}
    <p class="state ka-problem" role="alert">Couldn't open it: {problem}</p>
  {:else if !a || !source}
    <p class="state" role="status">Opening…</p>
  {:else}
    <p class="banner" data-testid="public-banner">Made by <strong>{a.made_by}</strong> in team <strong>{a.team}</strong>, shared publicly. Not a konnect page.</p>
    <header class="head">
      <h1 data-testid="public-title">{a.title}</h1>
      <span class="about">{KIND_WORDS[a.kind]} · v{a.version.n} · {sizeOf(a.version.bytes)}</span>
      {#if PREVIEWED.includes(a.kind)}
        <span class="switch" role="group" aria-label="Show">
          <button type="button" class="ka-tool" aria-pressed={mode === 'preview'} onclick={() => { mode = 'preview'; }}>Preview</button>
          <button type="button" class="ka-tool" aria-pressed={mode === 'code'} onclick={() => { mode = 'code'; }}>Code</button>
        </span>
      {/if}
      <a class="kb line small" href={source.downloadUrl} download={a.version.file_name ?? ''} data-testid="public-download"><Glyph name="download" size={16} /> Download</a>
    </header>
    <div class="body"><ArtifactViewer {source} {mode} {markdown} /></div>
  {/if}
  <footer class="foot"><a href={home}>Made with konnect</a></footer>
</div>

<style>
  .ka-public { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .banner { flex: none; margin: 0; padding: 8px 16px; background: var(--accent-soft); border-bottom: 1px solid var(--line); font-size: var(--fs-sm); text-align: center; }
  .head { flex: none; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  h1 { flex: 1; min-width: 0; font-family: var(--font-display); font-weight: 600; font-size: var(--fs-xl); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .about { color: var(--ink-muted); font-size: var(--fs-sm); }
  .switch { display: inline-flex; padding: 2px; border: 1px solid var(--line-strong); border-radius: var(--r-md); }
  .head .kb { display: inline-flex; align-items: center; gap: 6px; }
  .body { flex: 1; min-height: 0; display: flex; }
  .state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; margin: 0; padding: 32px 16px; color: var(--ink-muted); text-align: center; }
  .state h1 { flex: none; color: var(--ink); }
  .state p { margin: 0; }
  .foot { flex: none; padding: 10px; border-top: 1px solid var(--line); text-align: center; font-size: var(--fs-sm); }
  .foot a { color: var(--ink-muted); }
</style>
