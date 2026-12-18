// Activity's store (activity-store.svelte.ts): which stretches it knows may have more since a live
// update, and whose it is.
import { describe, expect, it } from 'vitest';
import type { ActivityRow, ChannelMessage } from '@konjir/types';
import { ActivityStore, activityStore, forgetActivity } from '#lib/activity-store.svelte.ts';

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
