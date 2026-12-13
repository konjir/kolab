// Cursor pagination (W2.21, P13, D71): every list reads a page at a time, with an opaque cursor
// on a stable sort ending in a unique id. The first page needs no cursor; next is null on the last
// page; a row added between two pages is neither repeated nor makes another one skipped; a cursor
// from another list, or one tampered with, is refused; a limit over the maximum is cut to it.
import { expect, test } from '@jest/globals';
import { cursorFor, LimitError, scoped, type PageOpts } from '@konjir/engine';
import { PAGE_DEFAULT, PAGE_MAX } from '@konjir/types';
import { rejection, setup, TEST_TEAM } from '@konjir/engine/testing';

/** Every item of a list, page by page, and the pages' sizes. */
async function all<T>(read: (page: PageOpts) => Promise<{ items: T[]; next: string | null }>, limit?: number) {
  const items: T[] = [];
  const sizes: number[] = [];
  let cursor: string | null = null;
  do {
    const p: { items: T[]; next: string | null } = await read({ cursor, limit });
    items.push(...p.items);
    sizes.push(p.items.length);
    cursor = p.next;
  } while (cursor);
  return { items, sizes };
}

test('channels page by cursor, by name; the last page says so; one made between pages is neither repeated nor skips another', async () => {
  const { konnect, aliceSession, bobSession } = await setup();
  for (let i = 0; i < 6; i++) await konnect.makeChannel(bobSession, `c${i}`);
  const first = await konnect.channelsPage(aliceSession, { limit: 3 });
  expect(first.items.map((c) => c.channel)).toStrictEqual(['c0', 'c1', 'c2']);
  expect(first.next).toEqual(expect.any(String));
  // One made now sorts after every one already listed: it shows on a later page, once.
  await konnect.makeChannel(bobSession, 'c6');
  const rest = await all((p) => konnect.channelsPage(aliceSession, { ...p, cursor: p.cursor ?? first.next }), 3);
  expect(rest.items.map((c) => c.channel)).toStrictEqual(['c3', 'c4', 'c5', 'c6', 'general']);
  expect(rest.sizes).toStrictEqual([3, 2]);
  // The whole list, with no limit: one page of at most PAGE_DEFAULT, and no next.
  expect(await konnect.channelsPage(aliceSession)).toMatchObject({ next: null });
  // Exactly a page's worth: the last page is that one, with no empty page after it.
  expect((await konnect.channelsPage(aliceSession, { limit: 8 })).next).toBeNull();
});

test('a cursor from another list, a tampered one, and a bad limit are refused; a limit over the maximum is cut to it', async () => {
  const { konnect, aliceSession } = await setup();
  const other = cursorFor('marks', ['2026-01-01 00:00:00+00', 'x']);
  expect(await rejection(konnect.channelsPage(aliceSession, { cursor: other }))).toMatch(/LimitError: invalid cursor: that isn't one this list gave/);
  expect(await rejection(konnect.channelsPage(aliceSession, { cursor: 'not-a-cursor' }))).toMatch(/LimitError/);
  expect(await rejection(konnect.channelsPage(aliceSession, { limit: 0 }))).toMatch(new RegExp(`limit is a whole number from 1 to ${PAGE_MAX}`));
  expect(await rejection(konnect.channelsPage(aliceSession, { limit: 1.5 }))).toMatch(/LimitError/);
  await expect(konnect.channelsPage(aliceSession, { limit: 10_000 })).resolves.toMatchObject({ next: null });
  expect(new LimitError('x').name).toBe('LimitError');
});

test('a cursor whose key parts are the wrong shape, or that another filter gave, is refused as invalid before it reaches the database', async () => {
  const { konnect, aliceSession } = await setup();
  const invalid = /^LimitError: invalid cursor: that isn't one this list gave/;
  await konnect.addActor('ann');
  await konnect.createTeam('anns', { owner: 'ann' });
  const ann = await konnect.openSession('ann', { team: 'anns' });
  // The right list and filters, a key part that isn't a timestamp, or one out of range, or not a whole number.
  const invitations = scoped('invitations', { team: 'anns' });
  // An offset's minutes or seconds out of range, or a NUL, which Postgres can't hold in text, are
  // refused here too: never the database's own words.
  for (const key of [['not a time', 'x'], ['2026-13-01 00:00:00+00', 'x'], ['2026-02-30 00:00:00+00', 'x'], [5, 'x'], ['2026-01-01 00:00:00+00', 7],
    ['2026-01-01 00:00:00+00:99', 'x'], ['2026-01-01 00:00:00+1599', 'x'], ['2026-01-01 00:00:00+05:30:60', 'x'], ['2026-01-01 00:00:00+16', 'x'],
    ['2026-01-01 00:00:00+00', 'x\u0000'], ['infinite', 'x']]) {
    expect(await rejection(konnect.invitationsPage(ann, { cursor: cursorFor(invitations, key) }))).toMatch(invalid);
  }
  for (const at of ['2026-01-01 00:00:00.123456+00', '2026-01-01 00:00:00+05:30', '2026-01-01 00:00:00-03:30:15', '2026-01-01 00:00:00+15:59:59', '-infinity', 'infinity']) {
    await expect(konnect.invitationsPage(ann, { cursor: cursorFor(invitations, [at, 'x']) })).resolves.toMatchObject({ items: [] });
  }
  for (const key of [['a\u0000'], ['\u0000']]) {
    expect(await rejection(konnect.channelsPage(aliceSession, { cursor: cursorFor(scoped('channels', { team: TEST_TEAM }), key) }))).toMatch(invalid);
  }
  // An int key part past Postgres's int: refused, not cast.
  const access = scoped('access', { team: 'anns' });
  for (const rank of [2 ** 31, 2 ** 53 - 1, 1.5]) {
    expect(await rejection(konnect.listAccess(ann, { cursor: cursorFor(access, [rank, 0, 'x']) }))).toMatch(invalid);
  }
  // A cursor is bound to the filters it was read with: another team's list of the same kind refuses it.
  for (let i = 0; i < 3; i++) await konnect.makeChannel(ann, `c${i}`);
  const page = await konnect.channelsPage(ann, { limit: 1 });
  expect(await rejection(konnect.channelsPage(aliceSession, { cursor: page.next }))).toMatch(invalid);
  await expect(konnect.channelsPage(ann, { cursor: page.next })).resolves.toMatchObject({ items: [expect.anything(), expect.anything(), expect.anything()], next: null });
});

test('the admin lists page by id', async () => {
  const { konnect } = await setup();
  for (const id of ['p1', 'p2', 'p3']) await konnect.addActor(id);
  const actors = await all((p) => konnect.actorsPage({}, p), 2);
  expect(actors.items.map((a) => a.id)).toStrictEqual((await konnect.listActors()).map((a) => a.id));
  for (const id of ['k1', 'k2']) await konnect.createTeam(id, { owner: 'p1' });
  expect((await all((p) => konnect.teamsPage({}, p), 1)).items.map((k) => k.id)).toStrictEqual((await konnect.listTeams()).map((k) => k.id));
  expect((await all((p) => konnect.outboxPage({}, p), 1)).items).toStrictEqual(await konnect.outboxJobs());
  expect(PAGE_DEFAULT).toBe(50);
});


test('who holds access to a team pages for its admin, highest access first', async () => {
  const { konnect } = await setup();
  // Who holds access, for a team's admin: a person's own team.
  const k = konnect;
  for (const id of ['ann', 'eli', 'fay', 'gus']) await k.addActor(id);
  await k.createTeam('anns', { owner: 'ann' });
  for (const id of ['eli', 'fay', 'gus']) await k.grant('anns', id, 'read');
  const ann = await k.openSession('ann', { team: 'anns' });
  const whole = await k.listAccess(ann);
  const holders: string[] = [];
  let cursor: string | null | undefined = null;
  do {
    const p = await k.listAccess(ann, { cursor, limit: 2 });
    expect(p.holders.length).toBeLessThanOrEqual(2);
    expect(p.teams).toStrictEqual(whole.teams);
    holders.push(...p.holders.map((h) => h.actor));
    cursor = p.next;
  } while (cursor);
  // Highest access first, then by name: Ann, then her three readers.
  expect(holders).toStrictEqual(['ann', 'eli', 'fay', 'gus']);
  expect(whole.holders.map((h) => h.actor)).toStrictEqual(holders);
  expect(await rejection(k.listAccess(ann, { cursor: cursorFor('invites', ['a', 'b']) }))).toMatch(/LimitError/);
});

