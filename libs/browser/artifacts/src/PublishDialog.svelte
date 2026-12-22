<!--
  Posting an artifact in a conversation (docs/plans/konnect-artifacts.md, "Making one"): a file
  chosen, dropped or photographed, with its title prefilled from its name; or a new text artifact,
  a title and a plain editor, with its kind (and a language, for code); or a code block of a
  message's, saved. Words to go with the card are optional. Posted, it opens. Opened in a
  conversation it posts there; opened from a list of the team's, it asks where, of `destinations`.
-->
<script lang="ts" module>
  import type { ArtifactKind } from '@konjir/artifacts/kinds';

  /** What is about to be posted: a file, or text. */
  export interface Draft {
    file?: File;
    text?: string;
    title?: string;
    kind?: ArtifactKind;
    language?: string;
  }

  /** A conversation one can be posted in: `#channel`, or a member's name; and how people read it. */
  export interface Destination {
    to: string;
    label: string;
  }
</script>

<script lang="ts">
  import { titleFrom } from '@konjir/artifacts/kinds';
  import { useQueryClient } from '@tanstack/svelte-query';
  import type { Artifact } from './api.ts';
  import { artifactsHost } from './context.ts';
  import { KIND_WORDS, sizeOf } from './format.ts';
  import { changed } from './queries.svelte.ts';

  interface Props {
    /** What to post; undefined, the dialog is closed. */
    draft: Draft | undefined;
    /** Where: `#channel`, or a member's name. Not given, the person picks one of `destinations`. */
    to?: string;
    /** Where, as people read it. */
    toLabel?: string;
    /** Where it may go, when `to` isn't given. */
    destinations?: readonly Destination[];
    replyTo?: string;
    onClose: () => void;
    onPosted?: (a: Artifact) => void;
  }
  let { draft, to, toLabel, destinations = [], replyTo, onClose, onPosted }: Props = $props();
  const host = artifactsHost();
  const qc = useQueryClient();
  const TEXT_CHOICES: readonly ArtifactKind[] = ['markdown', 'code', 'html', 'svg', 'mermaid', 'table'];

  let dialog = $state<HTMLDialogElement>();
  let title = $state('');
  let text = $state('');
  let kind = $state<ArtifactKind>('markdown');
  let language = $state('');
  let message = $state('');
  let picked = $state('');
  let busy = $state(false);
  let problem = $state('');

  // A new draft: its fields afresh.
  let shown: Draft | undefined;
  $effect(() => {
    if (draft === shown) return;
    shown = draft;
    if (!draft) return;
    title = draft.title ?? titleFrom(draft.file?.name) ?? '';
    text = draft.text ?? '';
    kind = draft.kind ?? 'markdown';
    language = draft.language ?? '';
    message = '';
    problem = '';
    if (!to && !destinations.some((d) => d.to === picked)) picked = destinations[0]?.to ?? '';
  });
  $effect(() => {
    if (!dialog) return;
    if (draft && !dialog.open) dialog.showModal();
    if (!draft && dialog.open) dialog.close();
  });

  const isFile = $derived(!!draft?.file);
  const where = $derived(to ?? picked);
  const ready = $derived(!busy && !!where && title.trim().length > 0 && (isFile || text.trim().length > 0));
  /** What the editor takes, by kind: said under its label, so it isn't mistaken for what's written. */
  const HINTS: Partial<Record<ArtifactKind, string>> = {
    markdown: 'Markdown: # a heading, - a list, **bold**, `code`, | a table |.',
    html: 'A whole page: <!doctype html>, then <html> and its <body>.',
    svg: 'One <svg> element, with its xmlns and viewBox.',
    mermaid: 'A Mermaid diagram, such as flowchart LR, then A --> B.',
    code: 'Paste or write code, and name its language.',
    table: 'CSV: a header row of column names, then a row per line. Agents can read and edit its rows.',
  };

  async function post(e: SubmitEvent) {
    e.preventDefault();
    if (!draft || !ready) return;
    busy = true;
    problem = '';
    try {
      const f = draft.file;
      const out = f
        ? await host.api.publish(f, { to: where, title: title.trim(), fileName: f.name, contentType: f.type || undefined, message: message.trim() || undefined, replyTo })
        : await host.api.publish(text, { to: where, title: title.trim(), kind, language: kind === 'code' && language.trim() ? language.trim() : undefined, message: message.trim() || undefined, replyTo });
      // Lists re-read behind it: the dialog closes as soon as it's posted.
      void changed(qc, host.team);
      onClose();
      onPosted?.(out.artifact);
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="ka-publish" aria-labelledby="ka-publish-title" onclose={() => { if (draft) onClose(); }} data-testid="publish-dialog">
  {#if draft}
    <form method="dialog" onsubmit={post}>
      <h2 id="ka-publish-title">{isFile ? 'Post as an artifact' : 'New artifact'}</h2>
      {#if to}
        <p class="where">In {toLabel ?? to}</p>
      {:else}
        <label>
          <span>Post in</span>
          <select class="k-input" bind:value={picked} required data-testid="publish-to">
            {#each destinations as d (d.to)}<option value={d.to}>{d.label}</option>{/each}
          </select>
        </label>
      {/if}
      {#if draft.file}
        <p class="file" data-testid="publish-file"><strong>{draft.file.name}</strong> · {sizeOf(draft.file.size)}</p>
      {/if}
      <label>
        <span>Title</span>
        <input class="k-input" bind:value={title} required maxlength="200" data-testid="publish-title" autocomplete="off" />
      </label>
      {#if !isFile}
        <div class="row">
          <label>
            <span>Kind</span>
            <select class="k-input" bind:value={kind} data-testid="publish-kind">
              {#each TEXT_CHOICES as k (k)}<option value={k}>{KIND_WORDS[k]} ({k})</option>{/each}
            </select>
          </label>
          {#if kind === 'code'}
            <label>
              <span>Language</span>
              <input class="k-input" bind:value={language} placeholder="typescript" maxlength="40" data-testid="publish-language" autocomplete="off" spellcheck="false" />
            </label>
          {/if}
        </div>
        <label class="editor">
          <span>Content</span>
          {#if HINTS[kind]}<small class="hint" id="ka-publish-hint">{HINTS[kind]}</small>{/if}
          <textarea bind:value={text} rows="12" spellcheck={kind === 'markdown'} aria-describedby={HINTS[kind] ? 'ka-publish-hint' : undefined} data-testid="publish-text"></textarea>
        </label>
      {/if}
      <label>
        <span>Message <small class="optional">(optional): said with its card</small></span>
        <input class="k-input" bind:value={message} data-testid="publish-message" autocomplete="off" />
      </label>
      {#if problem}<p class="ka-problem" role="alert" data-testid="publish-problem">{problem}</p>{/if}
      <div class="buttons">
        <button type="submit" class="kb fill" disabled={!ready} data-testid="publish-post">{busy ? 'Posting…' : 'Post'}</button>
        <button type="button" class="kb line" onclick={onClose}>Cancel</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  .ka-publish { box-sizing: border-box; width: min(640px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); padding: 20px; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .ka-publish::backdrop { background: rgba(10, 9, 6, 0.55); }
  form { display: flex; flex-direction: column; gap: 14px; }
  h2 { font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; }
  .where, .file { margin: -8px 0 0; color: var(--ink-muted); font-size: var(--fs-sm); }
  .file { margin: 0; overflow-wrap: anywhere; }
  label { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .row > label { flex: 1; }
  label > span { font-size: var(--fs-sm); font-weight: 600; color: var(--ink-muted); }
  .optional { font-weight: 400; }
  .hint { margin-top: -2px; font-size: var(--fs-xs); color: var(--ink-muted); }
  .row { display: flex; gap: 12px; flex-wrap: wrap; }
  textarea { box-sizing: border-box; width: 100%; min-height: 180px; max-height: 50vh; padding: 10px 12px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink); font-family: var(--font-mono, monospace); font-size: var(--fs-sm); line-height: 1.5; resize: vertical; }
  .buttons { display: flex; justify-content: flex-end; gap: 10px; }
  /* A phone: a sheet over the whole screen, Cancel and Post in a bar at its top, the editor taking what's left. */
  @media (max-width: 600px) {
    .ka-publish { width: 100vw; max-width: 100vw; height: 100dvh; max-height: 100dvh; margin: 0; padding: 0 16px calc(16px + env(safe-area-inset-bottom, 0px)); border: 0; border-radius: 0; }
    form { min-height: 100%; gap: 12px; }
    .buttons { order: -1; position: sticky; top: 0; z-index: 1; justify-content: space-between; margin: 0 -16px; padding: max(8px, env(safe-area-inset-top, 0px)) 12px 8px; border-bottom: 1px solid var(--line); background: var(--surface); }
    .editor { flex: 1; min-height: 0; }
    textarea { flex: 1; max-height: none; min-height: 200px; resize: none; font-size: 16px; }
  }
</style>
