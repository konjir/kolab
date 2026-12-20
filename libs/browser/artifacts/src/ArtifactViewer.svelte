<!--
  An artifact's version drawn by its kind (docs/plans/konnect-artifacts.md, "Kinds and how they
  render"), the same in the desk's panel, a phone's screen and a public page:

  - a document: the app's markdown (`markdown`), or its text without one; Code shows the text;
  - code: its lines, numbered, scrolling sideways unless wrapped (`wrap`);
  - a page (HTML) and a diagram (Mermaid): the server's sandboxed frame of it, in an
    <iframe sandbox> that never has allow-same-origin, so it runs apart from konnect, with no
    reach to its cookies, storage, page or API; Code shows the source;
  - SVG and images: an <img>, so an SVG's scripts never run; SVG's Code shows the source;
  - a table: its grid, read-only (a team's open table is TableArtifact, which edits it); Code shows its CSV;
  - a PDF and any other file: what it is, and Download.
-->
<script lang="ts">
  import type { Component } from 'svelte';
  import { isText, type ArtifactKind } from '@konjir/artifacts/kinds';
  import { tableFromCsv } from '@konjir/artifacts/table';
  import TableGrid from './TableGrid.svelte';
  import { KIND_GLYPHS, KIND_WORDS, sizeOf } from './format.ts';
  import Glyph from './Glyph.svelte';
  import type { ViewSource } from './source.ts';
  import { textOnce } from './text.ts';

  interface Props {
    source: ViewSource;
    /** Code shows a previewed kind's text (html, svg, mermaid, markdown). */
    mode?: 'preview' | 'code';
    /** Long lines of code wrap, instead of scrolling sideways. */
    wrap?: boolean;
    /** The app's markdown, for a document. */
    markdown?: Component<{ source: string }>;
    /** The text once it is read, for Copy. */
    text?: string;
  }
  let { source, mode = 'preview', wrap = false, markdown, text = $bindable() }: Props = $props();

  /** Lines shown at most: a longer text says so, and offers Download. */
  const MAX_LINES = 5000;
  const FRAME_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads';

  const textual = $derived(isText(source.kind));
  const needsText = $derived(textual && (mode === 'code' || source.kind === 'markdown' || source.kind === 'code' || source.kind === 'table'));
  let problem = $state<string>();
  $effect(() => {
    const s = source;
    if (!needsText) return;
    if (s.text !== undefined) { text = s.text; return; }
    text = undefined;
    problem = undefined;
    let live = true;
    textOnce(s.contentUrl, () => (s.loadText ? s.loadText() : fetch(s.contentUrl).then((r) => {
      if (!r.ok) throw new Error(`the server answered ${r.status}`);
      return r.text();
    }))).then((t) => { if (live) text = t; }, (e: unknown) => { if (live) problem = e instanceof Error ? e.message : String(e); });
    return () => { live = false; };
  });
  const lines = $derived(text === undefined ? [] : text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'));
  const shown = $derived(lines.length > MAX_LINES ? lines.slice(0, MAX_LINES) : lines);
  const showCode = $derived(textual && (mode === 'code' || source.kind === 'code'));
  const table = $derived.by(() => {
    if (source.kind !== 'table' || text === undefined) return undefined;
    try { return tableFromCsv(text); } catch { return undefined; }
  });
</script>

<div class="ka-viewer" data-testid="artifact-viewer" data-kind={source.kind} data-mode={showCode ? 'code' : 'preview'}>
  {#if source.kind === 'table' && !showCode}
    {#if problem}
      <p class="state problem" role="alert">Couldn't read it: {problem}</p>
    {:else if table}
      <TableGrid {table} />
    {:else if text !== undefined}
      <p class="state problem" role="alert">It isn't a table konnect can show: <a href={source.downloadUrl} download>download</a> it.</p>
    {:else}
      <p class="state" role="status">Reading…</p>
    {/if}
  {:else if showCode || (source.kind === 'markdown' && mode === 'preview')}
    {#if problem}
      <p class="state problem" role="alert">Couldn't read it: {problem}</p>
    {:else if text === undefined}
      <p class="state" role="status">Reading…</p>
    {:else if !showCode && markdown}
      {@const Markdown = markdown}
      <div class="doc" data-testid="artifact-text"><Markdown source={text} /></div>
    {:else if !showCode}
      <pre class="doc plain" data-testid="artifact-text">{text}</pre>
    {:else}
      <pre class="code" class:wrap data-testid="artifact-text" data-language={source.language ?? ''}><code>{#each shown as l, i (i)}<span class="l"><span class="n" aria-hidden="true">{i + 1}</span><span class="t">{l}</span></span>
{/each}</code></pre>
      {#if lines.length > MAX_LINES}<p class="state">The first {MAX_LINES.toLocaleString()} of {lines.length.toLocaleString()} lines. <a href={source.downloadUrl} download>Download</a> the rest.</p>{/if}
    {/if}
  {:else if (source.kind === 'html' || source.kind === 'mermaid') && source.frameUrl}
    <iframe class="frame" src={source.frameUrl} title={source.title} sandbox={FRAME_SANDBOX} referrerpolicy="no-referrer" data-testid="artifact-frame"></iframe>
  {:else if source.kind === 'svg' || source.kind === 'image'}
    <div class="picture"><img src={source.contentUrl} alt={source.title} data-testid="artifact-image" /></div>
  {:else}
    <div class="file" data-testid="artifact-file">
      <span class="icon"><Glyph name={KIND_GLYPHS[source.kind]} size={34} /></span>
      <p class="name">{source.fileName ?? source.title}</p>
      <p class="about">{KIND_WORDS[source.kind]} · {sizeOf(source.bytes)}</p>
      <a class="kb fill" href={source.downloadUrl} download={source.fileName ?? ''} data-testid="artifact-download-file">Download</a>
    </div>
  {/if}
</div>

<style>
  .ka-viewer { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: auto; background: var(--surface); }
  .state { margin: 0; padding: 24px; color: var(--ink-muted); text-align: center; }
  .state.problem { color: var(--boundary); }
  .doc { box-sizing: border-box; width: 100%; max-width: 760px; margin: 0 auto; padding: 24px 28px 48px; font-size: var(--fs-md); line-height: 1.6; }
  /* A document, not a message: more room between blocks, and headings in the display face. */
  .doc :global(.md) { gap: 12px; }
  .doc :global(.h) { margin-top: 0.6em; line-height: 1.25; }
  .doc :global(.h:first-child) { margin-top: 0; }
  .doc :global(.h1) { font-family: var(--font-display); font-size: 1.6em; font-weight: 600; letter-spacing: -0.01em; }
  .doc :global(.h2) { font-size: 1.25em; }
  .doc :global(.h3) { font-size: 1.08em; }
  .doc.plain { white-space: pre-wrap; overflow-wrap: anywhere; font-family: inherit; }
  .code { box-sizing: border-box; min-width: 100%; width: max-content; margin: 0; padding: 12px 0 24px; font-family: var(--font-mono, monospace); font-size: var(--fs-sm); line-height: 1.55; tab-size: 2; }
  .code.wrap { width: 100%; }
  .code code { display: block; }
  .l { display: flex; }
  .n { flex: none; width: 3.5em; padding-right: 1em; box-sizing: border-box; text-align: right; color: var(--ink-muted); opacity: 0.7; user-select: none; }
  .t { flex: 1; white-space: pre; padding-right: 16px; }
  .wrap .t { white-space: pre-wrap; overflow-wrap: anywhere; }
  .frame { flex: 1; width: 100%; min-height: 320px; border: 0; background: #fff; }
  .picture { flex: 1; display: flex; align-items: center; justify-content: center; padding: 16px; overflow: auto; touch-action: pinch-zoom; }
  .picture img { max-width: 100%; height: auto; }
  .file { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 32px 16px; text-align: center; }
  .file .icon { display: inline-flex; padding: 14px; border-radius: var(--r-lg); background: var(--accent-soft); color: var(--accent); }
  .file p { margin: 0; }
  .name { font-weight: 700; font-size: var(--fs-lg); overflow-wrap: anywhere; }
  .about { color: var(--ink-muted); margin-bottom: 8px !important; }
</style>
