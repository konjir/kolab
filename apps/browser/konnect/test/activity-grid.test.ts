import { describe, expect, it } from 'vitest';
import { ROW_LIMITS, addPiece, agoLong, agoShort, answerable, convKey, convOf, gapLabel, grow, insetFor, join, overlaps, rowSpan, shownSpan, type Piece } from '../src/lib/activity-grid.ts';

const ids = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => `m${String(from - i).padStart(3, '0')}`);

describe('a conversation\'s stretches', () => {
  const a: Piece = { ids: ids(20, 10), newer: { cursor: 'a+' }, older: { cursor: 'a-' } };
  const b: Piece = { ids: ids(14, 5), newer: { cursor: 'b+' }, older: null };
  const c: Piece = { ids: ids(40, 30), newer: null, older: { cursor: 'c-' } };

  it('two that share a message are one, each end from the stretch that reaches further', () => {
    expect(overlaps(a, b)).toBe(true);
    expect(overlaps(a, c)).toBe(false);
    expect(join(a, b)).toStrictEqual({ ids: ids(20, 5), newer: { cursor: 'a+' }, older: null });
  });

  it('an end both reach is said by the one just read', () => {
    const fresh: Piece = { ids: ids(20, 18), newer: null, older: { cursor: 'f-' } };
    expect(join(a, fresh)).toStrictEqual({ ids: ids(20, 10), newer: null, older: { cursor: 'a-' } });
  });

  it('a stretch added joins every one it meets, and leaves the rest', () => {
    const bridge: Piece = { ids: ids(32, 18), newer: { cursor: 'x+' }, older: { cursor: 'x-' } };
    expect(addPiece([a, c, b], bridge)).toStrictEqual([{ ids: ids(40, 5), newer: null, older: null }]);
    expect(addPiece([c], a)).toStrictEqual([c, a]);
    expect(addPiece([c], { ids: [], newer: null, older: null })).toStrictEqual([c]);
  });

  it('a conversation\'s key, both ways', () => {
    expect(convKey({ kind: 'channel', name: 'deploy' })).toBe('channel:deploy');
    expect(convOf(convKey({ kind: 'dm', with: 'bo-claude' }))).toStrictEqual({ kind: 'dm', name: 'bo-claude' });
    // One of the person's agents' conversations with a member, apart from their own with that member.
    const theirs = convKey({ kind: 'dm', with: 'cy', as: 'ann-kj' });
    expect(theirs).toBe('as:ann-kj\u0000cy');
    expect(theirs).not.toBe(convKey({ kind: 'dm', with: 'cy' }));
    expect(convOf(theirs)).toStrictEqual({ kind: 'dm', name: 'cy', as: 'ann-kj' });
    expect(convOf(convKey({ kind: 'dm', with: 'cy' }))).toStrictEqual({ kind: 'dm', name: 'cy' });
    // An agent's handle has a slash, never a NUL: the two names come apart where they were put together.
    expect(convOf(convKey({ kind: 'dm', with: 'bo/reviewer', as: 'ann/kj' }))).toStrictEqual({ kind: 'dm', name: 'bo/reviewer', as: 'ann/kj' });
  });
});

describe('what a row shows', () => {
  it('all of a stretch, or from and to', () => {
    const all = ids(9, 0);
    expect(shownSpan(all)).toStrictEqual([0, 9]);
    expect(shownSpan(all, 'm007', 'm003')).toStrictEqual([2, 6]);
    expect(shownSpan(all, 'gone')).toStrictEqual([0, 9]);
  });

  it('as it opens, its mention and a few cards either side, however long its stretch', () => {
    const all = ids(499, 0);
    const { desk, phone } = ROW_LIMITS;
    // The mention is m400, at index 99: six either side on a desk, three on a phone.
    expect(rowSpan(all, 'm400', undefined, desk)).toStrictEqual([93, 105]);
    expect(rowSpan(all, 'm400', undefined, phone)).toStrictEqual([96, 102]);
    // Which cards are opened whole says nothing of how far it has been scrolled.
    expect(rowSpan(all, 'm400', { from: undefined, to: undefined }, desk)).toStrictEqual([93, 105]);
    // Near an end of the stretch, what there is that side.
    expect(rowSpan(all, 'm498', undefined, desk)).toStrictEqual([0, 7]);
    expect(rowSpan(all, 'm002', undefined, desk)).toStrictEqual([491, 499]);
    // A mention alone, its stretch not read yet.
    expect(rowSpan(['m400'], 'm400', undefined, phone)).toStrictEqual([0, 0]);
  });

  it('once scrolled to an end, from and to; at its newest end what comes in shows, and never more than its cap', () => {
    const all = ids(499, 0);
    const { desk, phone } = ROW_LIMITS;
    expect(rowSpan(all, 'm400', { from: 'm420', to: 'm380', grown: true }, desk)).toStrictEqual([79, 119]);
    // At the newest end (`from` undefined): a message that comes in is shown, and the older end stays.
    expect(rowSpan(all, 'm490', { to: 'm480', grown: true }, desk)).toStrictEqual([0, 19]);
    expect(rowSpan(['m500', ...all], 'm490', { to: 'm480', grown: true }, desk)).toStrictEqual([0, 20]);
    // Past its cap, the older end is let go: a phone's row holds fewer.
    expect(rowSpan(all, 'm490', { to: 'm100', grown: true }, desk)).toStrictEqual([0, desk.cap - 1]);
    expect(rowSpan(all, 'm490', { to: 'm100', grown: true }, phone)).toStrictEqual([0, phone.cap - 1]);
  });

  it('grown either way, at most a desk row\'s cap, the far end let go', () => {
    const all = ids(499, 0);
    expect(grow(all, [100, 120], 'newer')).toStrictEqual({ from: all[50], to: all[120], grown: true });
    expect(grow(all, [30, 120], 'newer')).toStrictEqual({ from: undefined, to: all[120], grown: true });
    expect(grow(all, [0, 199], 'older')).toStrictEqual({ from: all[50], to: all[249], grown: true });
    // At the stretch's oldest end, its oldest message by name: what is read past it shows when the row is scrolled there.
    expect(grow(all, [400, 470], 'older')).toStrictEqual({ from: all[400], to: all[499], grown: true });
    const { from, to } = grow(all, [300, 499], 'newer');
    const [i0, i1] = shownSpan(all, from, to);
    expect(i1 - i0 + 1).toBe(ROW_LIMITS.desk.cap);
  });

  it('a phone\'s row grows by fewer, and holds fewer', () => {
    const all = ids(499, 0);
    const { phone } = ROW_LIMITS;
    expect(grow(all, [96, 102], 'older', phone)).toStrictEqual({ from: all[96], to: all[102 + phone.step], grown: true });
    expect(grow(all, [96, 102], 'newer', phone)).toStrictEqual({ from: all[96 - phone.step], to: all[102], grown: true });
    const grown = grow(all, [100, 100 + phone.cap - 1], 'older', phone);
    expect(rowSpan(all, 'm300', grown, phone)).toStrictEqual([100 + phone.step, 100 + phone.cap - 1 + phone.step]);
  });
});

describe('times', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');
  it('how long ago, short and in words', () => {
    expect(agoShort('2026-12-17T11:59:30Z', now)).toBe('now');
    expect(agoShort('2026-12-17T11:15:00Z', now)).toBe('45m');
    expect(agoShort('2026-12-17T10:00:00Z', now)).toBe('2h');
    expect(agoShort('2026-12-14T12:00:00Z', now)).toBe('3d');
    expect(agoLong('2026-12-17T11:00:00Z', now)).toBe('1 hour ago');
    expect(agoLong('2026-12-17T09:00:00Z', now)).toBe('3 hours ago');
  });
  it('a gap between cards: none within an hour, hours within a day, else a day', () => {
    expect(gapLabel('2026-12-17T11:00:00Z', '2026-12-17T10:30:00Z', now)).toBeUndefined();
    expect(gapLabel('2026-12-17T11:00:00Z', '2026-12-17T08:00:00Z', now)).toBe('3h');
    expect(gapLabel('2026-12-17T11:00:00Z', '2026-12-15T08:00:00Z', now)).toMatch(/\w/);
  });
});

describe('where a row starts', () => {
  it('a third in on a desk; on a phone, the card centred so both neighbours peek', () => {
    expect(insetFor(1200, 300)).toBe(400);
    expect(insetFor(390, 320)).toBe(35);
  });
});

describe('what can be answered', () => {
  const m = { from: 'bo' };
  it('is any message of a channel, and of the person\'s own direct conversation', () => {
    expect(answerable({ kind: 'channel', name: 'deploy' }, m)).toBe(true);
    expect(answerable({ kind: 'channel', name: 'deploy' }, { from: 'bo', from_deleted: true })).toBe(true);
    expect(answerable({ kind: 'dm', with: 'bo' }, m)).toBe(true);
    expect(answerable({ kind: 'dm', with: 'bo' }, { from: 'ann' })).toBe(true);
  });
  it('is nothing in a direct conversation with a deleted account, whoever sent the message', () => {
    expect(answerable({ kind: 'dm', with: 'bo' }, { from: 'bo', from_deleted: true })).toBe(false);
    expect(answerable({ kind: 'dm', with: 'bo' }, { from: 'ann', to_deleted: true })).toBe(false);
    // Her own account's deletion isn't her partner's.
    expect(answerable({ kind: 'dm', with: 'bo' }, { from: 'ann', from_deleted: true })).toBe(true);
  });
  it('is nothing in one of the person\'s agents\' conversations, which they only read', () => {
    expect(answerable({ kind: 'dm', with: 'bo', as: 'ann-kj' }, m)).toBe(false);
  });
});
