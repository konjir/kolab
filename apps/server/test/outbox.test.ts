// A server that boots runs the outbox's jobs a stopped process left behind (REV3, W1.8).
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect, people, persistentStore } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';

/** A database with a push job owed, of a message sent by a process that then stopped before it ran. */
async function owedPush() {
  const store = await persistentStore();
  const a = await openKonnect(store);
  await people(a, ['alice', 'bob']);
  const alice = await a.openSession('alice', 'product');
  const { id } = await a.sendMessage(alice, 'bob', 'Hello.');
  await a.db.query(`insert into outbox(id, kind, team_id, payload) values ('01JPUSHOWED0000000000000000', 'push', 'test', $1)`, [JSON.stringify({ message: id, kind: 'dm' })]);
  await a.db.close();   // as a process that dies: nothing it was doing finishes or cleans up
  return store;
}

test('a server that boots runs the job a stopped process owed, without being asked', async () => {
  const store = await owedPush();
  const server = await startServer({ adminToken: 'admin', ...store });
  closeAtEnd(server);
  const owed = async (k: Konnect) => (await k.db.query(`select 1 from outbox`)).rows.length;
  for (let i = 0; i < 200 && await owed(server.konnect); i++) await new Promise((r) => setTimeout(r, 50));
  expect(await owed(server.konnect)).toBe(0);
});

test('a server started with worker: false and migrate: false leaves the job a stopped process owed untouched (W2.24)', async () => {
  const store = await owedPush();
  const server = await startServer({ adminToken: 'admin', ...store, migrate: false, worker: false });
  closeAtEnd(server);
  const jobs = async () => (await server.konnect.db.query(`select * from outbox order by 1`)).rows;
  const before = await jobs();
  expect(before.length).toBe(1);
  await new Promise((r) => setTimeout(r, 1500));
  expect(await jobs()).toStrictEqual(before);
});
