/**
 * The server cache and live updates, for TanStack Query 6 for Svelte (runes), as
 * apps/konnect-mobile/src/team/live.tsx and hooks.ts have them for React:
 *
 * - The cache holds what konnect said, per team: every query key starts with the team's name.
 * - It is kept in IndexedDB (idbPersister), so the last of everything shows at once and offline;
 *   what comes from konnect replaces it.
 * - Each team the app shows holds one `subscriptions/listen` stream (mcp.ts's listen) on the
 *   person's answers and their agents' resource. Updates are gathered (liveUpdates), and each
 *   burst answered once by what it can have changed (docs/plans/konnect-streamline.md, 1.1 and
 *   1.4): an update of the answers re-reads the lists that count unread and whatever else of the
 *   team is on screen, a conversation on screen only what is newer than it holds (newerInto), and
 *   whoami, the members and the person's teams only once they are stale (onAnswersUpdate); one of
 *   the agents' resource, the agents' status, their lists of conversations, what is newer of
 *   one of their conversations on screen, and what registered for it (onAgentsUpdate). A
 *   stream opened re-reads everything on screen, its searches aside (onTeamUpdate).
 *
 * `@konjir/konnect-client/query`: an app imports it where it keeps the cache.
 */
import type { InfiniteData, QueryClient, QueryClientConfig, QueryKey } from '@tanstack/svelte-query';
import { UNREAD_COUNT_CEILING, isDeletedActor, type Channel, type Conversation, type MyTeams } from '@konjir/types';
import type { PersistedClient, Persister } from '@tanstack/svelte-query-persist-client';
import { createStore, del, get, set } from 'idb-keyval';
import { conversationPage, type ConversationKind, type ConversationPageOf, type KonnectApi, type Msg, type PageAt } from './api.ts';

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
  /**
   * One of the person's own agents' direct conversations (konjir_list_agent_conversations), and one
   * of them with a member, read from its newest or, with `around`, opened at that message (an
   * infinite query). Neither is a conversation of the person's own (conversationOfKey): an update of
   * their agents' resource re-reads them (whenAgentsUpdate), never one of their answers.
   */
  agentConversations: (team: string, agent: string) => [team, 'agent-conversations', agent] as const,
  agentConversation: (team: string, agent: string, other: string, around?: string) =>
    [team, 'agent-conversation', agent, other, ...(around ? ['around', around] : [])] as readonly string[],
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
  /** The person's Activity, newest first, each row with its window (an infinite query: a live update re-reads its pages). */
  activity: (team: string) => [team, 'activity'] as const,
  /** A message's replies, oldest first (an infinite query): re-read by a live update while on screen. */
  replies: (team: string, message: string, cleared = false) => [team, 'replies', message, ...(cleared ? ['cleared'] : [])] as readonly string[],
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

/**
 * One of the person's own agents' conversations with a member, as conversationQuery pages the
 * person's own: newest page first, or opened at `around`, paging both ways. Read only: konnect
 * marks nothing read for the agent.
 */
export function agentConversationQuery(api: (team: string) => Promise<KonnectApi>, team: string, agent: string, other: string, around?: string, named: string = agent) {
  return {
    queryKey: keys.agentConversation(team, agent, other, around),
    // What konnect is asked for it by (`named`, `<owner>/<label>` where the caller knows them): a bare name is tried as a label of the person's first, so an agent labelled as another's actor is named would be read in its place.
    meta: { named },
    initialPageParam: (around ? { around } : {}) as PageAt,
    queryFn: async ({ pageParam }: { pageParam: PageAt }) => conversationPage(await api(team), 'dm', other, pageParam, named),
    getNextPageParam: (last: ConversationPageOf): PageAt | undefined => (last.next ? { cursor: last.next } : undefined),
    getPreviousPageParam: (first: ConversationPageOf): PageAt | undefined => (first.newer ? { cursor: first.newer } : undefined),
  };
}

/** A conversation's messages loaded so far, oldest first, as a list shows them top to bottom. */
export const oldestFirst = (data: { pages: ConversationPageOf[] } | undefined) => (data ? data.pages.toReversed().flatMap((p) => p.messages.toReversed()) : []);

/**
 * Everything of the team on screen re-read, its searches aside, and the person's teams, whose
 * unread and badge it may change: what a stream opened does (what was missed is unknown), and a
 * change made here whose reach is wide (a channel deleted, a conversation cleared).
 */
export const onTeamUpdate = (qc: QueryClient, team: string) => () => {
  void qc.invalidateQueries({ queryKey: keys.team(team), predicate: liveKeys });
  void qc.invalidateQueries({ queryKey: keys.myTeams() });
  for (const fn of agentsHooks.get(team) ?? []) fn();
};

/** A conversation's query's key, read back: its kind and name, and whether it holds what was cleared; undefined for any other key. */
export function conversationOfKey(key: QueryKey): { team: string; kind: ConversationKind; name: string; around: boolean; cleared: boolean } | undefined {
  const [team, kind, name, ...rest] = key;
  if (typeof team !== 'string' || (kind !== 'channel' && kind !== 'dm') || typeof name !== 'string') return undefined;
  return { team, kind, name, around: rest[0] === 'around', cleared: rest.includes('cleared') };
}

/** Whether a query is of one of the person's agents' conversations (keys.agentConversations, keys.agentConversation): what their agents' resource is signalled for, and their answers never are. */
export const isAgentConversationKey = (q: { queryKey: QueryKey }) => q.queryKey[1] === 'agent-conversations' || q.queryKey[1] === 'agent-conversation';

/** One of an agent's conversations' query's key (keys.agentConversation), read back; undefined for any other key. */
export function agentConversationOfKey(key: QueryKey): { team: string; agent: string; other: string; around: boolean } | undefined {
  const [team, what, agent, other, ...rest] = key;
  if (typeof team !== 'string' || what !== 'agent-conversation' || typeof agent !== 'string' || typeof other !== 'string') return undefined;
  return { team, agent, other, around: rest[0] === 'around' };
}

/** Whether an update of the answers invalidates this query of the team: not a search, whoami, the members, a conversation or one of an agent's (onAnswersUpdate). */
const rereadOnAnswers = (q: { queryKey: QueryKey }) => {
  const what = q.queryKey[1];
  return liveKeys(q) && what !== 'me' && what !== 'members' && !conversationOfKey(q.queryKey) && !isAgentConversationKey(q);
};

/**
 * A conversation's pages with `page`, the messages newer than those it held (`after` its newest),
 * put into its first page, newest first, each once: the older pages as they were. The first page
 * takes `page`'s `newer`, so a burst larger than a page is paged on from there. Of a page read
 * after a message no longer the newest held (another read answered first), only what is newer than
 * the newest is put in, and of one that ends short of it, nothing: ids sort as they were sent.
 */
export function newerInto(data: ConversationData, page: ConversationPageOf): ConversationData {
  const [first, ...rest] = data.pages;
  if (!first) return data;
  const newest = first.messages[0]?.id ?? '';
  const added = page.messages.filter((m) => m.id > newest);
  if (!added.length) return data;
  return { ...data, pages: [{ ...first, messages: [...added, ...first.messages], newer: page.newer ?? undefined }, ...rest] };
}

/**
 * Reads what is newer than a conversation's query holds and puts it in (newerInto), and gives it
 * back: one request.
 * A query with nothing yet, or whose first page has a `newer` (opened at a message, not yet paged
 * to its newest), reads nothing: it is marked stale, or pages on from there as it is read.
 */
export async function readNewer(qc: QueryClient, api: (team: string) => Promise<KonnectApi>, key: QueryKey): Promise<Msg[]> {
  const c = conversationOfKey(key);
  const data = qc.getQueryData<ConversationData>(key);
  const first = data?.pages[0];
  if (!c || !data || !first) { await qc.invalidateQueries({ queryKey: key, exact: true }); return []; }
  if (first.newer) return [];
  const newest = first.messages[0]?.id;
  if (!newest) { await qc.invalidateQueries({ queryKey: key, exact: true }); return []; }
  let page: ConversationPageOf;
  try {
    page = await conversationPage(await api(c.team), c.kind, c.name, { after: newest, ...(c.cleared ? { cleared: true } : {}) });
  } catch {
    // Its newest gone (a message removed with its sender's account): read it whole again.
    await qc.invalidateQueries({ queryKey: key, exact: true });
    return [];
  }
  qc.setQueryData<ConversationData>(key, (was) => (was ? newerInto(was, page) : was));
  return page.messages;
}

/**
 * readNewer for one of the person's agents' conversations (agentConversationQuery), as the agent
 * has it: one request for what is newer than its first page, whatever pages are held behind it.
 */
export async function readNewerOfAgent(qc: QueryClient, api: (team: string) => Promise<KonnectApi>, key: QueryKey): Promise<Msg[]> {
  const c = agentConversationOfKey(key);
  const data = qc.getQueryData<ConversationData>(key);
  const first = data?.pages?.[0];
  if (!c || !data || !first) { await qc.invalidateQueries({ queryKey: key, exact: true }); return []; }
  if (first.newer) return [];
  const newest = first.messages[0]?.id;
  if (!newest) { await qc.invalidateQueries({ queryKey: key, exact: true }); return []; }
  const named = qc.getQueryCache().find({ queryKey: key, exact: true })?.meta?.named;
  let page: ConversationPageOf;
  try {
    page = await conversationPage(await api(c.team), 'dm', c.other, { after: newest }, typeof named === 'string' ? named : c.agent);
  } catch {
    await qc.invalidateQueries({ queryKey: key, exact: true });
    return [];
  }
  qc.setQueryData<ConversationData>(key, (was) => (was ? newerInto(was, page) : was));
  return page.messages;
}

/**
 * Whether a conversation's query stops short of its newest: more came at once than a page holds
 * (newerInto), and it hasn't been paged through; or was paged through, so its own refetch starts
 * from a page that was short, and stops short again once more than a page has come since.
 */
export const shortOfNewest = (qc: QueryClient, key: QueryKey) => {
  const data = qc.getQueryData<ConversationData>(key);
  return !!data?.pages[0]?.newer || !!data?.pageParams[0]?.cursor;
};

/** How long readNewest waits for konnect: a connection that died while a phone slept answers nothing at all. */
const NEWEST_MS = 12_000;

/**
 * Reads a conversation again from its newest, in place of the pages held, whose first may stop
 * short of it (shortOfNewest): what "Jump to the newest" does where the address is its newest's
 * already. Throws if konnect can't be read, or doesn't answer in `ms` (an answer after that is
 * dropped), the pages held as they were.
 */
export async function readNewest(qc: QueryClient, api: (team: string) => Promise<KonnectApi>, key: QueryKey, ms = NEWEST_MS): Promise<void> {
  const c = conversationOfKey(key);
  if (!c || c.around) return;
  const at: PageAt = c.cleared ? { cleared: true } : {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('konnect didn\'t answer in time')), ms); });
  let page: ConversationPageOf;
  try {
    page = await Promise.race([api(c.team).then((k) => conversationPage(k, c.kind, c.name, at)), late]);
  } finally { clearTimeout(timer); }
  // A read under way (an older or newer page, a live update's) would put back what this replaces.
  // Not waited for: the cancel is done at once, and a list told of it before the new pages are in
  // would ask for its next page again.
  void qc.cancelQueries({ queryKey: key, exact: true });
  qc.setQueryData<ConversationData>(key, { pages: [page], pageParams: [at] });
}

/**
 * What an update of the person's answers does (1.1): reads only what is newer of each
 * conversation on screen, and marks the others stale; then re-reads the lists that count unread
 * (the channels, the conversations) and whatever else of the team is on screen but its searches,
 * and marks the rest stale; and reads whoami, the members and the person's teams again only if they are stale
 * (older than 30 seconds), which no signal is about.
 */
export const onAnswersUpdate = (qc: QueryClient, team: string, api: (team: string) => Promise<KonnectApi>) => async () => {
  const conversations = qc.getQueryCache().findAll({ queryKey: keys.team(team), predicate: (q) => !!conversationOfKey(q.queryKey) });
  const shown = conversations.filter((q) => q.isActive() && q.state.data !== undefined);
  for (const q of conversations) if (!shown.includes(q)) void qc.invalidateQueries({ queryKey: q.queryKey, exact: true, refetchType: 'none' });
  // What is newer first, then the counts: a screen that marks what it shows read sees the messages
  // before the count that says they are unread, so it marks up to the newest of them, once.
  const came = (await Promise.all(shown.map((q) => readNewer(qc, api, q.queryKey)))).flat();
  await Promise.all([
    qc.invalidateQueries({ queryKey: keys.team(team), predicate: rereadOnAnswers }),
    ...[keys.me(team), keys.members(team), keys.myTeams()].map((queryKey) => qc.refetchQueries({ queryKey, exact: true, stale: true, type: 'active' })),
  ]);
  // The team's counts among the person's teams (the app's badge), from the lists just read.
  teamCountsInto(qc, team);
  // Someone the members don't name writing since they were read (a new member): the members are read again.
  const members = qc.getQueryState<{ members: { actor: string }[] }>(keys.members(team));
  if (members?.data) {
    const named = new Set(members.data.members.map((x) => x.actor));
    const read = new Date(members.dataUpdatedAt).toISOString();
    const writers = [
      ...came.map((x) => x.from),
      ...(qc.getQueryData<{ conversations: Conversation[] }>(keys.conversations(team))?.conversations.filter((c) => c.last_at > read).map((c) => c.with) ?? []),
    ];
    if (writers.some((a) => !named.has(a) && !isDeletedActor(a))) await qc.invalidateQueries({ queryKey: keys.members(team), exact: true });
  }
};

/**
 * The team's entry among the person's teams, its unread, mentions and badge, from the channels and
 * the conversations the cache holds, as konnect counts them (konjir_list_my_teams): so the app's
 * badge drops with the person's unread without asking for their teams again.
 */
export function teamCountsInto(qc: QueryClient, team: string) {
  const channels = qc.getQueryData<{ channels: Channel[] }>(keys.channels(team))?.channels;
  const conversations = qc.getQueryData<{ conversations: Conversation[] }>(keys.conversations(team))?.conversations;
  if (!channels || !conversations) return;
  const dms = conversations.reduce((n, c) => n + c.unread, 0);
  const counts = {
    unread: Math.min(dms + channels.reduce((n, c) => n + (c.following ? c.unread : 0), 0), UNREAD_COUNT_CEILING),
    mentions: Math.min(channels.reduce((n, c) => n + c.mentions, 0), UNREAD_COUNT_CEILING),
    badge: Math.min(dms + channels.reduce((n, c) => n + (c.following ? c.unread : c.mentions), 0), UNREAD_COUNT_CEILING),
  };
  qc.setQueryData<MyTeams>(keys.myTeams(), (was) => {
    const t = was?.teams.find((x) => x.team === team);
    if (!was || !t || (t.unread === counts.unread && t.mentions === counts.mentions && t.badge === counts.badge)) return was;
    return { ...was, teams: was.teams.map((x) => (x === t ? { ...x, ...counts } : x)) };
  });
}

/** What registered for an update of each team's agents' resource (onAgentsUpdate). */
const agentsHooks = new Map<string, Set<() => void>>();

/**
 * Registers `fn` to run on each update of `team`'s agents' resource (1.4), and when a stream opens:
 * Activity's store, say, re-reading the agents' conversations it holds. Returns what unregisters it.
 */
export function whenAgentsUpdate(team: string, fn: () => void): () => void {
  let set = agentsHooks.get(team);
  if (!set) agentsHooks.set(team, set = new Set());
  set.add(fn);
  return () => {
    set.delete(fn);
    if (!set.size && agentsHooks.get(team) === set) agentsHooks.delete(team);
  };
}

/**
 * What an update of the person's agents' resource does (1.4): re-reads the agents' status, their
 * lists of conversations and what registered for it; of an agent's conversation on screen it
 * reads only what is newer (readNewerOfAgent, given `api`), as an update of the answers does of
 * the person's own, so pages read behind it aren't read again at every message. The rest are
 * marked stale. Nothing else.
 */
export const onAgentsUpdate = (qc: QueryClient, team: string, api?: (team: string) => Promise<KonnectApi>) => () => {
  void qc.invalidateQueries({ queryKey: keys.myAgents(team), exact: true });
  const reading = api ? qc.getQueryCache().findAll({ queryKey: keys.team(team), predicate: (q) => !!agentConversationOfKey(q.queryKey) && q.isActive() && q.state.data !== undefined }) : [];
  for (const q of reading) void readNewerOfAgent(qc, api!, q.queryKey);
  void qc.invalidateQueries({ queryKey: keys.team(team), predicate: (q) => isAgentConversationKey(q) && !reading.includes(q) });
  for (const fn of agentsHooks.get(team) ?? []) fn();
};

/** Which of the person's resources an update is of: their agents' (konjir://agents/…), or their answers. */
export const isAgentsUri = (uri: string) => uri.startsWith('konjir://agents/');

/** How long a burst of updates is gathered: from its first, WAIT_MS while more come, MOST_MS at most. */
export const GATHER = { waitMs: 250, mostMs: 1_000 } as const;

/**
 * A team's live updates, gathered (1.1): the first of a burst starts a wait of 250 ms, each after
 * it waits again, a second at most from the first, and the burst is answered once, by the rule of
 * each kind of resource it held. `update()` with no resource (a stream opened) re-reads everything,
 * at once.
 */
export function liveUpdates(qc: QueryClient, team: string, api: (team: string) => Promise<KonnectApi>, gather: { waitMs: number; mostMs: number } = GATHER) {
  let answers = false;
  let agents = false;
  let all = false;
  let first = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    const [an, ag, everything] = [answers, agents, all];
    answers = agents = all = false;
    if (everything) return onTeamUpdate(qc, team)();
    if (an) void onAnswersUpdate(qc, team, api)();
    if (ag) onAgentsUpdate(qc, team, api)();
  };
  return {
    update(uri?: string) {
      // A stream opened: everything at once, what was gathered with it, since what was missed is unknown.
      if (uri === undefined) { clearTimeout(timer); all = true; return flush(); }
      if (isAgentsUri(uri)) agents = true;
      else answers = true;
      const now = Date.now();
      if (timer === undefined) first = now;
      clearTimeout(timer);
      timer = setTimeout(flush, Math.max(0, Math.min(gather.waitMs, first + gather.mostMs - now)));
    },
    stop() { clearTimeout(timer); timer = undefined; answers = agents = all = false; },
  };
}

/**
 * A conversation marked read here (konjir_mark_channel_read or konjir_mark_messages_read answered):
 * its unread set to none in the lists the cache holds, and taken off the person's teams' counts,
 * with nothing read again. konnect's signal of the mark still comes, and is answered as any update.
 */
export function markedRead(qc: QueryClient, team: string, kind: ConversationKind, name: string) {
  let cleared = { unread: 0, mentions: 0, badge: 0 };
  if (kind === 'channel') {
    qc.setQueryData<{ channels: Channel[] }>(keys.channels(team), (was) => was && {
      ...was,
      channels: was.channels.map((c) => {
        if (c.channel !== name || (!c.unread && !c.mentions)) return c;
        cleared = { unread: c.unread, mentions: c.mentions, badge: c.following ? c.unread : c.mentions };
        return { ...c, unread: 0, unread_more: false, mentions: 0, mentions_more: false };
      }),
    });
  } else {
    qc.setQueryData<{ conversations: Conversation[] }>(keys.conversations(team), (was) => was && {
      ...was,
      conversations: was.conversations.map((c) => {
        if (c.with !== name || !c.unread) return c;
        cleared = { unread: c.unread, mentions: 0, badge: c.unread };
        return { ...c, unread: 0, unread_more: false };
      }),
    });
  }
  if (!cleared.unread && !cleared.mentions) return;
  qc.setQueryData<MyTeams>(keys.myTeams(), (was) => was && {
    ...was,
    teams: was.teams.map((t) => (t.team !== team ? t : {
      ...t,
      unread: Math.max(0, t.unread - cleared.unread), mentions: Math.max(0, t.mentions - cleared.mentions), badge: Math.max(0, t.badge - cleared.badge),
    })),
  });
}
