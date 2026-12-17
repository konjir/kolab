/**
 * The server cache and live updates, for TanStack Query 6 for Svelte (runes), as
 * apps/konnect-mobile/src/team/live.tsx and hooks.ts have them for React:
 *
 * - The cache holds what konnect said, per team: every query key starts with the team's name.
 * - It is kept in IndexedDB (idbPersister), so the last of everything shows at once and offline;
 *   what comes from konnect replaces it.
 * - Each team the app shows holds one `subscriptions/listen` stream (mcp.ts's listen); each
 *   update invalidates the team's queries, which re-read: all but its searches, each a search the
 *   server limits a minute (liveKeys).
 *
 * `@konjir/konnect-client/query`: an app imports it where it keeps the cache.
 */
import type { InfiniteData, QueryClient, QueryClientConfig, QueryKey } from '@tanstack/svelte-query';
import type { PersistedClient, Persister } from '@tanstack/svelte-query-persist-client';
import { createStore, del, get, set } from 'idb-keyval';
import { conversationPage, type ConversationKind, type ConversationPageOf, type KonnectApi, type PageAt } from './api.ts';

const WEEK_MS = 7 * 24 * 60 * 60_000;

/** The cache's settings, as konnect-mobile's: `new QueryClient(QUERY_CLIENT)` (only types are imported here, so this module loads without Svelte's compiler). */
export const QUERY_CLIENT: QueryClientConfig = {
  defaultOptions: { queries: { staleTime: 30_000, gcTime: WEEK_MS, retry: 1, networkMode: 'offlineFirst' } },
};

/** How long a persisted cache is good for, and what makes an older shape of it be thrown away. */
export const PERSIST = { maxAge: WEEK_MS, buster: 'v1' } as const;

/**
 * A persister to IndexedDB (database `konnect`, store `query-cache`), one entry per `key` (a
 * person's, so two people's caches never mix), stored as structured clones rather than JSON. It
 * writes at most every `throttleMs`, the newest state winning; `retire` (on signing out) stops its
 * writes, waits for one on its way, and removes the entry.
 */
export function idbPersister(key: string, opts: { throttleMs?: number; dbName?: string } = {}): Persister & { retire(): Promise<void> } {
  const store = createStore(opts.dbName ?? 'konnect', 'query-cache');
  const throttleMs = opts.throttleMs ?? 1_000;
  let latest: PersistedClient | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<unknown> = Promise.resolve();
  let retired = false;
  const flush = () => {
    timer = undefined;
    if (retired || !latest) return;
    const value = latest;
    latest = undefined;
    // Svelte's state proxies can't be cloned: a JSON round trip leaves plain data, as konnect sent it.
    writing = set(key, JSON.parse(JSON.stringify(value)), store).catch(() => undefined);
  };
  return {
    persistClient(client) {
      if (retired) return;
      latest = client;
      timer ??= setTimeout(flush, throttleMs);
    },
    restoreClient: () => get<PersistedClient>(key, store),
    removeClient: () => del(key, store),
    async retire() {
      retired = true;
      clearTimeout(timer);
      await writing;
      await del(key, store);
    },
  };
}

/** Each query's key: the team's name first, so one update re-reads all of a team's. */
export const keys = {
  team: (team: string) => [team] as const,
  me: (team: string) => [team, 'me'] as const,
  /** The person's teams (konjir_list_my_teams), which belong to no one team: '' is no team's name. */
  myTeams: () => ['', 'teams'] as const,
  channels: (team: string) => [team, 'channels'] as const,
  members: (team: string) => [team, 'members'] as const,
  /** The person's own agents' status (konjir_list_my_agents_status). */
  myAgents: (team: string) => [team, 'my-agents'] as const,
  conversations: (team: string) => [team, 'conversations'] as const,
  answers: (team: string) => [team, 'answers'] as const,
  notificationPrefs: (team: string) => [team, 'notification-prefs'] as const,
  /** For the team's owner: its open invitations. */
  invitations: (team: string) => [team, 'invitations'] as const,
  /**
   * The person's instructions, profiles and memory, as read in `team` (each key `[team, 'config', …]`):
   * `what` names the read, and its arguments follow, so a write re-reads them all.
   */
  config: (team: string, ...what: (string | number)[]) => [team, 'config', ...what] as const,
  /** What mentions the person, channel messages and direct messages to them, newest first (an infinite query: a live update re-reads its pages). */
  mentions: (team: string) => [team, 'mentions'] as const,
  /** The person's Activity, newest first, each row with its window (an infinite query: a live update re-reads its pages). */
  activity: (team: string) => [team, 'activity'] as const,
  /** A search's results: never re-read by a live update (liveKeys). */
  search: (team: string, q: string, where?: string) => [team, 'search', q, where ?? ''] as const,
  /** A conversation, read from its newest; or, with `around`, opened at that message (a query of its own). */
  conversation: (team: string, kind: ConversationKind, name: string, around?: string, cleared = false) =>
    [team, kind, name, ...(around ? ['around', around] : []), ...(cleared ? ['cleared'] : [])] as readonly string[],
};

/** The queries a live update re-reads: a team's, but for its searches (`[team, 'search', …]`). */
export const liveKeys = (q: { queryKey: QueryKey }) => q.queryKey[1] !== 'search';

export type ConversationData = InfiniteData<ConversationPageOf, PageAt>;

/**
 * A conversation's messages as an infinite query, newest page first, 50 a page; with `around`,
 * opened at that message, paging both ways from there: older pages after it (fetchNextPage,
 * through `next`), newer ones before it (fetchPreviousPage, through `newer`), so the pages stay
 * newest first. A live update re-reads every page loaded, so what is new shows once its page is.
 */
export function conversationQuery(api: (team: string) => Promise<KonnectApi>, team: string, kind: ConversationKind, name: string, around?: string, cleared = false) {
  // `cleared`: a DM with what the person cleared from it too (Show earlier messages), a query of its own.
  const c = cleared ? { cleared: true } : {};
  return {
    queryKey: keys.conversation(team, kind, name, around, cleared),
    initialPageParam: (around ? { around, ...c } : c) as PageAt,
    queryFn: async ({ pageParam }: { pageParam: PageAt }) => conversationPage(await api(team), kind, name, pageParam),
    getNextPageParam: (last: ConversationPageOf): PageAt | undefined => (last.next ? { cursor: last.next, ...c } : undefined),
    getPreviousPageParam: (first: ConversationPageOf): PageAt | undefined => (first.newer ? { cursor: first.newer, ...c } : undefined),
  };
}

/** A conversation's messages loaded so far, oldest first, as a list shows them top to bottom. */
export const oldestFirst = (data: { pages: ConversationPageOf[] } | undefined) => (data ? data.pages.toReversed().flatMap((p) => p.messages.toReversed()) : []);

/** What a live update does: re-reads the team's queries but its searches, and the person's teams, whose unread and badge it may change. */
export const onTeamUpdate = (qc: QueryClient, team: string) => () => {
  void qc.invalidateQueries({ queryKey: keys.team(team), predicate: liveKeys });
  void qc.invalidateQueries({ queryKey: keys.myTeams() });
};
