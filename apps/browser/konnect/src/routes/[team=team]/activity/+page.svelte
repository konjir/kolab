<!--
  Activity (docs/plans/konnect-activity-grid.md): a grid of the moments the person was addressed,
  newest first, read or not (ActivityGrid), from konjir_list_activity a page at a time, each row
  with its conversation's messages around it. Nothing here marks anything read. Its header switches
  to the list of mentions (`/<team>/mentions`), which the person's choice remembers (and which opens
  in place of this one while it is their choice); under it, a line for channel messages past an
  agent's reply cap, which aren't mentions, leading to their list.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { createInfiniteQuery } from '@tanstack/svelte-query';
  import type { ActivityRow } from '@konjir/types';
  import { activityOf } from '#lib/activity.ts';
  import { activityStore } from '#lib/activity-store.svelte.ts';
  import { chosenView } from '#lib/activity-view.ts';
  import ActivityGrid from '#lib/ActivityGrid.svelte';
  import ActivityViews from '#lib/ActivityViews.svelte';
  import { answersQuery, meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { cappedHref, teamHref } from '#lib/routes.ts';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const me = meQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const answers = answersQuery(() => data.team);
  const actor = $derived(me.data?.actor ?? session.me?.actor);

  // The list, while it is the person's choice.
  $effect(() => { if (actor && chosenView(actor) === 'list') void goto(teamHref(data.team, 'mentions'), { replace: true }); });

  // The signed-in person's own, in this team: it holds their direct messages.
  const store = $derived(activityStore(session.me?.actor ?? session.cache.person ?? '', data.team, () => session.api(data.team)));
  const activity = createInfiniteQuery(() => ({
    queryKey: keys.activity(data.team),
    enabled: !!session.cache.person,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => (await session.api(data.team)).activity(pageParam),
    getNextPageParam: (last: { next?: string | null }) => last.next ?? undefined,
  }));
  // Each row once, though a page re-read after new rows came may repeat the one before's last.
  const rows = $derived.by(() => {
    const seen = new Set<string>();
    const out: ActivityRow[] = [];
    for (const p of activity.data?.pages ?? []) for (const r of p.rows) if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
    return out;
  });
  // Each read of the rows puts their windows in the store; a read after the first is live. Another
  // store (another person's, or one let go) starts again from the rows as they are.
  let readAt = 0;
  let readInto: typeof store | undefined;
  $effect(() => {
    const at = activity.dataUpdatedAt;
    const s = store;
    if (s !== readInto) { readInto = s; readAt = 0; }
    if (!activity.data || at === readAt) return;
    const live = readAt !== 0;
    readAt = at;
    s.addRows(rows, live);
  });

  const capped = $derived(activityOf(answers.data).filter((a) => a.kind === 'capped').length);
</script>

<svelte:head><title>Activity · {data.team} · konnect</title></svelte:head>

<section class="k-screen bare" data-testid="activity">
  <header class="head">
    <h1 class="k-title">Activity</h1>
    <ActivityViews team={data.team} {actor} here="grid" />
  </header>
  {#if capped > 0}
    <a class="capped" href={cappedHref(data.team)} data-testid="capped-line"><Icon name="capped" size={14} weight={2.2} />{capped} message{capped === 1 ? '' : 's'} went past an agent's reply cap</a>
  {/if}
  {#if activity.error}<p class="k-problem state" role="alert">{activity.error.message}</p>{/if}
  {#if activity.isPending}<p class="k-hint state" role="status">Reading…</p>{/if}
  {#if activity.data && rows.length === 0}
    <p class="k-hint state" data-testid="activity-empty">No one has mentioned you, replied to you or written to you yet.</p>
  {:else if activity.data}
    <ActivityGrid team={data.team} {rows} {store} members={members.data?.members} me={actor}
      hasMore={activity.hasNextPage} loadingMore={activity.isFetchingNextPage} loadMore={() => void activity.fetchNextPage()} />
  {/if}
</section>

<style>
  .k-screen.bare { display: flex; flex-direction: column; overflow: hidden; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 16px 8px; border-bottom: 1px solid var(--line); }
  .capped { display: flex; align-items: center; gap: 6px; padding: 8px 16px; border-bottom: 1px solid var(--line); color: var(--stale); font-size: var(--fs-sm); font-weight: 600; text-decoration: none; }
  .capped:hover { background: var(--accent-soft); }
  .capped:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .state { padding: 16px; }
</style>
