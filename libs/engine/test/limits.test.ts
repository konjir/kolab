// Limits (W2.21, P13, D71): names and titles are refused past their limit, with a message that
// names it; and a person and their agents send at most so many messages an hour, together, counted
// in the database (the budget itself: messages.test.ts).
import { expect, test } from '@jest/globals';
import { MAX_TEAM_TITLE, MAX_NAME, RATE_WINDOW_MS } from '@konjir/types';
import { people, rejection, setup } from '@konjir/engine/testing';
import { ADMIN_DOER } from '@konjir/types';

const long = (n: number) => 'x'.repeat(n);

test('the limit holds when many send at once: each takes its turn in the database', async () => {
  const { konnect, engineer } = await setup();
  Object.assign(konnect.rates, { messages: 5 });
  const tries = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => konnect.sendMessage(engineer, 'alice', `At once ${i}?`)));
  expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(5);
  expect(tries.filter((t) => t.status === 'rejected').map((t) => String((t as PromiseRejectedResult).reason).split(':')[0])).toStrictEqual(Array(35).fill('LimitError'));
  expect((await konnect.db.query(`select 1 from message where sent_by = 'bob'`)).rows).toHaveLength(5);
  // Every hold was used or given back: Bob's budget holds the 5 messages, and nothing is held.
  expect((await konnect.db.query(`select kind, count(*)::int as n from rate_event where not held and owner_id = 'bob' group by kind order by kind`)).rows)
    .toStrictEqual([{ kind: 'message', n: 5 }]);
  expect((await konnect.db.query(`select 1 from rate_event where held`)).rows).toStrictEqual([]);
}, 120_000);

test('a call that fails after taking its place in the budget gives it back, and a hold its process never gave back stops counting', async () => {
  const { konnect, engineer } = await setup();
  Object.assign(konnect.rates, { messages: 2 });
  // A message to someone who isn't a member is refused: whatever place it took is given back, so Bob still sends twice.
  for (let i = 0; i < 3; i++) expect(await rejection(konnect.sendMessage(engineer, 'nobody', 'Anyone?'))).toMatch(/not a member/);
  await konnect.sendMessage(engineer, 'alice', 'Within a day of what?');
  await konnect.sendMessage(engineer, 'alice', 'By whom?');
  expect(await rejection(konnect.sendMessage(engineer, 'alice', 'And refunds?'))).toMatch(/LimitError: bob and bob's agents sent 2 messages/);
  expect((await konnect.db.query(`select 1 from rate_event where held`)).rows).toStrictEqual([]);
  // A hold left by a process that stopped mid-write counts for ten minutes, then not at all.
  Object.assign(konnect.rates, { messages: 3 });
  await konnect.db.query(`insert into rate_event(id, owner_id, kind) values ('message:bob:lost', 'bob', 'message')`);
  expect(await rejection(konnect.sendMessage(engineer, 'alice', 'And refunds?'))).toMatch(/LimitError: bob and bob's agents sent 3 messages/);
  await konnect.db.query(`update rate_event set created_at = now() - interval '11 minutes' where id = 'message:bob:lost'`);
  await konnect.sendMessage(engineer, 'alice', 'And refunds?');
  expect((await konnect.db.query(`select id from rate_event where held or id = 'message:bob:lost'`)).rows).toStrictEqual([]);
  // Asked with a limit of 0, kj_rate_take only counts: it holds nothing.
  expect((await konnect.db.query<{ r_count: number }>(`select * from kj_rate_take('bob', 'message', $1, 0, 0)`, [RATE_WINDOW_MS])).rows[0].r_count).toBe(3);
});

test('an organization\'s agents share one budget of the organization\'s, with its own limit, apart from each person\'s', async () => {
  const { konnect, engineer } = await setup();
  // Two agents of the organization that owns the test team, and one of Bob's.
  await people(konnect, ['org-a', 'org-b'], { owner: 'test-org', layers: ['technical'] });
  await people(konnect, 'bob-claude', { owner: 'bob', layers: ['technical'] });
  const [orgA, orgB, bobs] = await Promise.all(['org-a', 'org-b', 'bob-claude'].map((id) => konnect.openSession(id, 'engineer', { by: ADMIN_DOER })));
  Object.assign(konnect.rates, { messages: 2, orgMessages: 5 });
  // Past a person's limit of 2, the organization's agents go on, to the organization's 5, together.
  for (let i = 0; i < 3; i++) await konnect.sendMessage(orgA, 'alice', `From a, ${i}?`);
  for (let i = 0; i < 2; i++) await konnect.sendMessage(orgB, 'alice', `From b, ${i}?`);
  expect(await rejection(konnect.sendMessage(orgB, 'alice', 'One more?')))
    .toMatch(/^LimitError: org-b, with the rest of organization test-org's agents, sent 5 messages in the last hour; the limit is 5 in an hour, shared by an organization's agents\. Wait \d+ minutes? before sending again/);
  expect(await rejection(konnect.sendMessage(orgA, 'alice', 'One more?'))).toMatch(/^LimitError: org-a, with the rest of organization test-org's agents, sent 5/);
  // A person's budget is apart from it, and still a person's: Bob and his agent send twice.
  await konnect.sendMessage(engineer, 'alice', 'From Bob?');
  await konnect.sendMessage(bobs, 'alice', 'From Bob\'s agent?');
  expect(await rejection(konnect.sendMessage(bobs, 'alice', 'Again?'))).toMatch(/^LimitError: bob-claude, with the rest of bob's agents and bob, sent 2 .* the limit is 2 in an hour, shared by a person and their agents/);
  // Lifting the organization's limit lifts only the organization's.
  Object.assign(konnect.rates, { orgMessages: Infinity });
  await konnect.sendMessage(orgB, 'alice', 'One more.');
  expect(await rejection(konnect.sendMessage(engineer, 'alice', 'Bob.'))).toMatch(/^LimitError: bob and bob's agents sent 2 messages/);
});

test('team titles count characters, and the admin\'s names and titles are capped too', async () => {
  const { konnect } = await setup();
  // 100 emoji is 100 characters: within a team's title.
  await konnect.makeOwnTeam('alice', 'alices', '🙂'.repeat(MAX_TEAM_TITLE));
  expect(await rejection(konnect.makeOwnTeam('alice', 'alices2', '🙂'.repeat(MAX_TEAM_TITLE + 1)))).toMatch(/a team's title is 1 to 100 characters/);
  expect(await rejection(konnect.createTeam('big', { owner: 'alice', title: long(MAX_TEAM_TITLE + 1) }))).toMatch(/a team's title is at most 100 characters/);
  expect(await rejection(konnect.createTeam('k'.repeat(41), { owner: 'alice' }))).toMatch(/up to 40 lowercase letters/);
  expect(await rejection(konnect.addActor('a'.repeat(MAX_NAME + 1)))).toMatch(/LimitError: an actor's id is 101 characters; the limit is 100/);
  expect(await rejection(konnect.addActor('zed', { name: long(MAX_NAME + 1) }))).toMatch(/LimitError: an actor's name is/);
  expect(await rejection(konnect.addOrganization('o'.repeat(MAX_NAME + 1)))).toMatch(/LimitError: an account's id is/);
  expect(await rejection(konnect.addOrgTeam('test-org', 't'.repeat(MAX_NAME + 1)))).toMatch(/LimitError: a team's name is/);
});


test('a write that commits after its hold was pruned is counted all the same, and only konnect takes or gives back a place', async () => {
  const { konnect } = await setup();
  const take = async () => (await konnect.db.query<{ r_hold: string }>(`select * from kj_rate_take('bob', 'message', $1, 100, 100)`, [RATE_WINDOW_MS])).rows[0].r_hold;
  const first = await take();
  // The write waited past ten minutes for its locks: the next take prunes its hold.
  await konnect.db.query(`update rate_event set created_at = now() - interval '11 minutes' where id = $1`, [first]);
  const second = await take();
  expect((await konnect.db.query(`select 1 from rate_event where id = $1`, [first])).rows).toStrictEqual([]);
  // Its use puts the event back, used, from now; the other hold is used in place.
  await konnect.db.query(`select kj_rate_use($1)`, [first]);
  await konnect.db.query(`select kj_rate_use($1)`, [second]);
  expect((await konnect.db.query<{ id: string; owner_id: string; kind: string; held: boolean; fresh: boolean }>(
    `select id, owner_id, kind, held, created_at > now() - interval '1 minute' as fresh from rate_event where id = any($1) order by id = $2 desc`, [[first, second], first])).rows)
    .toStrictEqual([
      { id: first, owner_id: 'bob', kind: 'message', held: false, fresh: true },
      { id: second, owner_id: 'bob', kind: 'message', held: false, fresh: true },
    ]);
  // A used event isn't given back.
  await konnect.db.query(`select kj_rate_release($1)`, [first]);
  expect((await konnect.db.query(`select 1 from rate_event where id = $1`, [first])).rows).toHaveLength(1);
  expect(await rejection(konnect.db.query(`select kj_rate_use('not-a-hold')`))).toMatch(/not a rate hold/);
  // A session's role (kj_agent) may use its own hold as its write commits, but never take or give back a place.
  const asAgent = (sql: string, params: unknown[] = []) => konnect.db.transaction(async (tx) => { await tx.exec('set local role kj_agent'); await tx.query(sql, params); });
  expect(await rejection(asAgent(`select * from kj_rate_take('alice', 'message', 3600000, 100, 100)`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(`select kj_rate_release($1)`, [second]))).toMatch(/permission denied/);
  await asAgent(`select kj_rate_use($1)`, [second]);
});

