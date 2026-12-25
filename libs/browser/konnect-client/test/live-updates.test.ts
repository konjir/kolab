/**
 * The rule of 1.1 and 1.4 (docs/plans/konnect-streamline.md): an update of the person's answers
 * re-reads the lists that count unread, not whoami, the members or a conversation, which reads only
 * what is newer than it holds; one of their agents' resource re-reads the agents' status and their conversations alone; a
 * burst is answered once; and a conversation marked read here clears its counts with nothing read.
 */
import { createRequire } from 'node:module';
import type * as Core from '@tanstack/svelte-query';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { KonnectApi, Msg, PageAt } from '../src/api.ts';
import {
  QUERY_CLIENT, agentConversationQuery, conversationQuery, keys, liveUpdates, markedRead, newerInto, onAgentsUpdate, onAnswersUpdate, readNewer, readNewest, shortOfNewest, teamCountsInto, whenAgentsUpdate, type ConversationData,
} from '../src/query.ts';

// TanStack's core, as svelte-query has it, without Svelte's components (which Node can't load).
const core = createRequire(createRequire(import.meta.url).resolve('@tanstack/svelte-query/package.json'))('@tanstack/query-core') as typeof Core;
const { QueryClient, QueryObserver, InfiniteQueryObserver } = core;

const m = (id: string): Msg => ({ id, from: 'bo', message: id, sent_at: '2026-12-18T00:00:00Z' });

/** A cache with hub's queries read once and shown (each with an observer), and the calls each later read makes. */
async function cache() {
  const qc = new QueryClient(QUERY_CLIENT);
  const calls: string[] = [];
  const channelMessages = vi.fn(async (_c: string, at?: PageAt) => {
    calls.push(`messages ${JSON.stringify(at ?? {})}`);
    return at?.after ? { messages: [{ ...m('m4'), mentions: [] }] as never[], next: null, newer: null } : { messages: [m('m3'), m('m2')].map((x) => ({ ...x, mentions: [] })) as never[], next: 'c1' };
  });
  const api = {
    channelMessages,
    directMessages: vi.fn(async () => ({ messages: [], next: null })),
  } as unknown as KonnectApi;
  const shown: (() => void)[] = [];
  const show = async (queryKey: readonly unknown[], what: string) => {
    const o = new QueryObserver(qc, { queryKey, queryFn: async () => { calls.push(what); return { [what]: what === 'members' ? [{ actor: 'bo' }] : [] }; } });
    shown.push(o.subscribe(() => undefined));
    await vi.waitFor(() => expect(o.getCurrentResult().isSuccess).toBe(true));
  };
  for (const [key, what] of [[keys.me('hub'), 'me'], [keys.members('hub'), 'members'], [keys.channels('hub'), 'channels'], [keys.conversations('hub'), 'conversations'], [keys.myAgents('hub'), 'agents'], [keys.myTeams(), 'teams']] as const) await show(key, what);
  const conversation = new InfiniteQueryObserver(qc, conversationQuery(async () => api, 'hub', 'channel', 'general') as never);
  shown.push(conversation.subscribe(() => undefined));
  await vi.waitFor(() => expect(conversation.getCurrentResult().isSuccess).toBe(true));
  // One not shown, read before.
  qc.setQueryData(keys.conversation('hub', 'dm', 'cy'), { pages: [{ messages: [m('d1')] }], pageParams: [{}] });
  calls.length = 0;
  return { qc, api, calls, stop: () => shown.forEach((f) => f()) };
}

afterEach(() => { vi.useRealTimers(); });

describe('an update of the person\'s answers', () => {
  test('re-reads the channels and the conversations, and what is newer of the conversation shown; not whoami, the members or the teams, while fresh', async () => {
    const { qc, api, calls, stop } = await cache();
    await onAnswersUpdate(qc, 'hub', async () => api)();
    stop();
    expect(calls.sort()).toStrictEqual(['agents', 'channels', 'conversations', 'messages {"after":"m3"}']);
  });

  test('a conversation shown reads after its newest, put into its first page; one not shown is marked stale; stale ones of whoami and the members are read again', async () => {
    const { qc, api, calls, stop } = await cache();
    for (const k of [keys.me('hub'), keys.members('hub')]) qc.getQueryCache().find({ queryKey: k, exact: true })!.setState({ dataUpdatedAt: Date.now() - 60_000 });
    await onAnswersUpdate(qc, 'hub', async () => api)();
    expect(calls.sort()).toStrictEqual(['agents', 'channels', 'conversations', 'me', 'members', 'messages {"after":"m3"}']);
    const data = qc.getQueryData<ConversationData>(keys.conversation('hub', 'channel', 'general'))!;
    expect(data.pages.map((p) => p.messages.map((x) => x.id))).toStrictEqual([['m4', 'm3', 'm2']]);
    expect(qc.getQueryState(keys.conversation('hub', 'channel', 'general'))!.isInvalidated).toBe(false);
    expect(qc.getQueryState(keys.conversation('hub', 'dm', 'cy'))!.isInvalidated).toBe(true);
    stop();
  });
});

test('an update of the agents\' resource re-reads the agents\' status and what registered for it, and nothing else', async () => {
  const { qc, calls, stop } = await cache();
  const heard: string[] = [];
  const off = whenAgentsUpdate('hub', () => heard.push('hub'));
  const offOther = whenAgentsUpdate('ops', () => heard.push('ops'));
  onAgentsUpdate(qc, 'hub')();
  await vi.waitFor(() => expect(calls).toStrictEqual(['agents']));
  expect(heard).toStrictEqual(['hub']);
  off();
  offOther();
  onAgentsUpdate(qc, 'hub')();
  expect(heard).toStrictEqual(['hub']);
  stop();
});

test('one of the person\'s agents\' conversations, shown: an update of the agents\' resource re-reads it, and its list; one of the person\'s answers leaves both alone', async () => {
  const { qc, api, calls, stop } = await cache();
  const shown: (() => void)[] = [];
  for (const [queryKey, what] of [[keys.agentConversations('hub', 'ann-kj'), 'agent conversations'], [keys.agentConversation('hub', 'ann-kj', 'bo'), 'agent conversation']] as const) {
    const o = new QueryObserver(qc, { queryKey, queryFn: async () => { calls.push(what); return {}; } });
    shown.push(o.subscribe(() => undefined));
    await vi.waitFor(() => expect(o.getCurrentResult().isSuccess).toBe(true));
  }
  calls.length = 0;
  await onAnswersUpdate(qc, 'hub', async () => api)();
  expect(calls.sort()).toStrictEqual(['agents', 'channels', 'conversations', 'messages {"after":"m3"}']);
  calls.length = 0;
  onAgentsUpdate(qc, 'hub')();
  await vi.waitFor(() => expect(calls.sort()).toStrictEqual(['agent conversation', 'agent conversations', 'agents']));
  // Given the way to konnect, a conversation on screen with pages held is read only after its newest, by the name it was asked for by, and its other pages are as they were.
  const key = keys.agentConversation('hub', 'ann-kj', 'cy');
  const older = { messages: [{ id: 'm1' }], next: undefined, newer: undefined };
  const held = new InfiniteQueryObserver(qc, { ...agentConversationQuery(async () => api, 'hub', 'ann-kj', 'cy', undefined, 'ann/kj'), queryFn: async () => { calls.push('agent pages'); return { messages: [{ id: 'm3' }, { id: 'm2' }], next: 'c1', newer: undefined } as never; } });
  shown.push(held.subscribe(() => undefined));
  await vi.waitFor(() => expect(held.getCurrentResult().isSuccess).toBe(true));
  qc.setQueryData<ConversationData>(key, (was) => ({ pages: [...was!.pages, older as never], pageParams: [...was!.pageParams, { cursor: 'c1' }] }));
  calls.length = 0;
  const asked: unknown[] = [];
  const reading = { ...api, agentMessages: async (agent: string, other: string, at?: unknown) => { asked.push([agent, other, at]); return { agent: 'ann-kj', with: other, messages: [{ id: 'm4', from: 'cy', to: 'ann-kj', message: 'new', reply_to: null, sent_at: '2026-12-24T00:00:00.000Z', read_at: null }], next: null, newer: null }; } } as unknown as KonnectApi;
  onAgentsUpdate(qc, 'hub', async () => reading)();
  await vi.waitFor(() => expect(qc.getQueryData<ConversationData>(key)?.pages[0]?.messages.map((x) => x.id)).toStrictEqual(['m4', 'm3', 'm2']));
  expect(asked).toStrictEqual([['ann/kj', 'cy', { after: 'm3' }]]);
  expect(qc.getQueryData<ConversationData>(key)?.pages).toHaveLength(2);
  expect(calls).not.toContain('agent pages');
  // Neither is taken for a conversation of the person's own, which an update of their answers reads after its newest.
  expect(keys.agentConversation('hub', 'ann-kj', 'bo', 'm5')).toStrictEqual(['hub', 'agent-conversation', 'ann-kj', 'bo', 'around', 'm5']);
  shown.forEach((f) => f());
  stop();
});

test('a burst of ten updates is answered once: after 250 ms quiet, or a second from its first at most, each kind by its own rule; a stream opened at once', async () => {
  vi.useFakeTimers();
  const qc = new QueryClient(QUERY_CLIENT);
  const spy = vi.spyOn(qc, 'invalidateQueries');
  const updates = liveUpdates(qc, 'hub', async () => ({}) as KonnectApi);
  for (let i = 0; i < 10; i++) { updates.update('konjir://answers/hub/ann'); await vi.advanceTimersByTimeAsync(100); }
  // Ten 100 ms apart: the burst's second ran out after the tenth's wait began.
  expect(spy.mock.calls.filter(([f]) => JSON.stringify(f?.queryKey) === '["hub"]')).toHaveLength(1);
  spy.mockClear();
  updates.update('konjir://agents/hub/ann');
  updates.update('konjir://agents/hub/ann');
  await vi.advanceTimersByTimeAsync(249);
  expect(spy).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  // The agents' status, and those of the team's queries that are an agent's conversations (none on screen here, to read after its newest).
  expect(spy.mock.calls.map(([f]) => [f?.queryKey, typeof f?.predicate])).toStrictEqual([[keys.myAgents('hub'), 'undefined'], [keys.team('hub'), 'function']]);
  const about = spy.mock.calls[1]![0]!.predicate as (q: { queryKey: readonly unknown[] }) => boolean;
  expect([keys.agentConversations('hub', 'ann-kj'), keys.agentConversation('hub', 'ann-kj', 'bo'), keys.conversations('hub'), keys.myAgents('hub')].map((queryKey) => about({ queryKey }))).toStrictEqual([true, true, false, false]);
  // A stream opened re-reads everything at once, with what was waiting.
  spy.mockClear();
  updates.update('konjir://answers/hub/ann');
  updates.update();
  expect(spy.mock.calls.map(([f]) => f?.queryKey)).toStrictEqual([keys.team('hub'), keys.myTeams()]);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(spy).toHaveBeenCalledTimes(2);
  updates.stop();
});

test('newerInto adds to the first page, each message once, and keeps the older pages as they were', () => {
  const older = { messages: [m('m1'), m('m0')], next: 'c0' };
  const data: ConversationData = { pages: [{ messages: [m('m3'), m('m2')], next: 'c1' }, older], pageParams: [{}, { cursor: 'c1' }] };
  const after = newerInto(data, { messages: [m('m5'), m('m4'), m('m3')] });
  expect(after.pages.map((p) => p.messages.map((x) => x.id))).toStrictEqual([['m5', 'm4', 'm3', 'm2'], ['m1', 'm0']]);
  expect(after.pages[1]).toBe(older);
  expect(after.pageParams).toBe(data.pageParams);
  expect(newerInto(data, { messages: [] })).toBe(data);
  // More than a page came: the first page pages on toward the newer ones.
  expect(newerInto(data, { messages: [m('m9')], newer: 'n1' }).pages[0]!.newer).toBe('n1');
});

test('two reads after the same newest that overlap: neither loses what the other has, nor puts older messages before newer', () => {
  const data: ConversationData = { pages: [{ messages: [m('m10')] }], pageParams: [{}] };
  const ids = (d: ConversationData) => d.pages[0]!.messages.map((x) => x.id);
  const small = { messages: [m('m12'), m('m11')] };
  const burst = { messages: [m('m14'), m('m13'), m('m12'), m('m11')], newer: 'n14' };
  // The small one first, then the burst: the rest of the burst, and that more remains.
  const both = newerInto(newerInto(data, small), burst);
  expect(ids(both)).toStrictEqual(['m14', 'm13', 'm12', 'm11', 'm10']);
  expect(both.pages[0]!.newer).toBe('n14');
  // The burst first: the small one, answered late, adds nothing, and what remains is still known.
  const other = newerInto(newerInto(data, burst), small);
  expect(ids(other)).toStrictEqual(['m14', 'm13', 'm12', 'm11', 'm10']);
  expect(other.pages[0]!.newer).toBe('n14');
});

test('a conversation konnect never answers for: reading its newest gives up in time, and a late answer changes nothing; one paged through is short of its newest', async () => {
  const qc = new QueryClient(QUERY_CLIENT);
  const key = keys.conversation('hub', 'channel', 'general');
  const held: ConversationData = { pages: [{ messages: [m('m5')] }], pageParams: [{ cursor: 'n3' }] };
  qc.setQueryData(key, held);
  expect(shortOfNewest(qc, key)).toBe(true);
  let answer!: (p: never) => void;
  const channelMessages = () => new Promise<never>((r) => { answer = r; });
  await expect(readNewest(qc, async () => ({ channelMessages }) as unknown as KonnectApi, key, 20)).rejects.toThrow('in time');
  answer({ messages: [{ ...m('m9'), mentions: [] }], next: null, newer: null } as never);
  await new Promise((r) => setTimeout(r, 10));
  expect(qc.getQueryData(key)).toStrictEqual(held);
});

test('a conversation short of its newest is read again from there; what is read after its old newest meanwhile is left out; one that fails keeps what is held', async () => {
  const qc = new QueryClient(QUERY_CLIENT);
  const key = keys.conversation('hub', 'channel', 'general');
  const ids = () => qc.getQueryData<ConversationData>(key)!.pages.map((p) => p.messages.map((x) => x.id));
  const page = (messages: string[], more: object = {}) => ({ messages: messages.map((id) => ({ ...m(id), mentions: [] })), next: null, newer: null, ...more });
  const channelMessages = vi.fn(async (_c: string, at?: PageAt) => (at?.after ? page(['m5', 'm4'], { newer: 'n5' }) : page(['m9', 'm8'], { next: 'c8' })) as never);
  const api = async () => ({ channelMessages }) as unknown as KonnectApi;
  const held: ConversationData = { pages: [{ messages: [m('m5'), m('m4')], newer: 'n5' }, { messages: [m('m3')] }], pageParams: [{ cursor: 'n3' }, {}] };
  qc.setQueryData(key, held);
  expect(shortOfNewest(qc, key)).toBe(true);
  await expect(readNewest(qc, async () => { throw new Error('offline'); }, key)).rejects.toThrow('offline');
  expect(qc.getQueryData(key)).toStrictEqual(held);
  await readNewest(qc, api, key);
  expect(ids()).toStrictEqual([['m9', 'm8']]);
  expect(qc.getQueryData<ConversationData>(key)!.pageParams).toStrictEqual([{}]);
  expect(shortOfNewest(qc, key)).toBe(false);

  // A live update's read, after what was the newest, answered once the newest are in.
  qc.setQueryData(key, { pages: [{ messages: [m('m3')] }], pageParams: [{}] });
  let answer!: () => void;
  const waits = new Promise<void>((r) => { answer = r; });
  const slow = readNewer(qc, async () => { await waits; return api(); }, key);
  await readNewest(qc, api, key);
  answer();
  await slow;
  expect(ids()).toStrictEqual([['m9', 'm8']]);
  expect(shortOfNewest(qc, key)).toBe(false);
});

test('a conversation marked read here has no unread in the lists held, nor in its team\'s counts, with nothing read again', () => {
  const qc = new QueryClient(QUERY_CLIENT);
  const spy = vi.spyOn(qc, 'invalidateQueries');
  qc.setQueryData(keys.channels('hub'), { channels: [{ channel: 'general', following: true, unread: 3, unread_more: false, mentions: 1, mentions_more: false }, { channel: 'ops', following: true, unread: 2, unread_more: false, mentions: 0, mentions_more: false }] });
  qc.setQueryData(keys.conversations('hub'), { conversations: [{ with: 'bo', unread: 2, unread_more: false }] });
  qc.setQueryData(keys.myTeams(), { teams: [{ team: 'hub', unread: 7, mentions: 1, badge: 7 }, { team: 'ops', unread: 1, mentions: 0, badge: 1 }], invitations: [] });
  markedRead(qc, 'hub', 'channel', 'general');
  markedRead(qc, 'hub', 'dm', 'bo');
  expect((qc.getQueryData(keys.channels('hub')) as { channels: { unread: number; mentions: number }[] }).channels.map((c) => [c.unread, c.mentions])).toStrictEqual([[0, 0], [2, 0]]);
  expect((qc.getQueryData(keys.conversations('hub')) as { conversations: { unread: number }[] }).conversations[0]!.unread).toBe(0);
  expect((qc.getQueryData(keys.myTeams()) as { teams: { unread: number; mentions: number; badge: number }[] }).teams.map((t) => [t.unread, t.mentions, t.badge])).toStrictEqual([[2, 0, 2], [1, 0, 1]]);
  expect(spy).not.toHaveBeenCalled();
});

test('the team\'s counts among the person\'s teams follow the lists read, as konnect counts them, so the badge drops without asking for the teams', () => {
  const qc = new QueryClient(QUERY_CLIENT);
  qc.setQueryData(keys.channels('hub'), { channels: [
    { channel: 'general', following: true, unread: 3, unread_more: false, mentions: 1, mentions_more: false },
    { channel: 'ops', following: false, unread: 9, unread_more: false, mentions: 2, mentions_more: false },
  ] });
  qc.setQueryData(keys.conversations('hub'), { conversations: [{ with: 'bo', unread: 2, unread_more: false }] });
  qc.setQueryData(keys.myTeams(), { teams: [{ team: 'hub', unread: 40, mentions: 9, badge: 40 }, { team: 'ops', unread: 1, mentions: 0, badge: 1 }], invitations: [] });
  teamCountsInto(qc, 'hub');
  expect((qc.getQueryData(keys.myTeams()) as { teams: { unread: number; mentions: number; badge: number }[] }).teams.map((t) => [t.unread, t.mentions, t.badge])).toStrictEqual([[5, 3, 7], [1, 0, 1]]);
});
