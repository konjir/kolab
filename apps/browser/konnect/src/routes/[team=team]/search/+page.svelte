<!--
  Search (`/<team>/search?q=…&in=…`, the Expo app's app/[team]/search.tsx): the messages the person
  can read whose words match, newest first, grouped by where they were said, each with its matched
  words in bold, its sender and its time. A result opens its conversation at it, marked. The query
  is the address's `q`, so a search can be reloaded and shared; `in` (`#channel` or `@member`)
  narrows it, shown as a chip that takes it away. Typing searches once a word of two letters is
  there and the keys have rested, no more often than the app's budget; Enter searches at once.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { createInfiniteQuery, useQueryClient } from '@tanstack/svelte-query';
  import { senderName } from '#lib/names.ts';
  import { membersQuery } from '#lib/queries.svelte.ts';
  import { searchHref, teamHome } from '#lib/routes.ts';
  import { conversationTitle, excerptParts, groupPages, resultHref, SEARCH_AS_YOU_TYPE_MS, searchable, searchBudget } from '#lib/search.ts';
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

  const budget = searchBudget();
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

  const groups = $derived(groupPages(search.data?.pages.map((p) => p.results) ?? []));
  const count = $derived(groups.reduce((n, g) => n + g.results.length, 0));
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
  <div class="results" data-testid="search-results">
    {#each groups as g, i (`${i}-${g.key}`)}
      <h2 class="group" data-testid="group-{conversationTitle(g.conversation, members.data?.members)}">{conversationTitle(g.conversation, members.data?.members)}</h2>
      {#each g.results as r (r.id)}
        <a class="result" href={resultHref(data.team, r)} data-testid="result-{r.id}">
          <span class="meta"><strong>{senderName(r, members.data?.members)}</strong><time>{shortWhen(r.sent_at)}</time></span>
          <span class="excerpt" data-testid="excerpt-{r.id}">{#each excerptParts(r.excerpt, r.marks) as p, j (j)}{#if p.mark}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}</span>
        </a>
      {/each}
    {/each}
  </div>
  {#if search.hasNextPage}
    <button type="button" class="kb line small more" disabled={search.isFetchingNextPage} onclick={() => void search.fetchNextPage()}>{search.isFetchingNextPage ? 'Searching for more…' : 'More results'}</button>
  {/if}
</Screen>

<style>
  .field { display: flex; align-items: center; gap: 8px; height: 42px; padding: 0 12px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink-muted); }
  .field:focus-within { outline: 2px solid var(--focus); outline-offset: 1px; }
  .field input { flex: 1; min-width: 0; height: 40px; border: 0; outline: none; background: none; font-size: 15px; color: var(--ink); }
  .chip { align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 15px 4px 12px 15px; background: var(--accent); color: var(--on-accent); font-weight: 600; font-size: 13px; margin-top: -8px; }
  .chip:hover { color: var(--on-accent); filter: brightness(1.07); }
  .results { display: flex; flex-direction: column; gap: 6px; margin-top: -8px; }
  .group { padding-top: 12px; font-size: 13px; font-weight: 600; letter-spacing: 0.03em; color: var(--ink-muted); }
  .result { display: flex; flex-direction: column; gap: 4px; padding: 10px 14px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink); }
  .result:hover { background: var(--accent-soft); color: var(--ink); }
  .meta { display: flex; align-items: baseline; gap: 8px; }
  .meta strong { font-size: 15px; }
  time { font-size: 12px; color: var(--ink-muted); }
  .excerpt { font-size: 15px; line-height: 1.4; overflow-wrap: anywhere; }
  mark { background: none; color: inherit; font-weight: 700; }
  .more { align-self: center; }
</style>
