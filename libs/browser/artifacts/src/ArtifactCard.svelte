<!--
  An artifact's card in a message (docs/plans/konnect-artifacts.md, "The card"): its kind's icon,
  its title, "v3 · @ada/reviewer · 2 min ago", the first line of a small text or a thumbnail of an
  image, and Open. A card for an older version says so ("v1 of 3") and opens that version. One
  that is gone (deleted, or in a conversation the person can't read) says so and opens nothing.
-->
<script lang="ts">
  import type { ArtifactKind } from '@konjir/artifacts/kinds';
  import { artifactsHost } from './context.ts';
  import { KIND_GLYPHS, KIND_WORDS, ago, firstLine, versionWords } from './format.ts';
  import Glyph from './Glyph.svelte';
  import { artifactQuery } from './queries.svelte.ts';
  import { PREVIEW_BYTES, textOnce } from './text.ts';
  import { ArtifactHttpError } from './api.ts';

  interface Props { id: string; version: number | null }
  let { id, version }: Props = $props();
  const host = artifactsHost();
  const q = artifactQuery(() => ({ id, version }));
  const a = $derived(q.data);
  const gone = $derived(q.error instanceof ArtifactHttpError && q.error.missing);
  const href = $derived(host.openHref(id, version));

  const LINED: readonly ArtifactKind[] = ['markdown', 'code', 'mermaid'];
  let line = $state('');
  $effect(() => {
    line = '';
    if (!a || !LINED.includes(a.kind) || a.version.bytes > PREVIEW_BYTES) return;
    const url = host.api.contentUrl(a.id, a.version.n);
    let live = true;
    textOnce(url, () => host.api.text(a.id, a.version.n)).then((t) => { if (live) line = firstLine(t); }, () => undefined);
    return () => { live = false; };
  });
  const thumb = $derived(a && (a.kind === 'image' || a.kind === 'svg') ? host.api.contentUrl(a.id, a.version.n) : undefined);

  function open(e: MouseEvent) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    host.go(href);
  }
</script>

{#if gone}
  <div class="ka-card gone" data-testid="artifact-card" data-artifact={id} data-gone="true">
    <span class="kind"><Glyph name="file" /></span>
    <span class="text"><span class="title">Artifact deleted</span><span class="meta">It was deleted, or it's in a conversation you can't read.</span></span>
  </div>
{:else}
  <a class="ka-card" {href} onclick={open} data-testid="artifact-card" data-artifact={id} aria-busy={!a}>
    <span class="kind">
      {#if thumb}<img src={thumb} alt="" loading="lazy" />{:else}<Glyph name={a ? KIND_GLYPHS[a.kind] : 'file'} size={22} />{/if}
    </span>
    <span class="text">
      {#if a}
        <span class="title" data-testid="artifact-card-title">{a.title}</span>
        <span class="meta">{KIND_WORDS[a.kind]} · {versionWords(a.version.n, a.latest_version)} · {host.nameOf(a.version.made_by)} · {ago(a.version.made_at)}</span>
        {#if line}<span class="line">{line}</span>{/if}
      {:else if q.isError}
        <span class="title">Artifact</span><span class="meta">Couldn't read it: {q.error?.message}</span>
      {:else}
        <span class="title">Artifact</span><span class="meta">Reading…</span>
      {/if}
    </span>
    <span class="open">Open</span>
  </a>
{/if}

<style>
  .ka-card { display: flex; align-items: center; gap: 12px; box-sizing: border-box; width: 100%; max-width: 460px; min-height: 64px; margin-top: 4px; padding: 10px 12px; border: 1px solid var(--line-strong, #ccc); border-radius: var(--r-md, 8px); background: var(--surface-raised, #fff); color: var(--ink); text-decoration: none; }
  a.ka-card:hover { border-color: var(--accent); }
  .ka-card.gone { color: var(--ink-muted); border-style: dashed; }
  .kind { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 44px; height: 44px; overflow: hidden; border-radius: 6px; background: var(--accent-soft); color: var(--accent); }
  .gone .kind { background: var(--surface-sunken); color: var(--ink-muted); }
  .kind img { width: 100%; height: 100%; object-fit: cover; }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; font-size: 15px; }
  .meta, .line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--ink-muted); }
  .line { font-size: 13px; color: var(--ink); opacity: 0.8; }
  .open { flex: none; padding: 5px 12px; border-radius: 999px; background: var(--accent); color: var(--on-accent); font-size: 13px; font-weight: 600; }
</style>
