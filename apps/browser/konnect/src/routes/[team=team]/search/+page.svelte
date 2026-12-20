<!--
  Search (`/<team>/search?q=…&in=…`, the Expo app's app/[team]/search.tsx): the messages the person
  can read whose words match, newest first, grouped by where they were said, each with its matched
  words in bold, its sender and its time. A result opens its conversation at it, marked. The query
  is the address's `q`, so a search can be reloaded and shared; `in` (`#channel` or `@member`)
  narrows it, shown as a chip that takes it away. Typing searches once a word of two letters is
  there and the keys have rested, no more often than the app's budget; Enter searches at once.

  Show context, at the end of a result, opens one row of Activity's grid under it (ActivityRow, a
  `match`): the conversation around the result, read once and moving no read position, the result
  marked and the other results in it marked faintly, whose marker scrolls the list to them. It
  reads with the person's Activity store, so what one has read the other has. Which are open is
  this page's own: leaving and coming back closes them, and opening one again reads nothing. A
  result in one of the person's agents' conversations opens nowhere else, so the whole result is
  its Show context, and its group has no Open.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { tick } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { Avatar, Icon } from '@konjir/browser-ui';
  import { keys, whenAgentsUpdate } from '@konjir/konnect-client/query';
  import { createInfiniteQuery, useQueryClient } from '@tanstack/svelte-query';
  import type { SearchResult } from '@konjir/types';
  import type { GridRow } from '#lib/activity-grid.ts';
  import { activityStore } from '#lib/activity-store.svelte.ts';
  import ActivityRowView, { type RowApi } from '#lib/ActivityRow.svelte';
  import { senderName } from '#lib/names.ts';
  import { membersQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, searchHref, teamHome } from '#lib/routes.ts';
  import { conversationTitle, excerptParts, groupPages, matchRow, resultHref, SEARCH_AS_YOU_TYPE_MS, searchable, searchBudget } from '#lib/search.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';
  import { shortWhen } from '#lib/thread.ts';

  let { data } = $props();
  const qc = useQueryClient();
  const members = membersQuery(() => data.team);
  const q = $derived((page.url.searchParams.get('q') ?? '').trim());
  const where = $derived(page.url.searchParams.get('in') || undefined);
  let typed = $state('');
  let put = '';
  // The field follows the address when it changes elsewhere (Back, a link).
  $effect.pre(() => { if (q !== put) { put = q; typed = q; } });

  // Declared before the query, which may run at once (the page opened with ?q=, say from the finder).
  const budget = searchBudget();
  const search = createInfiniteQuery(() => ({
    queryKey: keys.search(data.team, q, where),
    enabled: !!session.cache.person && !!q,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      budget.took();
      const p = await (await session.api(data.team)).search(q, where, pageParam);
      return { results: p.results, next: p.next ?? undefined };
    },
    getNextPageParam: (last: { next?: string }) => last.next,
  }));

  let waiting = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const searchFor = (next: string) => { put = next; void goto(searchHref(data.team, next, where), { replace: true, reset: false }); };
  $effect(() => {
    const next = typed.trim();
    clearTimeout(timer);
    if (next === put || (next && !searchable(next))) { waiting = false; return; }
    const wait = budget.waitFor();
    waiting = wait > SEARCH_AS_YOU_TYPE_MS;
    timer = setTimeout(() => { waiting = false; searchFor(next); }, Math.max(SEARCH_AS_YOU_TYPE_MS, wait));
    return () => clearTimeout(timer);
  });
  function enter(e: SubmitEvent) {
    e.preventDefault();
    const next = typed.trim();
    if (!next) return;
    clearTimeout(timer);
    waiting = false;
    if (next === q) void qc.resetQueries({ queryKey: keys.search(data.team, q, where), exact: true });
    else searchFor(next);
  }

  const byActor = $derived(new Map((members.data?.members ?? []).map((m) => [m.actor, m])));
  const groupHref = (c: (typeof groups)[number]['conversation']) => (c.kind === 'channel' ? conversationHref(data.team, 'channel', c.name) : c.as ? undefined : conversationHref(data.team, 'dm', c.name));
  const groups = $derived(groupPages(search.data?.pages.map((p) => p.results) ?? []));
  const count = $derived(groups.reduce((n, g) => n + g.results.length, 0));

  // Show context: each result's row of the grid, read with the person's Activity store for the team.
  const store = $derived(activityStore(session.me?.actor ?? session.cache.person ?? '', data.team, () => session.api(data.team)));
  // An update of the person's agents' resource: the agents' conversations open here read their newest end again.
  $effect(() => { const s = store; return whenAgentsUpdate(data.team, () => void s.refreshAgentConversations()); });
  const rows = $derived(new Map(groups.flatMap((g) => g.results.map((r) => [r.id, matchRow(r)] as const))));
  /** The results whose context is open, and how its reading went. */
  const opened = new SvelteMap<string, 'reading' | 'ready' | 'gone' | 'failed'>();
  async function toggle(r: SearchResult) {
    if (opened.has(r.id)) { opened.delete(r.id); return; }
    const row = rows.get(r.id) ?? matchRow(r);
    const s = store;
    if (s.stretchOf(row)) { opened.set(r.id, 'ready'); return; }
    opened.set(r.id, 'reading');
    let said: 'ready' | 'gone' | 'failed';
    try { said = (await s.seed(row)) ? 'ready' : 'gone'; } catch { said = 'failed'; }
    if (opened.has(r.id)) opened.set(r.id, said);
  }
  // Another result marked faintly in a strip: its marker scrolls the list to it.
  const rowOf = (message: string) => (rows.has(message) ? `search:${message}` : undefined);
  async function toResult(rowId: string) {
    const el = document.querySelector<HTMLElement>(`[data-testid="result-${CSS.escape(rowId.slice('search:'.length))}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    el.focus({ preventScroll: true });
  }

  // The keyboard on a row's cards: ← and → the card before and after, Home and End its ends, Escape
  // back to the match, Enter the conversation at that card (none for an agent's). Tab moves on.
  const apis = new Map<string, RowApi>();
  const register = (row: string, api: RowApi | undefined) => { if (api) apis.set(row, api); else apis.delete(row); };
  const stops = new SvelteMap<string, string>();
  function onCardKey(e: KeyboardEvent, row: GridRow) {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-card]');
    const api = apis.get(row.id);
    if (!card || card !== e.target || !api) return;
    const ids = api.ids();
    const at = ids.indexOf(card.dataset.card!);
    const cardTo = (j: number) => { const id = ids[Math.max(0, Math.min(ids.length - 1, j))]; if (id && id !== ids[at]) { stops.set(row.id, id); void api.focus(id); } };
    switch (e.key) {
      case 'ArrowLeft': cardTo(at - 1); break;
      case 'ArrowRight': cardTo(at + 1); break;
      case 'Home': cardTo(0); break;
      case 'End': cardTo(ids.length - 1); break;
      case 'Escape': stops.set(row.id, row.anchor); void api.back(true); break;
      case 'Enter': {
        const c = row.conversation;
        if (c.kind === 'dm' && c.as) return;
        void goto(conversationHref(data.team, c.kind, c.kind === 'channel' ? c.name : c.with, { message: card.dataset.card! }));
        break;
      }
      default: return;
    }
    e.preventDefault();
  }
  // Opened by the keyboard, the match's card takes the focus once it is drawn.
  async function openFrom(r: SearchResult, e: MouseEvent) {
    const was = opened.has(r.id);
    await toggle(r);
    if (was || e.detail !== 0) return;
    await tick();
    document.querySelector<HTMLElement>(`#ctx-${CSS.escape(r.id)} [data-card="${CSS.escape(r.id)}"]`)?.focus({ preventScroll: true });
  }
  const status = $derived(waiting ? 'Waiting a moment before searching again…' : !q
    ? (typed.trim() ? 'Keep typing, or press Enter to search.' : 'Find words in every channel and your direct messages: "a phrase" in order, or -word to leave one out.')
    : search.isError ? undefined : search.isPending ? 'Searching…' : count === 0 ? `Nothing found for “${q}”${where ? ` in ${where}` : ''}.` : undefined);
</script>

<svelte:head><title>Search · {data.team} · konnect</title></svelte:head>

<Screen back={teamHome(data.team)} title="Search" testid="search">
  <form class="field" onsubmit={enter} role="search">
    <Icon name="search" size={16} />
    <input bind:value={typed} placeholder="Search messages" aria-label="Search messages" data-testid="search-field" autocomplete="off" spellcheck="false" enterkeyhint="search" />
  </form>
  {#if where}
    <a class="chip" href={searchHref(data.team, q)} data-testid="search-in" aria-label="Only in {where}: search everywhere">In {where} <Icon name="close" size={12} weight={2.4} /></a>
  {/if}
  {#if search.isError}<p class="k-problem" role="alert">{search.error?.message}</p>{/if}
  {#if status}<p class="k-body" data-testid={q && count === 0 && !search.isPending ? 'search-empty' : 'search-status'}>{status}</p>{/if}
  {#if q && count > 0}<p class="sr-only" data-testid="searched">Results for “{q}”</p>{/if}
  <!-- Each conversation's results, a card of rows under its name, with a way into it. -->
  <div class="results" data-testid="search-results">
    {#each groups as g, i (`${i}-${g.key}`)}
      {@const where = conversationTitle(g.conversation, members.data?.members)}
      {@const open = groupHref(g.conversation)}
      <section class="k-section">
        <div class="group-head">
          <h2 class="k-section-title" data-testid="group-{where}">{where}</h2>
          {#if open}<a class="open" href={open}>Open {where}</a>{/if}
        </div>
        <div class="k-card">
          {#each g.results as r (r.id)}
            {@const who = byActor.get(r.from)}
            {@const href = resultHref(data.team, r)}
            {@const state = opened.get(r.id)}
            {@const row = rows.get(r.id)}
            {#snippet body()}
              <Avatar name={who?.kind === 'agent' ? (who.owner ?? r.from) : r.from} agent={who?.kind === 'agent'} size={24} />
              <span class="text">
                <span class="meta"><strong>{senderName(r, members.data?.members)}</strong><time>{shortWhen(r.sent_at)}</time></span>
                <span class="excerpt" data-testid="excerpt-{r.id}">{#each excerptParts(r.excerpt, r.marks) as p, j (j)}{#if p.mark}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}</span>
              </span>
            {/snippet}
            <div class="line" class:opened={!!state}>
              {#if href}
                <a class="result" {href} data-testid="result-{r.id}">{@render body()}</a>
                <button type="button" class="context" aria-expanded={!!state} aria-controls="ctx-{r.id}" data-testid="context-{r.id}"
                  title={state ? 'Hide the conversation around it' : 'Show the conversation around it'} onclick={(e) => void openFrom(r, e)}>
                  <Icon name="cards" size={16} weight={2} /><span class="context-label">{state ? 'Hide context' : 'Show context'}</span>
                </button>
              {:else}
                <button type="button" class="result whole" aria-expanded={!!state} aria-controls="ctx-{r.id}" data-testid="result-{r.id}"
                  title={state ? 'Hide the conversation around it' : 'Show the conversation around it'} onclick={(e) => void openFrom(r, e)}>
                  {@render body()}<span class="context whole-hint" aria-hidden="true"><Icon name="cards" size={16} weight={2} /></span>
                </button>
              {/if}
            </div>
            {#if state && row}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div class="ctx" id="ctx-{r.id}" data-testid="context-row-{r.id}" data-state={state} onkeydown={(e) => onCardKey(e, row)}>
                {#if state === 'gone'}
                  <p class="k-hint ctx-note" data-testid="context-gone">This conversation can't be read any more, or the message is no longer in it.</p>
                {:else if state === 'failed'}
                  <p class="k-problem ctx-note" role="alert">Couldn't read the conversation around this. Hide it and show it again to try once more.</p>
                {:else}
                  {#if state === 'reading'}<p class="k-hint ctx-note reading" role="status">Reading…</p>{/if}
                  <ActivityRowView team={data.team} {row} {store} members={members.data?.members} me={undefined}
                    tabStop={stops.get(row.id) ?? row.anchor} {rowOf} onCardFocus={(rid, card) => stops.set(rid, card)} onToRow={(rid) => void toResult(rid)} {register} />
                {/if}
              </div>
            {/if}
          {/each}
        </div>
      </section>
    {/each}
  </div>
  {#if search.hasNextPage}
    <button type="button" class="kb line small more" disabled={search.isFetchingNextPage} onclick={() => void search.fetchNextPage()}>{search.isFetchingNextPage ? 'Searching for more…' : 'More results'}</button>
  {/if}
</Screen>

<style>
  .field { display: flex; align-items: center; gap: 8px; height: 44px; box-sizing: border-box; padding: 0 12px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink-muted); }
  .field:focus-within { outline: 2px solid var(--focus); outline-offset: 1px; }
  .field input { flex: 1; min-width: 0; height: 40px; border: 0; outline: none; background: none; font-size: var(--fs-md); color: var(--ink); }
  .chip { align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 12px; border-radius: var(--r-full); background: var(--accent); color: var(--on-accent); font-weight: 600; font-size: var(--fs-sm); margin-top: -8px; }
  .chip:hover { color: var(--on-accent); filter: brightness(1.07); }
  .results { display: flex; flex-direction: column; gap: 20px; }
  .group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
  .open { flex: none; font-size: var(--fs-sm); font-weight: 600; color: var(--accent); }
  .open:hover { text-decoration: underline; }
  .line { display: flex; align-items: stretch; }
  .line.opened { background: var(--accent-soft); }
  .result { flex: 1; min-width: 0; display: flex; align-items: flex-start; gap: 10px; padding: 10px 14px; color: var(--ink); }
  .result:hover { background: var(--accent-soft); color: var(--ink); }
  button.result { margin: 0; border: 0; background: none; font: inherit; text-align: start; cursor: pointer; }
  .result:focus-visible, .context:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .context { flex: none; display: inline-flex; align-items: center; gap: 6px; min-height: var(--tap); margin: 0; padding: 0 12px; border: 0; background: none; color: var(--accent); font-size: var(--fs-sm); font-weight: 600; cursor: pointer; }
  button.context:hover { background: var(--accent-soft); }
  .whole-hint { align-self: center; padding: 0 0 0 8px; min-height: 0; }
  .ctx { border-top: 1px solid var(--line); }
  .ctx-note { margin: 0; padding: 10px 16px 0; font-size: var(--fs-sm); }
  .ctx :global(.arow) { border-bottom: 0; }
  @media (max-width: 599px) { .context-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; } .context { width: var(--tap); padding: 0; justify-content: center; } }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .meta { display: flex; align-items: baseline; gap: 8px; }
  .meta strong { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-sm); }
  time { flex: none; font-size: var(--fs-xs); color: var(--ink-muted); }
  .excerpt { font-size: var(--fs-md); line-height: 1.4; overflow-wrap: anywhere; }
  mark { background: var(--accent-soft-strong); color: inherit; font-weight: 700; border-radius: 2px; }
  .more { align-self: center; }
  @media (pointer: coarse) { .field input { font-size: 16px; } }
</style>
