// Agents are actors of their own (W1.14; D30, DAT10, ENF4, ENF5, ROL4): each is owned by an
// account, holds its own sessions, and is the author of what it writes.
import { expect, test } from '@jest/globals';
import { ActorError, sessionKey } from '@konjir/engine';
import { TEST_TEAM, openKonnect, people, rejection } from '@konjir/engine/testing';

/** Alice, with Write on both layers of the test team, and three agents of hers with the same. */
async function aliceAndHerAgents() {
  const konnect = await openKonnect();
  await people(konnect, []);
  await konnect.addActor('alice', { name: 'Alice' });
  await konnect.grant(TEST_TEAM, 'alice', 'write');
  await people(konnect, ['alice-pm', 'alice-pm-2', 'alice-eng'], { owner: 'alice' });
  return konnect;
}

test('two agents of one person hold sessions at the same time, and each message records the agent that sent it', async () => {
  const konnect = await aliceAndHerAgents();
  const pm = await konnect.openSession('alice-pm', 'product');
  const pm2 = await konnect.openSession('alice-pm-2', 'product');
  const eng = await konnect.openSession('alice-eng', 'engineer');
  const self = await konnect.openSession('alice', 'product');   // the owner keeps her own session too

  expect(await konnect.sessionInfo(pm)).toStrictEqual({
    session: sessionKey(pm), actor: 'alice-pm', kind: 'agent', owner: 'alice', role: 'product', layer: 'functional',
    team: TEST_TEAM, access: { level: 'write', layers: ['functional', 'technical'] },
  });
  expect(await konnect.sessionInfo(pm2)).toMatchObject({ actor: 'alice-pm-2', kind: 'agent', owner: 'alice' });
  expect(await konnect.sessionInfo(self)).toMatchObject({ actor: 'alice', kind: 'person', owner: null });

  // Each agent, and Alice herself, says something in the same channel while every session is open:
  // each message is from the one that sent it, never from its owner (D25).
  const sent = [];
  for (const [session, text] of [[pm, 'Checkout completes in 30 seconds.'], [pm2, 'Checkout completes in 10 seconds.'], [eng, 'A queue worker finalizes orders.'], [self, 'Thanks, all.']]) {
    sent.push(await konnect.sendChannelMessage(session, 'general', text));
  }
  expect(sent.map((m) => m.from)).toStrictEqual(['alice-pm', 'alice-pm-2', 'alice-eng', 'alice']);
  expect((await konnect.db.query(`select sent_by from channel_message where id = any($1::text[]) order by sent_at, id`, [sent.map((m) => m.id)])).rows.map((r) => r.sent_by))
    .toStrictEqual(['alice-pm', 'alice-pm-2', 'alice-eng', 'alice']);
});

test('one open session per agent: an agent with a session must end it before opening another', async () => {
  const konnect = await aliceAndHerAgents();
  const first = await konnect.openSession('alice-pm', 'product');
  expect(await rejection(konnect.openSession('alice-pm', 'engineer'))).toMatch(/ActorError: alice-pm already has an open session; end it before opening another/);
  await konnect.openSession('alice-pm-2', 'engineer');   // her other agent is unaffected
  await konnect.endSession(first);
  expect(await konnect.sessionInfo(await konnect.openSession('alice-pm', 'engineer'))).toMatchObject({ actor: 'alice-pm', role: 'engineer' });
});

test("an agent's owner must be an account that exists", async () => {
  const konnect = await aliceAndHerAgents();
  expect(await rejection(konnect.addActor('stray', { owner: 'nobody' }))).toMatch(/ActorError: no account nobody to own stray/);
  expect(await rejection(konnect.addActor('sub-agent', { owner: 'alice-pm' }))).toMatch(/ActorError: alice-pm is an agent/);
  await expect(konnect.openSession('nobody', 'product')).rejects.toBeInstanceOf(ActorError);
  expect(await konnect.listActors({ owner: 'alice' })).toStrictEqual([
    { id: 'alice-eng', name: 'alice-eng', kind: 'agent', owner: 'alice' },
    { id: 'alice-pm', name: 'alice-pm', kind: 'agent', owner: 'alice' },
    { id: 'alice-pm-2', name: 'alice-pm-2', kind: 'agent', owner: 'alice' },
  ]);
  expect(await konnect.actor('alice')).toStrictEqual({ id: 'alice', name: 'Alice', kind: 'person', owner: null });
});

test('the database refuses an agent with no owner, a person with one, an agent owned by an agent, a person with no user account, and a bad id', async () => {
  const konnect = await aliceAndHerAgents();
  const insert = (id: string, kind: string, owner: string | null) =>
    konnect.db.query(`insert into actor(id, name, kind, owner_id) values ($1, $1, $2, $3)`, [id, kind, owner]);
  expect(await rejection(insert('orphan', 'agent', null))).toMatch(/actor_owner_check/);
  expect(await rejection(insert('owned-person', 'person', 'alice'))).toMatch(/actor_owner_check/);
  expect(await rejection(insert('sub-agent', 'agent', 'alice-pm'))).toMatch(/actor_owner_is_account/);
  expect(await rejection(insert('stray', 'agent', 'nobody'))).toMatch(/actor_owner_is_account/);
  expect(await rejection(insert('no-account', 'person', null))).toMatch(/actor_person_is_user/);
  expect(await rejection(insert('robot', 'robot', null))).toMatch(/actor_kind_check/);
  expect(await rejection(insert('kolab', 'person', null))).toMatch(/actor_id_check/);
  expect(await rejection(insert('', 'person', null))).toMatch(/actor_id_check/);
  expect(await rejection(insert('a b', 'person', null))).toMatch(/actor_id_check/);
});

test("an actor's kind and owner never change, so past authorship can't be rewritten", async () => {
  const konnect = await aliceAndHerAgents();
  await konnect.addActor('bob');
  await konnect.addActor('carol');
  const update = (sql: string) => konnect.db.query(`update actor set ${sql}`);
  expect(await rejection(update(`owner_id = 'bob' where id = 'alice-pm'`))).toMatch(/actor alice-pm: kind and owner never change/);
  expect(await rejection(update(`kind = 'person', owner_id = null where id = 'alice-pm'`))).toMatch(/kind and owner never change/);
  expect(await rejection(update(`kind = 'agent', owner_id = 'bob' where id = 'carol'`))).toMatch(/kind and owner never change/);
  expect(await rejection(update(`kind = 'agent', owner_id = 'bob' where id = 'alice'`))).toMatch(/kind and owner never change/);
  await update(`name = 'Alice Liddell' where id = 'alice'`);   // a name may change
  expect(await konnect.actor('alice-pm')).toMatchObject({ kind: 'agent', owner: 'alice' });
});

test('an actor id must be valid, new and not a reserved name', async () => {
  const konnect = await aliceAndHerAgents();
  expect(await rejection(konnect.addActor('alice'))).toMatch(/ActorError: actor alice already exists/);
  expect(await rejection(konnect.addActor('alice-pm', { owner: 'alice' }))).toMatch(/ActorError: actor alice-pm already exists/);
  expect(await rejection(konnect.addActor('kolab'))).toMatch(/ActorError: "kolab" is reserved/);
  expect(await rejection(konnect.addActor(''))).toMatch(/ActorError: "" isn't a valid actor id/);
  expect(await rejection(konnect.addActor('two words'))).toMatch(/ActorError: "two words" isn't a valid actor id/);
  await konnect.addActor('lee@konjir.com');
});

