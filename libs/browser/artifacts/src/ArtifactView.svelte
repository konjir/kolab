<!--
  One artifact, open (docs/plans/konnect-artifacts.md, "Desk" and "Phone"): in the desk's panel
  (`layout` 'panel') or on its own page (a phone's screen, or a new tab: 'screen').

  The header: the title; the version switcher (‹ v3 of 3 ›, and every version with who made it and
  when); Preview / Code for the kinds whose preview isn't their text; Wrap for code; Copy for text;
  Download; Share, a popover with the public link's switch, the link, Copy link, and the system's
  share sheet where there is one; Full screen and ✕ in the panel; and ⋯: Copy as new, Upload a new
  version, Who can edit, Open in new tab, and Delete. On a phone, and in a panel narrower than
  520px, Copy and Download move into ⋯. With only one version, there's no switcher.
  What the person may not do (can_edit, can_manage) is not offered.
-->
<script lang="ts">
  import { PREVIEWED, isText } from '@konjir/artifacts/kinds';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { ArtifactHttpError, type Artifact, type Edit } from './api.ts';
  import ArtifactViewer from './ArtifactViewer.svelte';
  import TableArtifact from './TableArtifact.svelte';
  import { artifactsHost } from './context.ts';
  import { KIND_GLYPHS, KIND_WORDS, ago, sizeOf } from './format.ts';
  import Glyph from './Glyph.svelte';
  import Menu from './Menu.svelte';
  import { artifactQuery, changed } from './queries.svelte.ts';
  import { teamSource } from './source.ts';
  import { textOnce } from './text.ts';

  interface Props {
    id: string;
    /** The version shown; null, the latest. */
    version: number | null;
    layout?: 'panel' | 'screen';
    /** The panel fills the window, the conversation hidden. */
    full?: boolean;
    /** Shows another version (null, the latest): the app puts it in the address. */
    onVersion: (version: number | null) => void;
    /** Closes the panel. */
    onClose?: () => void;
    /** It was deleted here: the app closes it. */
    onDeleted: () => void;
    /** The title, for the app's own bar (a phone's screen). */
    title?: string;
  }
  let { id, version, layout = 'panel', full = $bindable(false), onVersion, onClose, onDeleted, title = $bindable() }: Props = $props();
  const host = artifactsHost();
  const qc = useQueryClient();
  const q = artifactQuery(() => ({ id, version }));
  const a = $derived(q.data);
  $effect(() => { title = a?.title; });
  const gone = $derived(q.error instanceof ArtifactHttpError && q.error.missing);
  const panel = $derived(layout === 'panel');

  let mode = $state<'preview' | 'code'>('preview');
  let wrap = $state(false);
  let text = $state<string>();
  let busy = $state('');
  let problem = $state('');
  let note = $state('');
  let shareOpen = $state(false);
  let upload = $state<HTMLInputElement>();
  // Another artifact: its preview, from the start.
  let shownId = '';
  $effect(() => { if (id !== shownId) { shownId = id; mode = 'preview'; problem = ''; note = ''; } });

  const n = $derived(a?.version.n ?? 0);
  const latest = $derived(a?.latest_version ?? 0);
  const previewed = $derived(!!a && PREVIEWED.includes(a.kind));
  const textual = $derived(!!a && isText(a.kind));
  const source = $derived(a ? teamSource(host.api, a) : undefined);
  const versions = $derived(a?.versions?.toReversed() ?? []);
  const EDIT_CHOICES: readonly (readonly [Edit, string])[] = [['maker', 'Only the maker'], ['members', 'Anyone in this conversation']];
  const go = (v: number) => onVersion(v >= latest ? null : v);

  async function run(what: string, f: () => Promise<unknown>) {
    busy = what; problem = ''; note = '';
    try { await f(); } catch (e) { problem = e instanceof Error ? e.message : String(e); } finally { busy = ''; }
  }
  const textNow = async (x: Artifact) => text ?? textOnce(host.api.contentUrl(x.id, x.version.n), () => host.api.text(x.id, x.version.n));
  const copyText = (x: Artifact) => run('copy', async () => { await navigator.clipboard.writeText(await textNow(x)); note = 'Copied.'; });
  const copyLink = (url: string) => run('copy-link', async () => { await navigator.clipboard.writeText(url); note = 'Link copied.'; });
  const share = (x: Artifact, on: boolean, v?: number) => run('share', async () => {
    const next = await host.api.share(x.id, on ? { public: true, version: v ?? x.version.n } : { public: false });
    await changed(qc, host.team);
    if (on && next.public) note = `Anyone with the link sees v${next.public.version}.`;
  });
  const setEdit = (x: Artifact, edit: Edit) => run('edit', async () => { await host.api.setEdit(x.id, edit); await changed(qc, host.team); });
  async function remove(x: Artifact) {
    const yes = await host.ask({ title: `Delete ${x.title}?`, message: `Every version goes, for everyone${x.public ? ', and its public link stops working' : ''}. Its messages stay.`, yes: 'Delete', destructive: true });
    if (!yes) return;
    await run('delete', async () => { await host.api.remove(x.id); await changed(qc, host.team); onDeleted(); });
  }
  const copyAsNew = (x: Artifact) => run('copy-new', async () => {
    const bytes = await host.api.blob(x.id, x.version.n);
    const made = await host.api.publish(bytes, { to: x.conversation, title: `${x.title} (copy)`, kind: x.kind, language: x.language ?? undefined, fileName: x.version.file_name ?? undefined, contentType: x.version.content_type });
    await changed(qc, host.team);
    host.go(host.openHref(made.artifact.id));
  });
  const addVersion = (x: Artifact, file: File) => run('upload', async () => {
    await host.api.addVersion(x.id, file, { fileName: file.name, contentType: file.type || undefined });
    await changed(qc, host.team);
    onVersion(null);
  });
  /** The system's share sheet: the public link if there is one, else the file itself, else the link for the team. */
  const canShareNatively = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const shareNatively = (x: Artifact) => run('share-sheet', async () => {
    try {
      if (x.public) return await navigator.share({ title: x.title, url: x.public.url });
      const blob = await host.api.blob(x.id, x.version.n);
      const file = new File([blob], x.version.file_name ?? x.title, { type: x.version.content_type });
      if (navigator.canShare?.({ files: [file] })) return await navigator.share({ title: x.title, files: [file] });
      await navigator.share({ title: x.title, url: x.link });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) throw e;
    }
  });
</script>

<section class="ka-view" class:panel class:screen={!panel} data-testid="artifact-view" data-artifact={id} data-version={a?.version.n ?? ''}>
  {#if gone}
    <header class="head">
      <span class="title-row"><h2 class="title">Artifact deleted</h2></span>
      {#if onClose}<button type="button" class="ka-tool" aria-label="Close" title="Close (Esc)" onclick={onClose} data-testid="artifact-close"><Glyph name="close" /></button>{/if}
    </header>
    <p class="state" data-testid="artifact-gone">It was deleted, or it's in a conversation you can't read.</p>
  {:else if !a || !source}
    <header class="head">
      <span class="title-row"><h2 class="title">{q.isError ? 'Artifact' : 'Reading…'}</h2></span>
      {#if onClose}<button type="button" class="ka-tool" aria-label="Close" title="Close (Esc)" onclick={onClose} data-testid="artifact-close"><Glyph name="close" /></button>{/if}
    </header>
    {#if q.isError}<p class="state ka-problem" role="alert">Couldn't read it: {q.error?.message}</p>{/if}
  {:else}
    <header class="head">
      {#if panel}
        <span class="title-row">
          <span class="kind"><Glyph name={KIND_GLYPHS[a.kind]} /></span>
          <h2 class="title" data-testid="artifact-title" title={a.title}>{a.title}</h2>
        </span>
      {/if}
      <div class="tools">
        {#if latest > 1}<span class="versions">
          <button type="button" class="ka-tool" aria-label="Older version" title="Older version" disabled={n <= 1} onclick={() => go(n - 1)} data-testid="artifact-older"><Glyph name="prev" /></button>
          <Menu label="Versions" testid="artifact-versions" align={panel ? 'end' : 'start'}>
            {#snippet button()}<span data-testid="artifact-version">v{n} of {latest}</span>{/snippet}
            {#snippet children(close)}
              <div class="ka-label">Versions</div>
              {#each versions as v (v.n)}
                <button type="button" class="ka-item" role="menuitemradio" aria-checked={v.n === n} onclick={() => { close(); go(v.n); }}>
                  <strong>v{v.n}</strong><span>{host.nameOf(v.made_by)}</span><span class="ka-sub">{ago(v.made_at)}</span>
                </button>
              {/each}
            {/snippet}
          </Menu>
          <button type="button" class="ka-tool" aria-label="Newer version" title="Newer version" disabled={n >= latest} onclick={() => go(n + 1)} data-testid="artifact-newer"><Glyph name="next" /></button>
        </span>{/if}
        {#if previewed}
          <span class="switch" role="group" aria-label="Show">
            <button type="button" class="ka-tool" aria-pressed={mode === 'preview'} onclick={() => { mode = 'preview'; }} data-testid="artifact-preview">Preview</button>
            <button type="button" class="ka-tool" aria-pressed={mode === 'code'} onclick={() => { mode = 'code'; }} data-testid="artifact-code">Code</button>
          </span>
        {/if}
        {#if a.kind === 'code' || (previewed && mode === 'code')}
          <button type="button" class="ka-tool" class:ka-on={wrap} aria-pressed={wrap} aria-label="Wrap long lines" title="Wrap long lines" onclick={() => { wrap = !wrap; }} data-testid="artifact-wrap"><Glyph name="wrap" /></button>
        {/if}
        <span class="grow"></span>
        {#if panel && textual}
          <button type="button" class="ka-tool roomy" aria-label="Copy" title="Copy" disabled={busy === 'copy'} onclick={() => copyText(a)} data-testid="artifact-copy"><Glyph name="copy" /></button>
        {/if}
        {#if panel}
          <a class="ka-tool roomy" href={source.downloadUrl} download={a.version.file_name ?? ''} aria-label="Download" title="Download" data-testid="artifact-download"><Glyph name="download" /></a>
        {/if}
        <Menu label="Share" testid="artifact-share" bind:open={shareOpen}>
          {#snippet button()}<Glyph name="share" />{#if panel}<span>Share</span>{/if}{/snippet}
          {#snippet children()}
            <div class="share" data-testid="artifact-share-popover">
              <label class="public">
                <span class="public-words"><strong>Public link</strong><span>Anyone with the link can see this version, without signing in.</span></span>
                <input type="checkbox" class="k-switch" checked={!!a.public} disabled={!a.can_manage || busy === 'share'} data-testid="artifact-public"
                  onchange={(e) => share(a, e.currentTarget.checked)} />
              </label>
              {#if a.public}
                <div class="link">
                  <input class="k-input" readonly value={a.public.url} aria-label="Public link" data-testid="artifact-public-url" onfocus={(e) => e.currentTarget.select()} />
                  <button type="button" class="kb line small" onclick={() => copyLink(a.public!.url)} data-testid="artifact-copy-link">Copy link</button>
                </div>
                {#if a.public.version !== n}
                  <p class="ka-note">The public link shows v{a.public.version}.
                    {#if a.can_manage}<button type="button" class="kb line small" disabled={busy === 'share'} onclick={() => share(a, true, n)} data-testid="artifact-republish">Publish v{n}</button>{/if}
                  </p>
                {/if}
              {/if}
              {#if !a.can_manage}<p class="ka-note">Only its maker, their owner and the team's owner can change its public link.</p>{/if}
              {#if canShareNatively}
                <button type="button" class="ka-item" onclick={() => shareNatively(a)} data-testid="artifact-share-sheet"><Glyph name="share" />Share…</button>
              {/if}
              {#if busy === 'share'}<p class="ka-note">Saving…</p>{/if}
            </div>
          {/snippet}
        </Menu>
        {#if panel}
          <button type="button" class="ka-tool" aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'} aria-pressed={full} onclick={() => { full = !full; }} data-testid="artifact-full"><Glyph name={full ? 'shrink' : 'expand'} /></button>
        {/if}
        <Menu label="More" testid="artifact-more">
          {#snippet button()}<Glyph name="more" />{/snippet}
          {#snippet children(close)}
            {#if textual}
              <button type="button" class="ka-item cramped" onclick={() => { close(); void copyText(a); }}><Glyph name="copy" />Copy</button>
            {/if}
            <a class="ka-item cramped" href={source.downloadUrl} download={a.version.file_name ?? ''} onclick={close}><Glyph name="download" />Download</a>
            <button type="button" class="ka-item" disabled={busy === 'copy-new'} onclick={() => { close(); void copyAsNew(a); }} data-testid="artifact-copy-new"><Glyph name="copy" />Copy as new</button>
            {#if a.can_edit}
              <button type="button" class="ka-item" disabled={busy === 'upload'} onclick={() => { close(); upload?.click(); }} data-testid="artifact-upload"><Glyph name="upload" />Upload a new version</button>
            {/if}
            {#if panel}
              <a class="ka-item" href={host.pageHref(a.id, version)} target="_blank" rel="noopener" onclick={close} data-testid="artifact-new-tab"><Glyph name="open" />Open in new tab</a>
            {/if}
            <div class="ka-sep"></div>
            <div class="ka-label">Who can edit</div>
            {#each EDIT_CHOICES as [e, words] (e)}
              <button type="button" class="ka-item" role="menuitemradio" aria-checked={a.edit === e} disabled={!a.can_manage || busy === 'edit'}
                onclick={() => { close(); if (a.edit !== e) void setEdit(a, e); }} data-testid="artifact-edit-{e}">{words}</button>
            {/each}
            {#if a.can_manage}
              <div class="ka-sep"></div>
              <button type="button" class="ka-item ka-danger" disabled={busy === 'delete'} onclick={() => { close(); void remove(a); }} data-testid="artifact-delete"><Glyph name="delete" />Delete</button>
            {/if}
          {/snippet}
        </Menu>
        {#if onClose}<button type="button" class="ka-tool" aria-label="Close" title="Close (Esc)" onclick={onClose} data-testid="artifact-close"><Glyph name="close" /></button>{/if}
      </div>
      <p class="about">
        {KIND_WORDS[a.kind]}{a.language ? ` (${a.language})` : ''} · {sizeOf(a.version.bytes)} · v{n} by {host.nameOf(a.version.made_by)}, {ago(a.version.made_at)}
        {#if a.conversation} · in {#if host.conversationHref?.(a.conversation)}<a href={host.conversationHref(a.conversation)}>{a.conversation}</a>{:else}{a.conversation}{/if}{/if}
        {#if a.public} · <span class="is-public"><Glyph name="globe" size={12} /> public</span>{/if}
      </p>
      {#if problem}<p class="ka-problem" role="alert">{problem}</p>{/if}
      {#if note}<p class="ka-note" role="status">{note}</p>{/if}
    </header>
    <input bind:this={upload} type="file" class="hidden" tabindex="-1" aria-hidden="true"
      onchange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void addVersion(a, f); }} />
    {#if a.kind === 'table' && mode === 'preview'}
      <!-- Not drawn again for each version: its grid keeps an open cell as new versions come. -->
      {#key a.id}<TableArtifact artifact={a} bind:text />{/key}
    {:else}
      {#key `${a.id}@${n}`}
        <ArtifactViewer {source} {mode} {wrap} markdown={host.markdown} bind:text />
      {/key}
    {/if}
  {/if}
</section>

<style>
  /* A container, so a narrow panel moves Copy and Download into ⋯ (.roomy and .cramped). */
  .ka-view { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--surface); container-type: inline-size; }
  .head { flex: none; display: flex; flex-direction: column; gap: 4px; padding: 10px 12px 8px; border-bottom: 1px solid var(--line); }
  .screen .head { padding: 6px 12px; }
  .ka-view :global(.cramped) { display: none; }
  .screen :global(.cramped) { display: flex; }
  .screen .roomy { display: none; }
  @container (max-width: 520px) {
    .roomy { display: none; }
    .ka-view :global(.cramped) { display: flex; }
  }
  .title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .kind { display: inline-flex; color: var(--accent); }
  .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-lg); font-weight: 700; }
  /* The tools' icons line up with the title's: each button's own padding hangs into the inset. */
  .tools { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; margin-right: -8px; }
  .versions { margin-left: -8px; }
  .versions { display: inline-flex; align-items: center; }
  .versions + .switch { margin-left: 6px; }
  .switch { display: inline-flex; padding: 2px; border: 1px solid var(--line-strong); border-radius: var(--r-md); }
  .switch .ka-tool { height: calc(var(--tap, 36px) - 6px); border-radius: var(--r-sm); }
  @media (pointer: coarse) { .switch { padding: 0; } .switch .ka-tool { height: calc(var(--tap, 44px) - 2px); } }
  .grow { flex: 1; }
  .about { margin: 0; font-size: var(--fs-xs); color: var(--ink-muted); }
  .about a { color: var(--accent); }
  .is-public { display: inline-flex; align-items: center; gap: 3px; color: var(--accent); }
  .state { margin: 0; padding: 32px 16px; color: var(--ink-muted); text-align: center; }
  .share { display: flex; flex-direction: column; gap: 8px; width: 300px; max-width: 100%; padding: 6px; }
  .public { display: flex; align-items: center; gap: 12px; cursor: pointer; }
  .public-words { flex: 1; display: flex; flex-direction: column; font-size: var(--fs-sm); color: var(--ink-muted); }
  .public-words strong { color: var(--ink); font-size: var(--fs-md); }
  .link { display: flex; gap: 6px; }
  .link .k-input { flex: 1; min-width: 0; height: 36px; font-size: var(--fs-sm); }
  .hidden { display: none; }
</style>
