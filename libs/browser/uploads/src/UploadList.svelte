<!--
  The sent files a person can see, newest first (docs/plans/konnect-references.md, "Library"): the
  whole team's, or one conversation's (`in`), whose names have `query`. Narrowed by type and by who
  sent them; more as asked for. A row opens the file's page (an image's in the lightbox).
-->
<script lang="ts">
  import { createInfiniteQuery } from '@tanstack/svelte-query';
  import { shapeOf, sizeOf, type UploadShape } from '@konjir/uploads/links';
  import type { Upload } from './api.ts';
  import { uploadsHost } from './context.ts';
  import Glyph from './Glyph.svelte';
  import Lightbox from './Lightbox.svelte';
  import { uploadKeys } from './queries.svelte.ts';

  interface Props {
    /** One conversation's: `#name`, or a member's name. */
    in?: string;
    /** Words the names have. */
    query?: string;
  }
  let { in: where, query = '' }: Props = $props();
  const host = uploadsHost();
  const PAGE = 50;
  const q = createInfiniteQuery(() => ({
    queryKey: uploadKeys.list(host.team, { in: where, q: query.trim() }),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }: { pageParam: string | undefined }) => host.api.list({ in: where, q: query.trim() || undefined, limit: PAGE, before: pageParam }),
    getNextPageParam: (last: { next: string | null }) => last.next ?? undefined,
  }));
  const SHAPES: { shape: UploadShape; words: string }[] = [{ shape: 'image', words: 'Images' }, { shape: 'video', words: 'Video' }, { shape: 'audio', words: 'Sound' }, { shape: 'file', words: 'Other files' }];
  let shape = $state<UploadShape | ''>('');
  let sentBy = $state('');
  const all = $derived(q.data?.pages.flatMap((p) => p.uploads) ?? []);
  const shown = $derived(all.filter((u) => (!shape || shapeOf(u.content_type) === shape) && (!sentBy || u.uploaded_by === sentBy)));
  const senders = $derived([...new Set(all.map((u) => u.uploaded_by))].sort());
  let lightbox = $state<{ u: Upload; at: number | null }>();
  $effect(() => { if (lightbox && lightbox.at === null) lightbox = undefined; });

  const pathOf = (u: Upload) => { try { return new URL(u.link).pathname; } catch { return host.api.href(u.id, u.file_name); } };
  function open(e: MouseEvent, u: Upload) {
    if (shapeOf(u.content_type) !== 'image' || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    lightbox = { u, at: 0 };
  }
  /** How long ago, briefly: just now, 4 min ago, 3 h ago, 2 d ago, else the date (as artifacts' list says it). */
  function ago(iso: string | null, now = Date.now()): string {
    if (!iso) return '';
    const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
    if (s < 45) return 'just now';
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
    if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
    if (s < 7 * 86_400) return `${Math.round(s / 86_400)} d ago`;
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(iso).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
  }
</script>

<div class="ku-list" data-testid="upload-list">
  <div class="filters">
    <label><span class="sr">Type</span>
      <select class="k-input" bind:value={shape} data-testid="upload-filter-type">
        <option value="">Every type</option>
        {#each SHAPES as s (s.shape)}<option value={s.shape}>{s.words}</option>{/each}
      </select>
    </label>
    <label><span class="sr">Sent by</span>
      <select class="k-input" bind:value={sentBy} data-testid="upload-filter-sender">
        <option value="">Anyone</option>
        {#each senders as m (m)}<option value={m}>{host.nameOf(m)}</option>{/each}
      </select>
    </label>
  </div>
  <div class="k-card">
    {#if q.isPending}<p class="k-hint">Reading…</p>
    {:else if q.isError}<p class="k-hint k-problem" role="alert">Couldn't read them: {q.error?.message}</p>
    {:else if !shown.length}<p class="k-hint" data-testid="upload-list-empty">{all.length ? 'None of that type.' : query.trim() ? `No file called “${query.trim()}”.` : where ? `No files have been sent in ${where} yet.` : 'No files yet.'}</p>{/if}
    {#each shown as u (u.id)}
      {@const image = shapeOf(u.content_type) === 'image'}
      <a class="k-row" href={pathOf(u)} onclick={(e) => open(e, u)} data-testid="upload-row" data-upload={u.id}>
        <span class="mark">{#if image}<img src={host.api.contentUrl(u.id, u.file_name)} alt="" loading="lazy" />{:else}<Glyph name={shapeOf(u.content_type) === 'video' ? 'video' : shapeOf(u.content_type) === 'audio' ? 'audio' : 'file'} size={20} />{/if}</span>
        <span class="k-row-label"><span class="title">{u.file_name}</span>
          <span class="meta">{sizeOf(u.bytes)} · {host.nameOf(u.uploaded_by)}{where ? '' : ` · ${u.conversation}`} · {ago(u.sent_at ?? u.made_at)}</span></span>
      </a>
    {/each}
  </div>
  {#if q.hasNextPage}
    <button type="button" class="kb line more" onclick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage} data-testid="upload-list-more">{q.isFetchingNextPage ? 'Reading…' : 'More'}</button>
  {/if}
</div>
{#if lightbox}<Lightbox uploads={[lightbox.u]} bind:at={lightbox.at} />{/if}

<style>
  .ku-list { display: flex; flex-direction: column; gap: 12px; }
  .filters { display: flex; gap: 8px; flex-wrap: wrap; }
  .filters label { flex: 1; min-width: 140px; }
  .filters select { width: 100%; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .mark { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 32px; height: 32px; margin: -6px 0; overflow: hidden; border-radius: var(--r-sm); color: var(--accent); }
  .mark img { width: 100%; height: 100%; object-fit: cover; background: var(--surface-sunken); }
  .title { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .more { align-self: center; }
</style>
