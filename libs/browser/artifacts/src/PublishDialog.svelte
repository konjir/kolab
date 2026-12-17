<!--
  Posting an artifact in a conversation (docs/plans/konnect-artifacts.md, "Making one"): a file
  chosen, dropped or photographed, with its title prefilled from its name; or a new text artifact,
  a title and a plain editor, with its kind (and a language, for code); or a code block of a
  message's, saved. Words to go with the card are optional. Posted, it opens.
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
    /** Where: `#channel`, or a member's name. */
    to: string;
    /** Where, as people read it. */
    toLabel?: string;
    replyTo?: string;
    onClose: () => void;
    onPosted?: (a: Artifact) => void;
  }
  let { draft, to, toLabel = to, replyTo, onClose, onPosted }: Props = $props();
  const host = artifactsHost();
  const qc = useQueryClient();
  const TEXT_CHOICES: readonly ArtifactKind[] = ['markdown', 'code', 'html', 'svg', 'mermaid'];

  let dialog = $state<HTMLDialogElement>();
  let title = $state('');
  let text = $state('');
  let kind = $state<ArtifactKind>('markdown');
  let language = $state('');
  let message = $state('');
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
  });
  $effect(() => {
    if (!dialog) return;
    if (draft && !dialog.open) dialog.showModal();
    if (!draft && dialog.open) dialog.close();
  });

  const isFile = $derived(!!draft?.file);
  const ready = $derived(!busy && title.trim().length > 0 && (isFile || text.trim().length > 0));

  async function post(e: SubmitEvent) {
    e.preventDefault();
    if (!draft || !ready) return;
    busy = true;
    problem = '';
    try {
      const f = draft.file;
      const out = f
        ? await host.api.publish(f, { to, title: title.trim(), fileName: f.name, contentType: f.type || undefined, message: message.trim() || undefined, replyTo })
        : await host.api.publish(text, { to, title: title.trim(), kind, language: kind === 'code' && language.trim() ? language.trim() : undefined, message: message.trim() || undefined, replyTo });
      await changed(qc, host.team);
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
      <h2 id="ka-publish-title">{isFile ? 'Post as an artifact' : 'New text artifact'}</h2>
      <p class="where">In {toLabel}</p>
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
          <textarea bind:value={text} rows="12" spellcheck={kind === 'markdown'} data-testid="publish-text"></textarea>
        </label>
      {/if}
      <label>
        <span>Message (optional)</span>
        <input class="k-input" bind:value={message} placeholder="Say something about it" data-testid="publish-message" autocomplete="off" />
      </label>
      {#if problem}<p class="ka-problem" role="alert" data-testid="publish-problem">{problem}</p>{/if}
      <div class="buttons">
        <button type="button" class="kb line" onclick={onClose}>Cancel</button>
        <button type="submit" class="kb fill" disabled={!ready} data-testid="publish-post">{busy ? 'Posting…' : 'Post'}</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  .ka-publish { box-sizing: border-box; width: min(640px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); padding: 20px; border: 1px solid var(--line-strong); border-radius: 12px; background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .ka-publish::backdrop { background: rgba(10, 9, 6, 0.55); }
  form { display: flex; flex-direction: column; gap: 12px; }
  h2 { font-size: 19px; font-weight: 700; }
  .where, .file { margin: -6px 0 0; color: var(--ink-muted); font-size: 14px; }
  .file { margin: 0; overflow-wrap: anywhere; }
  label { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
  label > span { font-size: 13px; font-weight: 600; color: var(--ink-muted); }
  .row { display: flex; gap: 12px; flex-wrap: wrap; }
  textarea { box-sizing: border-box; width: 100%; min-height: 180px; max-height: 50vh; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink); font-family: var(--font-mono, monospace); font-size: 13px; line-height: 1.5; resize: vertical; }
  .buttons { display: flex; justify-content: flex-end; gap: 10px; }
</style>
