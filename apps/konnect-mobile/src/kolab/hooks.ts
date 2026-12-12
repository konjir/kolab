/** A team's data as queries, keyed `[team, …]` so a live update re-reads all of them (live.tsx). */
import { useMemo } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { Member } from '@konjir/types';
import { useAuth } from '@/auth/AuthProvider';
import { kolab, KolabLacks, KolabRefused, type KolabApi, type PageAt } from './api';
import { agentsApi, readersOf, type AgentsApi } from './agents';
import { configApi, type ConfigApi, type ConfigLayer, type ConfigTarget } from './agent-config';
import { CAN_PAIR, hostsApi, pairedHosts, pairingOf, type Host, type HostsApi, type Mine } from './hosts';
import { questionsApi, type QuestionsApi } from './questions';
import { searchBudget, type SearchResult } from './search';
import type { Msg } from './thread';

/** The API for `team`, on its shared connection. */
export function useApi() {
  const auth = useAuth();
  return async (team: string): Promise<KolabApi> => kolab(await auth.client(team));
}

export function useMe(team: string | undefined) {
  const api = useApi();
  return useQuery({ queryKey: [team, 'me'], enabled: !!team, staleTime: Infinity, queryFn: async () => (await api(team!)).whoami() });
}

export function useChannels(team: string | undefined) {
  const api = useApi();
  return useQuery({ queryKey: [team, 'channels'], enabled: !!team, queryFn: async () => (await api(team!)).channels() });
}

export function useMembers(team: string | undefined) {
  const api = useApi();
  return useQuery({ queryKey: [team, 'members'], enabled: !!team, queryFn: async () => (await api(team!)).members() });
}

/** What waits for the person: unread DMs and channel messages (the answers resource). */
export function useAnswers(team: string | undefined) {
  const api = useApi();
  const me = useMe(team);
  const uri = me.data?.subscribe.find((u) => u.startsWith('konjir://answers/'));
  return useQuery({ queryKey: [team, 'answers'], enabled: !!team && !!uri, queryFn: async () => (await api(team!)).answers(uri!) });
}

/** The person's direct conversations, newest first (S3). */
export function useConversations(team: string | undefined) {
  const api = useApi();
  return useQuery({ queryKey: [team, 'conversations'], enabled: !!team, queryFn: async () => (await api(team!)).conversations() });
}

export type ConversationKind = 'channel' | 'dm';

/**
 * A page of a conversation as its screen keeps it, newest first: `next` toward older messages,
 * `newer` toward newer ones (once opened at a message). The page a conversation was opened at says
 * how (`opened`): `around` the message; or, from a Kolab without `around` (`lacking`), or one that
 * refused it (`missing`: no such message there), the newest, as before.
 */
export interface ConversationPageOf { messages: Msg[]; next?: string; newer?: string; readableBy: string[]; opened?: 'around' | 'lacking' | 'missing' }
type Read = (at?: PageAt) => Promise<Omit<ConversationPageOf, 'opened'>>;

/** The page at `at`: opened around a message as the Kolab can, else its newest, saying why. */
async function pageAt(at: PageAt | undefined, read: Read, opensAround: () => Promise<boolean>): Promise<ConversationPageOf> {
  if (!at?.around) return read(at);
  if (!(await opensAround())) return { ...(await read()), opened: 'lacking' };
  try {
    return { ...(await read(at)), opened: 'around' };
  } catch (e) {
    if (!(e instanceof KolabRefused)) throw e;
    return { ...(await read()), opened: 'missing' };
  }
}

/**
 * Both ways from where a conversation was opened: older pages after it (fetchNextPage, through
 * `next`), newer ones before it (fetchPreviousPage, through `newer`), so the pages stay newest first.
 */
const bothWays = {
  getNextPageParam: (last: ConversationPageOf): PageAt | undefined => (last.next ? { cursor: last.next } : undefined),
  getPreviousPageParam: (first: ConversationPageOf): PageAt | undefined => (first.newer ? { cursor: first.newer } : undefined),
};

/**
 * A conversation's messages, newest first, a page of 50 at a time; with `around`, a message's id,
 * opened at that message (its own key), paging both ways from there. A live update re-reads every
 * page from the newest one loaded, so what is new shows once its page is.
 */
export function useConversation(team: string, kind: ConversationKind, name: string, enabled = true, around?: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: around ? [team, kind, name, 'around', around] : [team, kind, name],
    enabled: !!team && enabled,
    initialPageParam: (around ? { around } : {}) as PageAt | undefined,
    queryFn: async ({ pageParam }) => {
      const k = await api(team);
      const read: Read = async (at) => {
        const page = kind === 'channel' ? await k.channelMessages(name, at) : await k.directMessages(name, at);
        return { messages: page.messages.map(toMsg), next: page.next ?? undefined, newer: page.newer ?? undefined, readableBy: readersOf(page.messages as { readable_by?: string[] }[]) };
      };
      return pageAt(pageParam, read, () => k.opensAround(kind));
    },
    ...bothWays,
  });
}

export const isAgent = (members: Member[] | undefined, actor: string) => members?.find((m) => m.actor === actor)?.kind === 'agent';

const toMsg = (m: { id: string; from: string; message: string; reply_to: string | null; sent_at: string; mentions?: string[] }): Msg =>
  ({ id: m.id, from: m.from, message: m.message, reply_to: m.reply_to, sent_at: m.sent_at, capped: (m as { capped?: boolean }).capped, ...(m.mentions ? { mentions: m.mentions } : {}) });

/** The owner tools for `team` (agents.ts), on its shared connection. */
export function useAgentsApi() {
  const auth = useAuth();
  return async (team: string): Promise<AgentsApi> => agentsApi(await auth.client(team));
}

/** null from a Kolab without the tools asked for: the app shows what it can without them. */
const orLacking = async <T,>(f: () => Promise<T>): Promise<T | null> => {
  try { return await f(); } catch (e) { if (e instanceof KolabLacks) return null; throw e; }
};

/** How often the app asks what the person's agents need: as often as an agent says its state. */
export const AGENT_STATUS_EVERY_MS = 30_000;

/** Each of the person's own agents: its state, what it did last, and what needs them. */
export function useAgentStatus(team: string | undefined) {
  const api = useAgentsApi();
  // Asked again every AGENT_STATUS_EVERY_MS while a screen shows it: what an agent says of itself
  // (blocked, failed) changes with no message, so nothing else would refresh it.
  return useQuery({ queryKey: [team, 'agents', 'status'], enabled: !!team, refetchInterval: AGENT_STATUS_EVERY_MS, queryFn: () => orLacking(async () => (await api(team!)).status()) });
}

/** An agent's messages and those to it (or all your agents', with no `agent`), newest first. */
export function useAgentActivity(team: string | undefined, agent?: string, enabled = true) {
  const api = useAgentsApi();
  return useInfiniteQuery({
    queryKey: [team, 'agents', 'activity', agent ?? '*'],
    enabled: !!team && enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => (await orLacking(async () => (await api(team!)).activity(agent, pageParam))) ?? { items: [], next: undefined, lacking: true },
    getNextPageParam: (last) => last.next,
  });
}

/** An agent's DMs, newest first. */
export function useAgentConversations(team: string | undefined, agent: string, enabled = true) {
  const api = useAgentsApi();
  return useQuery({ queryKey: [team, 'agents', 'conversations', agent], enabled: !!team && !!agent && enabled, queryFn: () => orLacking(async () => (await api(team!)).conversations(agent)) });
}

/** One of an agent's DMs, read as its owner: newest first, 50 at a time, or opened `around` a message, as useConversation. Reading it marks nothing read. */
export function useAgentConversation(team: string, agent: string | undefined, other: string, around?: string) {
  const api = useAgentsApi();
  return useInfiniteQuery({
    queryKey: around ? [team, 'agents', 'dm', agent ?? '', other, 'around', around] : [team, 'agents', 'dm', agent ?? '', other],
    enabled: !!team && !!agent,
    initialPageParam: (around ? { around } : {}) as PageAt | undefined,
    queryFn: async ({ pageParam }) => {
      const a = await api(team);
      const read: Read = async (at) => {
        const page = await a.messages(agent!, other, at);
        return { messages: page.items.map(toMsg), next: page.next, newer: page.newer, readableBy: page.readableBy };
      };
      return pageAt(pageParam, read, () => a.opensAround());
    },
    ...bothWays,
  });
}

/** How long a search's results are kept as they are: a live update re-reads none of them (live.tsx), nor does coming back to them. */
export const SEARCH_STALE_MS = 5 * 60_000;

/**
 * The messages `q` finds in `team`, newest first, a page at a time (konjir_search_messages), keyed
 * `[team, 'search', q, in]`; `where` (`#channel` or `@member`) narrows it to one conversation. Only
 * once `q` holds something; each page is a search, which the server limits a minute (searchBudget).
 */
export function useSearch(team: string | undefined, q: string, where?: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [team, 'search', q, where],
    enabled: !!team && !!q.trim(),
    staleTime: SEARCH_STALE_MS,
    retry: false,
    // A refetch reads every page loaded again, each a search the server counts: a search is read
    // again only when the person asks (Enter, which starts it from its first page).
    refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<{ results: SearchResult[]; next?: string }> => {
      searches.took();
      const page = await (await api(team!)).search(q, where, pageParam);
      return { results: page.results, next: page.next ?? undefined };
    },
    getNextPageParam: (last) => last.next,
  });
}

/** The searches this app made in the last minute, across its screens: typing waits on it. */
export const searches = searchBudget();

/** The tools for the person's instructions, profiles and memory (agent-config.ts), on `team`'s connection. */
export function useConfigApi() {
  const auth = useAuth();
  return async (team: string): Promise<ConfigApi> => configApi(await auth.client(team));
}

// Each is keyed under the team, so the answers signal the server sends on a write (the person's
// own, from another device, or an agent's) re-reads it at once; null from a server without them.

/** Whether this server keeps instructions, profiles and memory: the rows that lead to them show only then. */
export function useHasConfig(team: string | undefined) {
  const api = useConfigApi();
  return useQuery({ queryKey: [team, 'config', 'has'], enabled: !!team, staleTime: Infinity, queryFn: async () => (await api(team!)).has() }).data === true;
}

/**
 * The person's own instructions and memory index and, with `profile`, that profile and its notes:
 * merged, or with `layer` that layer's alone (keyed with it).
 */
export function useAgentConfig(team: string | undefined, profile = '', layer?: ConfigLayer, enabled = true) {
  const api = useConfigApi();
  return useQuery({ queryKey: [team, 'config', 'read', profile, ...(layer ? [layer] : [])], enabled: !!team && enabled, queryFn: () => orLacking(async () => (await api(team!)).read(profile, layer)) });
}

export function useProfiles(team: string | undefined) {
  const api = useConfigApi();
  return useQuery({ queryKey: [team, 'config', 'profiles'], enabled: !!team, queryFn: () => orLacking(async () => (await api(team!)).profiles()) });
}

/** One scope's notes: the person's own (''), or a profile's; merged, or with `layer` that layer's alone. */
export function useNotes(team: string | undefined, profile = '', layer?: ConfigLayer, enabled = true) {
  const api = useConfigApi();
  return useQuery({ queryKey: [team, 'config', 'notes', profile, ...(layer ? [layer] : [])], enabled: !!team && enabled, queryFn: () => orLacking(async () => (await api(team!)).notes(profile, layer)) });
}

export function useNote(team: string | undefined, profile: string, name: string, enabled = true, layer?: ConfigLayer) {
  const api = useConfigApi();
  return useQuery({ queryKey: [team, 'config', 'note', profile, name, ...(layer ? [layer] : [])], enabled: !!team && !!name && enabled, queryFn: () => orLacking(async () => (await api(team!)).note(profile, name, layer)) });
}

/** A profile's or a note's history, newest first. */
export function useConfigVersions(team: string | undefined, target: ConfigTarget, enabled = true) {
  const api = useConfigApi();
  return useQuery({ queryKey: [team, 'config', 'versions', target.profile, target.note ?? '', ...(target.layer ? [target.layer] : [])], enabled: !!team && enabled, queryFn: () => orLacking(async () => (await api(team!)).versions(target)) });
}

/** One version, with what it held. */
export function useConfigVersion(team: string | undefined, target: ConfigTarget, version: number) {
  const api = useConfigApi();
  return useQuery({ queryKey: [team, 'config', 'version', target.profile, target.note ?? '', version, ...(target.layer ? [target.layer] : [])], enabled: !!team && version > 0, queryFn: () => orLacking(async () => (await api(team!)).version(target, version)) });
}

/** The person's latest writes to all of it, theirs and their agents'. */
export function useConfigChanges(team: string | undefined) {
  const api = useConfigApi();
  return useQuery({ queryKey: [team, 'config', 'changes'], enabled: !!team, queryFn: () => orLacking(async () => (await api(team!)).changes()) });
}

/** The tools for the person's machines that host (hosts.ts), on `team`'s connection. */
export function useHostsApi() {
  const auth = useAuth();
  return async (team: string): Promise<HostsApi> => hostsApi(await auth.client(team));
}

/** How often a screen that shows machines asks again: a machine is hosting only while it was seen in the last half minute. */
export const HOSTS_EVERY_MS = 10_000;

/** The person's machines that host in `team`; null from a server that knows none. */
export function useHosts(team: string | undefined, enabled = true) {
  const api = useHostsApi();
  return useQuery({ queryKey: [team, 'hosts', 'list'], enabled: !!team && enabled, refetchInterval: HOSTS_EVERY_MS, queryFn: () => orLacking(async () => (await api(team!)).list()) });
}

/** Whether this server knows machines that host: You shows Machines only then. */
export function useHasHosts(team: string | undefined) {
  const api = useHostsApi();
  return useQuery({ queryKey: [team, 'hosts', 'has'], enabled: !!team, staleTime: Infinity, queryFn: async () => (await api(team!)).has() }).data === true;
}

/**
 * Which of `hosts` this phone is paired with: each machine's name to `paired`, `stale` (the
 * machine shows another code now) or `unpaired`. Only that word is kept here, never a code.
 */
export function usePairings(mine: Mine | undefined, hosts: Host[] | null | undefined) {
  return useQuery({
    queryKey: [mine?.team, 'hosts', 'paired', mine?.server, mine?.me, (hosts ?? []).map((h) => `${h.name}:${h.public_key}`).join(',')], enabled: !!mine && !!hosts && CAN_PAIR,
    queryFn: async () => Object.fromEntries(await Promise.all((hosts ?? []).map(async (h) => [h.name, await pairingOf(mine!, h)] as const))),
  });
}

/** The machines this phone keeps a code for that the server no longer lists: names only, so each can be unpaired. */
export function useGonePairings(mine: Mine | undefined, hosts: Host[] | null | undefined) {
  return useQuery({
    queryKey: [mine?.team, 'hosts', 'gone', mine?.server, mine?.me, (hosts ?? []).map((h) => h.name).join(',')], enabled: !!mine && !!hosts && CAN_PAIR,
    queryFn: async () => { const listed = new Set((hosts ?? []).map((h) => h.name)); return (await pairedHosts(mine!)).filter((h) => !listed.has(h)); },
  });
}

/** The tools for questions the person's agents ask from their machines (questions.ts), on `team`'s connection. */
export function useQuestionsApi() {
  const auth = useAuth();
  return async (team: string): Promise<QuestionsApi> => questionsApi(await auth.client(team));
}

/** How often a screen asks what questions wait, between the server's own word that one came or went. */
export const QUESTIONS_EVERY_MS = 20_000;

/**
 * The questions that wait for the person in `team`, sealed as the server holds them: null from a
 * server that keeps none. Only the sealed text is kept here; what it says is opened where it is shown.
 */
export function useQuestions(team: string | undefined) {
  const api = useQuestionsApi();
  return useQuery({ queryKey: [team, 'questions'], enabled: !!team, refetchInterval: QUESTIONS_EVERY_MS, queryFn: () => orLacking(async () => (await api(team!)).list()) });
}

/** Whose codes a screen reads: the person signed in, in the team shown, at the server the app is at. */
export function useMine(): Mine | undefined {
  const auth = useAuth();
  const [server, me, team] = [auth.url, auth.current?.actor, auth.current?.team];
  return useMemo(() => (me && team ? { server, me, team } : undefined), [server, me, team]);
}
