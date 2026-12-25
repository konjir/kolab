// Activity's store (activity-store.svelte.ts): which stretches it knows may have more since a live
// update, a stretch seeded from an anchor alone (a search's match), and whose it is.
import { describe, expect, it } from 'vitest';
import { KonnectRefused, type KonnectApi, type PageAt } from '@konjir/konnect-client';
import type { ActivityRow, ChannelMessage, Message } from '@konjir/types';
import { ActivityStore, activityStore, forgetActivity } from '#lib/activity-store.svelte.ts';
import type { GridRow } from '#lib/activity-grid.ts';

const msg = (n: number): ChannelMessage => ({ id: `m${String(n).padStart(3, '0')}`, channel: 'deploy', from: 'bo', message: `m ${n}`, reply_to: null, mentions: [], sent_at: '2026-12-17T00:00:00.000Z' });
/** A row anchored on message `at`, its window `from` (newest) to `to`, at the conversation's end when `end`. */
const row = (at: number, from: number, to: number, end: boolean): ActivityRow => ({
  id: msg(at).id, kind: 'mention', conversation: { kind: 'channel', name: 'deploy' }, anchor: msg(at).id, marked: [msg(at).id], by: 'bo', at: msg(at).sent_at, message: msg(at),
  window: { messages: Array.from({ length: from - to + 1 }, (_, i) => msg(from - i)), next: 'older', newer: end ? null : 'newer' },
});
const api = async () => { throw new Error('not here'); };

describe('a live update', () => {
  it('marks a stretch that said it was at the end stale when a newer window reaches the end past it, so no gap is left', () => {
    const s = new ActivityStore(api);
    s.addRows([row(10, 13, 7, true)], false);
    expect(s.stretches.get('channel:deploy')).toStrictEqual([expect.objectContaining({ newer: null })]);
    // Twenty messages later, a new mention's window reaches the end; the old stretch doesn't reach it.
    s.addRows([row(33, 36, 30, true), row(10, 13, 7, true)], true);
    const pieces = s.stretches.get('channel:deploy')!;
    expect(pieces.find((p) => p.ids.includes('m010'))!.newer).toStrictEqual({ around: 'm013' });
    expect(pieces.find((p) => p.ids.includes('m033'))!.newer).toBeNull();
  });

  it('marks every end-stretch stale when no window of its conversation was read now', () => {
    const s = new ActivityStore(api);
    s.addRows([row(10, 13, 7, true)], false);
    s.addRows([], true);
    expect(s.stretches.get('channel:deploy')![0]!.newer).toStrictEqual({ around: 'm013' });
  });
});

describe('which messages have replies', () => {
  it('are those konnect says so of, and those a message loaded answers, whatever order they are read in', () => {
    const s = new ActivityStore(api);
    const with_ = (r: ActivityRow, change: Record<number, Partial<ChannelMessage>>): ActivityRow => ({ ...r, window: { ...r.window!, messages: r.window!.messages.map((m) => ({ ...m, ...change[Number(m.id.slice(1))] }) as ChannelMessage) } });
    s.addRows([with_(row(10, 13, 7, true), { 8: { has_replies: true } })], false);
    expect([...s.replied]).toStrictEqual(['m008']);
    // A reply that comes live says so of what it answers.
    s.addRows([with_(row(14, 14, 9, true), { 14: { reply_to: 'm010' } })], true);
    expect([...s.replied].sort()).toStrictEqual(['m008', 'm010']);
    // An answer from before it was said takes nothing back.
    s.addRows([row(10, 13, 7, true)], true);
    expect(s.replied.has('m010')).toBe(true);
  });
});

describe('whose store', () => {
  it('is one person\'s in one team, let go when someone else signs in or nobody is', () => {
    const ann = activityStore('ann', 'hub', api);
    expect(activityStore('ann', 'hub', api)).toBe(ann);
    expect(activityStore('bo', 'hub', api)).not.toBe(ann);
    forgetActivity('bo');
    expect(activityStore('ann', 'hub', api)).not.toBe(ann);
    const bo = activityStore('bo', 'hub', api);
    forgetActivity();
    expect(activityStore('bo', 'hub', api)).not.toBe(bo);
  });

  it('keeps a few teams\' at once, the longest unused let go', () => {
    forgetActivity();
    const first = activityStore('ann', 't0', api);
    for (let i = 1; i <= 4; i++) activityStore('ann', `t${i}`, api);
    expect(activityStore('ann', 't0', api)).not.toBe(first);
  });
});

/**
 * A conversation of messages m001 to m100 (`dm` the agent's, when given) as konnect pages it: 50 a
 * page, `around` a message centred on it, refused for one it doesn't hold. Counts its reads.
 */
function fakeApi(opts: { gone?: boolean } = {}) {
  const calls: { tool: string; at?: PageAt; agent?: string; with?: string }[] = [];
  const all = Array.from({ length: 100 }, (_, i) => msg(100 - i));
  const page = (at?: PageAt) => {
    if (opts.gone) throw new KonnectRefused('no channel named deploy');
    if (at?.around) {
      const i = all.findIndex((m) => m.id === at.around);
      if (i < 0) throw new KonnectRefused(`no message ${at.around} in this conversation`);
      const from = Math.max(0, i - 25);
      const messages = all.slice(from, from + 50);
      return { messages, next: from + 50 < all.length ? 'older' : null, newer: from > 0 ? 'newer' : null };
    }
    return { messages: all.slice(0, 50), next: 'older', newer: null };
  };
  const api = {
    channelMessages: async (_c: string, at?: PageAt) => { calls.push({ tool: 'channel', at }); return page(at); },
    directMessages: async (w: string, at?: PageAt) => { calls.push({ tool: 'dm', at, with: w }); return page(at); },
    agentMessages: async (agent: string, w: string, at?: PageAt) => {
      calls.push({ tool: 'agent', at, agent, with: w });
      const p = page(at);
      return { ...p, messages: p.messages.map((m): Message => ({ id: m.id, from: m.from, to: 'ann-kj', message: m.message, reply_to: null, sent_at: m.sent_at, read_at: null })) };
    },
  } as unknown as KonnectApi;
  return { api: async () => api, calls };
}
const match = (at: number, conversation: GridRow['conversation'] = { kind: 'channel', name: 'deploy' }): GridRow => ({
  id: `search:${msg(at).id}`, kind: 'match', conversation, anchor: msg(at).id, marked: [msg(at).id], by: 'bo', at: msg(at).sent_at, message: msg(at),
});

describe('seed', () => {
  it('reads a stretch around an anchor alone, once, marking nothing as arrived', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    expect(await s.seed(match(40))).toBe(true);
    const p = s.stretchOf(match(40))!;
    expect(p.ids).toHaveLength(50);
    expect(p.ids).toContain('m040');
    expect(p.newer).toStrictEqual({ cursor: 'newer' });
    expect(p.older).toStrictEqual({ cursor: 'older' });
    expect(s.messages.get('m040')?.message).toBe('m 40');
    expect(s.arrived.size).toBe(0);
    // Asked again, and for another anchor in the same stretch: nothing read.
    expect(await s.seed(match(40))).toBe(true);
    expect(await s.seed(match(45))).toBe(true);
    expect(k.calls).toHaveLength(1);
    expect(k.calls[0]).toStrictEqual({ tool: 'channel', at: { around: 'm040' } });
  });

  it('two asks at once for one anchor read once', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    expect(await Promise.all([s.seed(match(40)), s.seed(match(40))])).toStrictEqual([true, true]);
    expect(k.calls).toHaveLength(1);
  });

  it('joins a stretch it overlaps, from Activity\'s rows or another seed', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    s.addRows([row(80, 86, 74, false)], false);
    expect(await s.seed(match(60))).toBe(true);
    const pieces = s.stretches.get('channel:deploy')!;
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.ids[0]).toBe('m086');
    expect(pieces[0]!.ids).toContain('m060');
    expect(pieces[0]!.newer).toStrictEqual({ cursor: 'newer' });
    expect(s.arrived.size).toBe(0);
  });

  it('adds nothing for a message the conversation doesn\'t hold, or one that can\'t be read any more, and says so', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    expect(await s.seed({ conversation: { kind: 'channel', name: 'deploy' }, anchor: 'm999' })).toBe(false);
    expect(s.stretches.size).toBe(0);
    expect(s.messages.size).toBe(0);
    const gone = new ActivityStore(fakeApi({ gone: true }).api);
    expect(await gone.seed(match(40))).toBe(false);
    expect(gone.stretches.size).toBe(0);
  });

  it('reads one of the person\'s agents\' conversations with that agent, apart from their own with the member', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    expect(await s.seed(match(40, { kind: 'dm', with: 'cy', as: 'ann-kj' }))).toBe(true);
    expect(k.calls).toStrictEqual([{ tool: 'agent', at: { around: 'm040' }, agent: 'ann-kj', with: 'cy' }]);
    expect([...s.stretches.keys()]).toStrictEqual(['as:ann-kj\u0000cy']);
    expect(s.stretchOf({ conversation: { kind: 'dm', with: 'cy' }, anchor: 'm040' })).toBeUndefined();
    // Scrolled on, it reads on in the agent's conversation.
    await s.more(match(40, { kind: 'dm', with: 'cy', as: 'ann-kj' }), 'older');
    expect(k.calls[1]).toStrictEqual({ tool: 'agent', at: { cursor: 'older' }, agent: 'ann-kj', with: 'cy' });
  });

  it('re-reads the newest end of the agents\' conversations it holds, and nothing else', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    await s.seed(match(95, { kind: 'dm', with: 'cy', as: 'ann-kj' }));
    await s.seed(match(95));
    k.calls.length = 0;
    await s.refreshAgentConversations();
    expect(k.calls).toStrictEqual([{ tool: 'agent', at: { around: 'm100' }, agent: 'ann-kj', with: 'cy' }]);
  });
});

describe('sent from the grid', () => {
  const deploy = { kind: 'channel', name: 'deploy' } as const;
  it('reads the stretch at its conversation\'s newest end on to the message, with what came before it', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    s.addRows([row(90, 97, 84, true)], false);
    await s.sent(deploy, msg(100));
    expect(k.calls).toStrictEqual([{ tool: 'channel', at: { around: 'm097' } }]);
    const p = s.stretchOf(match(90))!;
    expect(p.ids.slice(0, 4)).toStrictEqual(['m100', 'm099', 'm098', 'm097']);
    expect(p.newer).toBeNull();
    expect(s.arrived.has('m100')).toBe(true);
  });

  it('leaves a stretch short of its newest end as it is, and one it can\'t read stale', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    s.addRows([row(40, 46, 34, false)], false);
    await s.sent(deploy, msg(100));
    expect(k.calls).toHaveLength(0);
    expect(s.stretchOf(match(40))!.newer).toStrictEqual({ cursor: 'newer' });
    const off = new ActivityStore(api);
    off.addRows([row(90, 97, 84, true)], false);
    await off.sent(deploy, msg(100));
    expect(off.stretchOf(match(90))!.newer).toStrictEqual({ around: 'm097' });
    expect(off.loading.size).toBe(0);
  });

  it('reads the newest of the stretches that say they end there, an older one stale or not', async () => {
    const k = fakeApi();
    const s = new ActivityStore(k.api);
    s.addRows([row(10, 13, 7, true)], false);
    s.addRows([row(90, 97, 84, true)], true);
    // The older one is the last put in, as after a scroll there.
    s.stretches.set('channel:deploy', s.stretches.get('channel:deploy')!.toReversed());
    await s.sent(deploy, msg(100));
    s.stretches.set('channel:deploy', s.stretches.get('channel:deploy')!.toReversed());
    await s.sent(deploy, msg(100));
    expect(k.calls.map((c) => c.at?.around)).toStrictEqual(['m097', 'm100']);
    expect(s.stretchOf(match(90))!.ids[0]).toBe('m100');
  });
});

describe('the replies written from its lists', () => {
  it('are each list\'s own: the grid\'s, Search\'s, a message\'s replies\' and the capped list\'s, kept while the store is', () => {
    const s = new ActivityStore(api);
    const to = { row: 'r', conversation: { kind: 'channel' as const, name: 'deploy' }, m: { id: 'm001', from: 'bo', message: 'm 1', sent_at: '2026-12-17T00:00:00.000Z' } };
    s.replyAt('search').open(to);
    s.replyAt('search').text = 'from search';
    expect(s.replyAt('search').to).toBe(to);
    expect(s.reply.to).toBeUndefined();
    expect(s.replyAt('replies').to).toBeUndefined();
    s.replyAt('replies').open(to);
    expect(s.replyAt('replies').text).toBe('');
    expect(s.replyAt('capped')).not.toBe(s.replyAt('search'));
  });

  it('once sent, mark what they answer as having replies, though nothing of its conversation is held', async () => {
    const s = new ActivityStore(api);
    await s.sent({ kind: 'channel', name: 'deploy' }, { id: 'm900', from: 'ann', message: 'yes', reply_to: 'm001', sent_at: '2026-12-17T00:00:00.000Z' });
    expect(s.replied.has('m001')).toBe(true);
    expect(s.stretches.size).toBe(0);
  });
});
