<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { conversationHref } from '#lib/routes.ts';
  import { session } from '#lib/session.svelte.ts';
  import MessageList from '#lib/MessageList.svelte';
  import { kolabHere } from '@konjir/kolab-client';
  import { conversationQuery, oldestFirst } from '@konjir/kolab-client/query';
  import { createInfiniteQuery } from '@tanstack/svelte-query';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const team = $derived(page.params.team!);
  const here = $derived(conversationHref(team, data.kind, data.name));
  // Someone's cache shows (whoever was last signed in, till Kolab says who is), and asks Kolab, with the session's cookie.
  const signedIn = $derived(!!session.cache.person);
  // A session works in one team: another team's address says so, and asks nothing.
  const elsewhere = $derived(session.me && session.me.kolab !== team ? session.me.kolab : undefined);
  let refused = $state('');

  // A conversation, opened at a message (`?message=`) or at its newest: a query of each.
  const at = $derived(data.message ?? undefined);
  const convo = createInfiniteQuery(() => ({ ...conversationQuery(() => session.api(), team, data.kind, data.name, at), enabled: signedIn && !elsewhere }));
  const messages = $derived(oldestFirst(convo.data));
  // Only the page it was opened at says how (a refetch from a newer page's cursor doesn't), so the message itself is what's looked for.
  const opened = $derived(convo.data?.pages.find((p) => p.opened)?.opened);
  const view = $derived(`${team}/${data.kind}/${data.name}@${at ?? 'newest'}`);

  /** goto, saying what it refused rather than throwing: Kit 3 rejects any URL that isn't one of this app's routes. */
  async function tryGoto(url: string) {
    refused = '';
    try { await goto(url); } catch (e) { refused = `goto refused ${url}: ${e instanceof Error ? e.message : String(e)}`; }
  }
</script>

<svelte:head><title>{data.kind === 'channel' ? '#' : ''}{data.name} · konnect</title></svelte:head>

<div class="conversation">
  <h1>{data.kind === 'channel' ? '#' : ''}{data.name}</h1>
  <p class="meta">
    Loaded <span data-testid="loads">{data.loads}</span> {data.loads === 1 ? 'time' : 'times'}{#if data.message}, at <span data-testid="at">{data.message}</span>{/if}.
    <a href={page.url.pathname + page.url.search} data-testid="self-link">This conversation again</a>
    <button type="button" onclick={() => goto(conversationHref(team, data.kind, data.name, { message: 'm7' }))} data-testid="goto-m7">Go to m7</button>
    <button type="button" onclick={() => goto(here, { replace: true })} data-testid="goto-newest">Newest</button>
    <button type="button" onclick={() => tryGoto(`${kolabHere() ?? 'https://kolab.konjir.com'}/`)} data-testid="goto-external">goto Kolab</button>
    <button type="button" onclick={() => tryGoto(`/${team}/c/thread/${data.name}`)} data-testid="goto-nonroute">goto a non-route</button>
  </p>
  {#if refused}<p role="alert" data-testid="refused">{refused}</p>{/if}

  {#if !signedIn}
    <p role="status" data-testid="signed-out">Not signed in. <a href="/sign-in?next={encodeURIComponent(page.url.pathname + page.url.search)}">Sign in</a></p>
  {:else if elsewhere}
    <p role="status" data-testid="elsewhere">You're signed in to {elsewhere}, not {team}.</p>
  {:else if convo.isError && !convo.data}
    <p role="alert" data-testid="error">Couldn't read this conversation: {convo.error?.message}</p>
  {:else if convo.isPending}
    <p role="status" data-testid="loading">Loading…</p>
  {:else}
    {#if opened === 'missing'}<p role="status" data-testid="missing">That message isn't in this conversation: here is its newest.</p>{/if}
    <MessageList
      {messages}
      {at}
      {view}
      hasOlder={convo.hasNextPage}
      hasNewer={convo.hasPreviousPage}
      loadingOlder={convo.isFetchingNextPage}
      loadingNewer={convo.isFetchingPreviousPage}
      loadOlder={() => void convo.fetchNextPage()}
      loadNewer={() => void convo.fetchPreviousPage()}
      jumpToNewest={() => goto(here, { replace: true })}
    />
  {/if}
</div>

<style>
  .conversation { display: flex; flex-direction: column; height: calc(100dvh - 9rem); min-height: 20rem; }
  h1 { margin: 0 0 0.25rem; }
  .meta { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; font-size: 0.85rem; margin: 0 0 0.5rem; }
</style>
