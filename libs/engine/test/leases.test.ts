// Leases in a team (migration 0054): a named thing one member, a person or an agent, holds at a
// time, for a while, so agents working side by side keep off each other's shared resources. Free
// or expired, a claim takes it; the holder's own claim renews it; someone else's is no error but
// says who holds it. Its holder releases it; only a person who is a member breaks it. Leases are
// per team, for members only, and go with a member who is removed or leaves, or an agent removed.
import { expect, test } from '@jest/globals';
import { DEFAULT_LEASE_SECONDS, MAX_LEASE_NOTE, MAX_LEASES, MAX_LEASES_PER_MEMBER } from '@konjir/types';
import { openKonnect, rejection, TestKonnect } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo writes there; each has an agent there (ann-claude, bo-claude). Sam has nothing. */
async function hub(konnect?: TestKonnect) {
  const k = konnect ?? await openKonnect();
  for (const id of ['ann', 'bo', 'sam']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'write');
  await k.grant('hub', 'ann-claude', 'write');
  await k.grant('hub', 'bo-claude', 'write');
  const ann = await k.openSession('ann', 'product', { team: 'hub' });
  const bo = await k.openSession('bo', 'engineer', { team: 'hub' });
  const annAgent = await k.openSession('ann-claude', 'product', { team: 'hub' });
  const boAgent = await k.openSession('bo-claude', 'engineer', { team: 'hub' });
  return { konnect: k, ann, bo, annAgent, boAgent };
}

/** Moves a lease's expiry into the past, as time passing would: no sleeping. */
const expire = (konnect: TestKonnect, name: string) =>
  konnect.db.query(`update team_lease set expires_at = clock_timestamp() - interval '1 second', claimed_at = clock_timestamp() - interval '1 hour' where name = $1`, [name]);

const seconds = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 1000);

test('a claim of a free name holds it; the holder\'s claim renews it; someone else\'s says who holds it, until it expires and is free', async () => {
  const { konnect, ann, boAgent } = await hub();
  const first = await konnect.claimLease(boAgent, 'testdb', { note: 'running the e2e suite' });
  expect(first).toStrictEqual({
    claimed: true, renewed: false,
    lease: { name: 'testdb', holder: 'bo-claude', claimed_at: expect.any(String), expires_at: expect.any(String), note: 'running the e2e suite' },
  });
  if (!first.claimed) throw new Error('unreachable');
  expect(seconds(first.lease.claimed_at, first.lease.expires_at)).toBe(DEFAULT_LEASE_SECONDS);
  expect(new Date(first.lease.claimed_at).toISOString()).toBe(first.lease.claimed_at);

  // Someone else: no error, the holder's lease.
  expect(await konnect.claimLease(ann, 'testdb')).toStrictEqual({ claimed: false, lease: first.lease });

  // The holder again: renewed from now for its seconds, claimed_at kept; a note given replaces it, none keeps it.
  const renewed = await konnect.claimLease(boAgent, 'testdb', { seconds: 3600 });
  expect(renewed).toMatchObject({ claimed: true, renewed: true, lease: { name: 'testdb', holder: 'bo-claude', claimed_at: first.lease.claimed_at, note: 'running the e2e suite' } });
  expect(Date.parse(renewed.lease.expires_at)).toBeGreaterThan(Date.parse(first.lease.expires_at));
  expect(seconds(new Date().toISOString(), renewed.lease.expires_at)).toBeGreaterThan(3590);
  expect(await konnect.claimLease(boAgent, 'testdb', { note: 'now migrating' })).toMatchObject({ claimed: true, renewed: true, lease: { note: 'now migrating' } });

  // Expired: free, not listed, and the next claim takes it, as a new lease.
  await expire(konnect, 'testdb');
  expect(await konnect.listLeases(ann)).toStrictEqual({ leases: [] });
  expect(await konnect.releaseLease(boAgent, 'testdb')).toStrictEqual({ released: false, name: 'testdb' });
  const taken = await konnect.claimLease(ann, 'testdb', { seconds: 60 });
  expect(taken).toMatchObject({ claimed: true, renewed: false, lease: { name: 'testdb', holder: 'ann', note: null } });
  expect(seconds(taken.lease.claimed_at, taken.lease.expires_at)).toBe(60);
  // The holder's own expired lease, claimed again, is a new one, not a renewal.
  await expire(konnect, 'testdb');
  expect(await konnect.claimLease(ann, 'testdb')).toMatchObject({ claimed: true, renewed: false, lease: { holder: 'ann', note: null } });
  // Expired leases are cleared away as claims come: one row per held name.
  expect((await konnect.db.query(`select name, holder from team_lease`)).rows).toStrictEqual([{ name: 'testdb', holder: 'ann' }]);
});

test('list gives every live lease of the team, soonest to expire first', async () => {
  const { konnect, ann, bo, boAgent } = await hub();
  await konnect.claimLease(ann, 'port-3000', { seconds: 3600 });
  await konnect.claimLease(boAgent, 'apps/server/src/x.ts', { seconds: 60, note: 'refactoring' });
  await konnect.claimLease(bo, 'testdb', { seconds: 600 });
  await konnect.claimLease(bo, 'gone', { seconds: 600 });
  await expire(konnect, 'gone');
  const { leases } = await konnect.listLeases(boAgent);
  expect(leases.map((l) => [l.name, l.holder, l.note])).toStrictEqual([
    ['apps/server/src/x.ts', 'bo-claude', 'refactoring'], ['testdb', 'bo', null], ['port-3000', 'ann', null],
  ]);
});

test('its holder releases a lease; anyone else is refused, naming the holder; releasing one not held says so', async () => {
  const { konnect, ann, annAgent, boAgent } = await hub();
  await konnect.claimLease(boAgent, 'testdb');
  expect(await rejection(konnect.releaseLease(annAgent, 'testdb'))).toMatch(/^AccessError: lease testdb in team hub is held by bo-claude until \S+, not by you/);
  expect(await rejection(konnect.releaseLease(ann, 'testdb'))).toMatch(/held by bo-claude/);
  expect(await konnect.releaseLease(boAgent, 'testdb')).toStrictEqual({ released: true, name: 'testdb' });
  expect(await konnect.listLeases(ann)).toStrictEqual({ leases: [] });
  // Released: free, so a release again finds nothing, and anyone may claim it.
  expect(await konnect.releaseLease(boAgent, 'testdb')).toStrictEqual({ released: false, name: 'testdb' });
  expect(await konnect.releaseLease(boAgent, 'never-held')).toStrictEqual({ released: false, name: 'never-held' });
  expect(await konnect.claimLease(annAgent, 'testdb')).toMatchObject({ claimed: true, renewed: false, lease: { holder: 'ann-claude' } });
  // Who released it was recorded until the next claim cleared the row away.
  expect((await konnect.db.query(`select count(*)::int as n from team_lease where ended_by is not null`)).rows[0]).toStrictEqual({ n: 0 });
});

test('a person who is a member breaks anyone\'s lease; an agent\'s session is refused', async () => {
  const { konnect, bo, annAgent, boAgent } = await hub();
  const held = await konnect.claimLease(annAgent, 'testdb', { note: 'stuck' });
  expect(await rejection(konnect.breakLease(boAgent, 'testdb'))).toMatch(/^AccessError: bo-claude is an agent: only a person breaks a lease/);
  expect(await rejection(konnect.breakLease(annAgent, 'testdb'))).toMatch(/^AccessError: ann-claude is an agent/);
  expect(await konnect.breakLease(bo, 'testdb')).toStrictEqual({ broken: true, lease: held.lease });
  expect((await konnect.db.query(`select ended_by from team_lease where name = 'testdb'`)).rows).toStrictEqual([{ ended_by: 'bo' }]);
  expect(await konnect.listLeases(bo)).toStrictEqual({ leases: [] });
  expect(await konnect.breakLease(bo, 'testdb')).toStrictEqual({ broken: false, name: 'testdb' });
  expect(await konnect.claimLease(boAgent, 'testdb')).toMatchObject({ claimed: true, lease: { holder: 'bo-claude' } });
});

test('names: 1 to 200 letters, digits and . _ / @ : -, compared exactly; seconds 60 to 14400; a note at most 200 characters', async () => {
  const { konnect, ann, bo } = await hub();
  for (const good of ['testdb', 'port-3000', 'apps/server/src/x.ts', 'db@host:5432', 'A_b.c', 'x'.repeat(200)]) {
    expect(await konnect.claimLease(ann, good)).toMatchObject({ claimed: true, lease: { name: good } });
  }
  for (const bad of ['', ' testdb', 'test db', 'x'.repeat(201), 'café', 'a\nb', 'a*b']) {
    expect(await rejection(konnect.claimLease(ann, bad))).toMatch(/^LimitError: .* is no lease name: a lease is named with 1 to 200 letters/);
    expect(await rejection(konnect.releaseLease(ann, bad))).toMatch(/is no lease name/);
    expect(await rejection(konnect.breakLease(ann, bad))).toMatch(/is no lease name/);
  }
  // Exactly as given: case matters.
  expect(await konnect.claimLease(bo, 'TestDB')).toMatchObject({ claimed: true, lease: { holder: 'bo' } });
  expect(await konnect.claimLease(bo, 'testdb')).toMatchObject({ claimed: false, lease: { holder: 'ann' } });

  for (const s of [59, 14401, 0, -60, 90.5]) {
    expect(await rejection(konnect.claimLease(bo, 'fresh', { seconds: s }))).toMatch(/^LimitError: seconds is how long the lease is held: a whole number from 60 to 14400/);
  }
  expect(await konnect.claimLease(bo, 'fresh', { seconds: 14400 })).toMatchObject({ claimed: true });
  expect(await konnect.claimLease(bo, 'fresh2', { seconds: 60, note: 'n'.repeat(200) })).toMatchObject({ claimed: true });
  expect(await rejection(konnect.claimLease(bo, 'fresh3', { note: 'n'.repeat(MAX_LEASE_NOTE + 1) })))
    .toMatch(new RegExp(`^LimitError: the lease's note is ${MAX_LEASE_NOTE + 1} characters; the limit is ${MAX_LEASE_NOTE}`));
  expect(await rejection(konnect.claimLease(bo, 'fresh3', { note: '   ' }))).toMatch(/^LimitError: a lease's note says what you are doing with it/);
});

test('a note is counted in characters as message text is, and is one line: no line break, tab or other control character', async () => {
  const { konnect, bo } = await hub();
  // Counted in code points, as messages are: 200 emoji are 400 UTF-16 units, and allowed.
  expect(await konnect.claimLease(bo, 'wide', { note: '😀'.repeat(MAX_LEASE_NOTE) })).toMatchObject({ claimed: true, lease: { note: '😀'.repeat(MAX_LEASE_NOTE) } });
  expect(await rejection(konnect.claimLease(bo, 'wider', { note: '😀'.repeat(MAX_LEASE_NOTE + 1) })))
    .toMatch(new RegExp(`^LimitError: the lease's note is ${MAX_LEASE_NOTE + 1} characters; the limit is ${MAX_LEASE_NOTE}`));
  for (const bad of ['two\nlines', 'cr\rhere', 'tab\there', 'nul\u0000here', 'bell\u0007', 'del\u007f', 'c1\u0085', 'ls\u2028', 'ps\u2029']) {
    expect(await rejection(konnect.claimLease(bo, 'lined', { note: bad }))).toMatch(/^LimitError: a lease's note is one line shown to the other members: no line breaks, tabs or other control characters/);
    // A renewal's note is checked the same way.
    expect(await rejection(konnect.claimLease(bo, 'wide', { note: bad }))).toMatch(/one line shown to the other members/);
  }
  expect((await konnect.listLeases(bo)).leases.map((l) => l.name)).toStrictEqual(['wide']);
});

/**
 * Runs `inject` on the transaction's own connection right after the statement whose SQL includes
 * `marker` returns, once: a write by another claimant landing at that exact point, as far as one
 * connection lets a test place it.
 */
function after(konnect: TestKonnect, marker: string, inject: (q: (sql: string, params?: unknown[]) => Promise<unknown>, result: { rows: Record<string, unknown>[] }) => Promise<void>) {
  const proto = Object.getPrototypeOf(konnect.db);
  const query = proto.query;
  const state = { fired: false };
  proto.query = async function (this: unknown, sql: string, params?: unknown[]) {
    const result = await query.call(this, sql, params);
    if (!state.fired && sql.includes(marker)) {
      state.fired = true;
      await inject((s, p) => query.call(this, s, p), result);
    }
    return result;
  };
  return { state, restore: () => { proto.query = query; } };
}

test('a release or a break ends only the holding it read: a lease claimed meanwhile by someone else is left alone', async () => {
  const { konnect, ann, bo, boAgent } = await hub();
  // bo-claude's lease expires, and ann claims the name, between bo-claude's read of it and its release.
  await konnect.claimLease(boAgent, 'testdb');
  const replace = (holder: string) => (q: (sql: string, params?: unknown[]) => Promise<unknown>) => q(
    `update team_lease set holder = $1, claimed_at = clock_timestamp() + interval '1 second', expires_at = clock_timestamp() + interval '1 hour', note = 'theirs' where name = 'testdb'`, [holder]).then(() => undefined);
  let hook = after(konnect, 'l.claimed_at::text as key', replace('ann'));
  try {
    expect(await konnect.releaseLease(boAgent, 'testdb')).toStrictEqual({ released: false, name: 'testdb' });
  } finally { hook.restore(); }
  expect(hook.state.fired).toBe(true);
  expect((await konnect.listLeases(ann)).leases).toMatchObject([{ name: 'testdb', holder: 'ann', note: 'theirs' }]);

  // A break that read ann's lease never ends bo's, claimed in its place meanwhile, nor says it broke ann's.
  hook = after(konnect, 'l.claimed_at::text as key', replace('bo'));
  try {
    expect(await konnect.breakLease(bo, 'testdb')).toStrictEqual({ broken: false, name: 'testdb' });
  } finally { hook.restore(); }
  expect(hook.state.fired).toBe(true);
  expect((await konnect.listLeases(ann)).leases).toMatchObject([{ name: 'testdb', holder: 'bo', note: 'theirs' }]);
  expect((await konnect.db.query(`select ended_by from team_lease where name = 'testdb'`)).rows).toStrictEqual([{ ended_by: null }]);

  // Unhooked, each ends the lease it reads.
  expect(await konnect.breakLease(ann, 'testdb')).toMatchObject({ broken: true, lease: { holder: 'bo' } });
});

test('a claim judges every lease at one moment: one that expires mid-claim is still its holder\'s, renewed, and still refuses another', async () => {
  const { konnect, ann, boAgent } = await hub();
  // Right after the claim reads its moment, the lease is made to expire one microsecond later, so it
  // is live at that moment and expired at every later clock reading the claim could have made.
  const expireJustAfter = (q: (sql: string, params?: unknown[]) => Promise<unknown>, result: { rows: Record<string, unknown>[] }) =>
    q(`update team_lease set expires_at = $1::timestamptz + interval '1 microsecond' where name = 'testdb'`, [result.rows[0].at]).then(() => undefined);
  await konnect.claimLease(boAgent, 'testdb', { seconds: 60 });

  let hook = after(konnect, 'clock_timestamp()::text as at', expireJustAfter);
  try {
    expect(await konnect.claimLease(ann, 'testdb')).toMatchObject({ claimed: false, lease: { holder: 'bo-claude' } });
  } finally { hook.restore(); }
  expect(hook.state.fired).toBe(true);

  await konnect.claimLease(boAgent, 'testdb', { seconds: 60 });
  hook = after(konnect, 'clock_timestamp()::text as at', expireJustAfter);
  let renewed;
  try { renewed = await konnect.claimLease(boAgent, 'testdb', { seconds: 600 }); } finally { hook.restore(); }
  expect(renewed).toMatchObject({ claimed: true, renewed: true, lease: { holder: 'bo-claude' } });
  expect(seconds(new Date().toISOString(), renewed!.lease.expires_at)).toBeGreaterThan(590);
});

test(`a member holds at most ${MAX_LEASES_PER_MEMBER} leases in a team, and a team at most ${MAX_LEASES}: past either, refused, saying which`, async () => {
  const { konnect, ann, bo, boAgent } = await hub();
  for (let i = 0; i < MAX_LEASES_PER_MEMBER; i++) await konnect.claimLease(bo, `bo-${i}`);
  expect(await rejection(konnect.claimLease(bo, 'one-more'))).toMatch(new RegExp(`^LimitError: you hold ${MAX_LEASES_PER_MEMBER} leases in team hub, the most a member holds at once`));
  // Renewing one held is no new lease; another member is counted apart, an agent of bo's too.
  expect(await konnect.claimLease(bo, 'bo-0')).toMatchObject({ claimed: true, renewed: true });
  expect(await konnect.claimLease(boAgent, 'one-more')).toMatchObject({ claimed: true });
  // One expired is free, and no longer counted.
  await expire(konnect, 'bo-1');
  expect(await konnect.claimLease(bo, 'one-more-2')).toMatchObject({ claimed: true });

  // The team's limit: fill it with rows as members would, then a claim is refused.
  await konnect.db.query(`delete from team_lease`);
  await konnect.db.query(
    `insert into team_lease(team_id, name, holder, expires_at) select 'hub', 'n-' || i, case when i % 2 = 0 then 'ann' else 'ann-claude' end, now() + interval '1 hour'
       from generate_series(1, $1) i`, [MAX_LEASES]);
  expect(await rejection(konnect.claimLease(bo, 'past-the-team'))).toMatch(new RegExp(`^LimitError: team hub holds ${MAX_LEASES} leases, the most a team holds at once`));
  expect((await konnect.listLeases(ann)).leases).toHaveLength(MAX_LEASES);
});

test('two members claiming one free name at once: exactly one holds it, and the other sees their lease', async () => {
  const { konnect, ann, bo, annAgent, boAgent } = await hub();
  const sessions = [ann, bo, annAgent, boAgent];
  for (let round = 0; round < 5; round++) {
    const name = `race-${round}`;
    const results = await Promise.all(sessions.map((s) => konnect.claimLease(s, name)));
    const winners = results.filter((r) => r.claimed);
    expect(winners).toHaveLength(1);
    for (const r of results) expect(r.lease).toStrictEqual(winners[0].lease);
  }
});

test('a member removed or leaving loses their leases and their agents\' there; an agent removed by its owner loses its own; elsewhere they keep theirs', async () => {
  const { konnect, ann, bo, annAgent, boAgent } = await hub();
  await konnect.createTeam('side', { owner: 'bo' });
  // bo-claude holds one in another team too (written as a claim there would write it: one session per machine here).
  await konnect.db.query(`insert into team_lease(team_id, name, holder, expires_at) values ('side', 'testdb', 'bo-claude', now() + interval '1 hour')`);

  await konnect.claimLease(bo, 'bo-thing');
  await konnect.claimLease(boAgent, 'agent-thing');
  await konnect.claimLease(annAgent, 'ann-thing');
  await konnect.removeTeamMember(ann, 'bo');
  expect((await konnect.listLeases(ann)).leases.map((l) => l.name)).toStrictEqual(['ann-thing']);
  expect((await konnect.db.query(`select team_id, name from team_lease order by team_id, name`)).rows)
    .toStrictEqual([{ team_id: 'hub', name: 'ann-thing' }, { team_id: 'side', name: 'testdb' }]);

  // Leaving takes them too.
  await konnect.grant('hub', 'bo', 'write');
  await konnect.grant('hub', 'bo-claude', 'write');
  const bo2 = await konnect.openSession('bo', 'engineer', { team: 'hub' });
  const boAgent2 = await konnect.openSession('bo-claude', 'engineer', { team: 'hub' });
  await konnect.claimLease(bo2, 'bo-thing');
  await konnect.claimLease(boAgent2, 'agent-thing');
  await konnect.leaveTeam(bo2);
  expect((await konnect.listLeases(ann)).leases.map((l) => l.name)).toStrictEqual(['ann-thing']);

  // An agent removed by its owner: its leases there go, its owner's stay.
  await konnect.claimLease(ann, 'ann-own');
  await konnect.removeOwnAgent(ann, 'claude');
  expect((await konnect.listLeases(ann)).leases.map((l) => [l.name, l.holder])).toStrictEqual([['ann-own', 'ann']]);
  expect((await konnect.db.query(`select count(*)::int as n from team_lease where holder = 'ann-claude'`)).rows[0]).toStrictEqual({ n: 0 });
});

test('a lease whose holder lost their access some other way is free, though its row is still there', async () => {
  const { konnect, ann, boAgent } = await hub();
  await konnect.claimLease(boAgent, 'testdb');
  await konnect.revoke('hub', 'bo-claude');
  expect(await konnect.listLeases(ann)).toStrictEqual({ leases: [] });
  expect(await konnect.claimLease(ann, 'testdb')).toMatchObject({ claimed: true, renewed: false, lease: { holder: 'ann' } });
});

test('only a member lists or claims: not a reader of a public team; and a lease in another team is never seen', async () => {
  const konnect = await openKonnect();
  for (const id of ['cy', 'dee']) await konnect.addActor(id);
  await konnect.createTeam('open', { owner: 'cy', visibility: 'public' });
  const dee = await konnect.openSession('dee', 'product', { team: 'open' });
  const cyOpen = await konnect.openSession('cy', 'product', { team: 'open' });
  const refusal = /^AccessError: dee is not a member of kolab open: its leases are for those who hold access there/;
  await konnect.claimLease(cyOpen, 'testdb');
  expect(await rejection(konnect.listLeases(dee))).toMatch(refusal);
  expect(await rejection(konnect.claimLease(dee, 'testdb'))).toMatch(refusal);
  expect(await rejection(konnect.claimLease(dee, 'other'))).toMatch(refusal);
  expect(await rejection(konnect.releaseLease(dee, 'testdb'))).toMatch(refusal);
  expect(await rejection(konnect.breakLease(dee, 'testdb'))).toMatch(refusal);
  expect((await konnect.db.query(`select count(*)::int as n from team_lease`)).rows[0]).toStrictEqual({ n: 1 });

  // Per team: the same name in another is another lease, and neither is seen from the other.
  const { konnect: k, ann, bo } = await hub(konnect);
  expect(await k.claimLease(bo, 'testdb')).toMatchObject({ claimed: true, renewed: false, lease: { holder: 'bo' } });
  expect((await k.listLeases(ann)).leases.map((l) => [l.name, l.holder])).toStrictEqual([['testdb', 'bo']]);
  expect((await k.listLeases(cyOpen)).leases.map((l) => [l.name, l.holder])).toStrictEqual([['testdb', 'cy']]);
  expect(await rejection(k.releaseLease(ann, 'testdb'))).toMatch(/held by bo until/);
});

test('an archived team\'s leases change no more', async () => {
  const { konnect, bo } = await hub();
  await konnect.claimLease(bo, 'testdb');
  await konnect.archive({ team: 'hub' });
  expect(await rejection(konnect.db.query(`update team_lease set note = 'x'`))).toMatch(/archived/);
  expect(await rejection(konnect.db.query(`delete from team_lease`))).toMatch(/archived/);
});
