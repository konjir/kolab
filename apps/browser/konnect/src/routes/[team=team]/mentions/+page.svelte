<!--
  Mentions (`/<team>/mentions`), Activity's list view (docs/plans/konnect-activity-grid.md):
  everything that mentions you, read or not, newest first, from konjir_list_mentions: channel
  messages that mention you, and direct messages to you, each an implied mention. A page at a time
  as you scroll; a long list, so it is virtualized (virtualizer.svelte.ts): only the rows on screen
  are in the page. Each opens its conversation at the message; one still unread is bold. Activity's
  header switches between the grid and this, and the choice is remembered (activity-view.ts).
-->
<script lang="ts">
  import { Avatar, Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { createInfiniteQuery } from '@tanstack/svelte-query';
  import ActivityViews from '#lib/ActivityViews.svelte';
  import ListRow from '#lib/ListRow.svelte';
  import { isGone, senderName } from '#lib/names.ts';
  import { meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { conversationHref } from '#lib/routes.ts';
  import { session } from '#lib/session.svelte.ts';
  import { quoteOf, shortWhen } from '#lib/thread.ts';
  import { createVirtualizer } from '#lib/virtualizer.svelte.ts';

  let { data } = $props();
  const members = membersQuery(() => data.team);
  const me = meQuery(() => data.team);
  const mentions = createInfiniteQuery(() => ({
    queryKey: keys.mentions(data.team),
    enabled: !!session.cache.person,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => (await session.api(data.team)).mentions(pageParam),
    getNextPageParam: (last: { next?: string | null }) => last.next ?? undefined,
  }));
  const items = $derived(mentions.data?.pages.flatMap((p) => p.mentions) ?? []);

  let scroller = $state<HTMLElement | null>(null);
  const list = createVirtualizer(() => ({
    count: items.length,
    getScrollElement: () => scroller,
    estimateSize: () => 72,
    overscan: 8,
    getItemKey: (i: number) => items[i]?.id ?? i,
  }));
  // The next page, once the last rows loaded come near the screen.
  $effect(() => {
    const last = list.items.at(-1);
    if (last && last.index >= items.length - 10 && mentions.hasNextPage && !mentions.isFetchingNextPage) void mentions.fetchNextPage();
  });
</script>

<svelte:head><title>Mentions · {data.team} · konnect</title></svelte:head>

<section class="k-screen bare" data-testid="mentions">
  <header class="head">
    <h1 class="k-title">Activity</h1>
    <ActivityViews team={data.team} actor={me.data?.actor ?? session.me?.actor} here="list" />
  </header>
  <div class="scroller" bind:this={scroller} data-testid="mentions-list" data-count={items.length}>
    <div class="body">
      {#if mentions.error}<p class="k-problem" role="alert">{mentions.error.message}</p>{/if}
      {#if mentions.isPending}<p class="k-hint">Reading…</p>{/if}
      {#if mentions.data && items.length === 0}<p class="k-hint" data-testid="mentions-empty">No one has mentioned you or sent you a message yet.</p>{/if}
      <div class="sizer" style:height="{list.totalSize}px">
        {#each list.items as row (row.key)}
          {@const m = items[row.index]!}
          {@const sender = members.data?.members.find((x) => x.actor === m.from)}
          {@const href = m.kind === 'channel' ? conversationHref(data.team, 'channel', m.channel, { message: m.id })
            : isGone(m.from, m.from_deleted) ? undefined : conversationHref(data.team, 'dm', m.from, { message: m.id })}
          <div class="row" data-index={row.index} data-kind={m.kind} style:transform="translateY({row.start}px)" {@attach list.measure}>
            <ListRow {href} testid="mention-{m.id}" unread={m.unread}
              title={m.kind === 'channel' ? `${senderName(m, members.data?.members)} in #${m.channel}` : `${senderName(m, members.data?.members)}, to you`}
              subtitle={quoteOf(m.message, 140)} time={shortWhen(m.sent_at)}>
              {#snippet leading()}
                <span class="who">
                  <Avatar name={sender?.kind === 'agent' ? (sender.owner ?? m.from) : m.from} agent={sender?.kind === 'agent'} size={40} />
                  <span class="mark"><Icon name={m.kind === 'channel' ? 'mention' : 'message'} size={10} weight={2.4} /></span>
                </span>
              {/snippet}
            </ListRow>
          </div>
        {/each}
      </div>
      {#if mentions.isFetchingNextPage}<p class="k-hint">Reading more…</p>{/if}
    </div>
  </div>
</section>

<style>
  .k-screen.bare { display: flex; flex-direction: column; overflow: hidden; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 16px 8px; border-bottom: 1px solid var(--line); }
  .scroller { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; }
  .body { box-sizing: border-box; max-width: 760px; margin: 0 auto; padding: 8px 16px 40px; }
  .sizer { position: relative; width: 100%; }
  .row { position: absolute; top: 0; left: 0; width: 100%; }
  .who { position: relative; display: inline-flex; flex: none; }
  .mark { position: absolute; right: -3px; bottom: -3px; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface-raised); background: var(--accent); color: var(--on-accent); }
</style>
