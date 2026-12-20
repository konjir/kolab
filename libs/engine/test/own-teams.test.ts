// A person makes a team of their own (D54), within limits, and moves a session between teams
// and roles in one transaction (the web interface's team picker and role switch).
import { expect, test } from '@jest/globals';
import type { KonnectEvent } from '@konjir/types';
import { people, rejection, setup } from '../src/testing.js';

test('a person who writes makes a private team of their own, within the cap, the rate, the grammar and the reserved names', async () => {
  const { konnect, aliceSession } = await setup();
  konnect.ownTeams.max = 4;
  konnect.ownTeams.burst = 3;
  await konnect.createOwnTeam(aliceSession, 'alices', { title: 'Alice\'s' });
  expect((await konnect.listTeams()).find((k) => k.id === 'alices')).toMatchObject({ owner: 'alice', title: 'Alice\'s', visibility: 'private' });

  for (const name of ['kolab', 'konjir', 'konjir-site', 'konjir-brand', 'konjirx']) {
    expect(await rejection(konnect.createOwnTeam(aliceSession, name, { title: 'Mine' }))).toMatch(/TenancyError: the team name .* is reserved/);
  }
  expect(await rejection(konnect.createOwnTeam(aliceSession, 'Bad_Name', { title: 'x' }))).toMatch(/isn't a valid team name/);
  expect(await rejection(konnect.createOwnTeam(aliceSession, 'a'.repeat(41), { title: 'x' }))).toMatch(/isn't a valid team name/);
  expect(await rejection(konnect.createOwnTeam(aliceSession, 'long-title', { title: 'x'.repeat(101) }))).toMatch(/title is 1 to 100 characters/);
  expect(await rejection(konnect.createOwnTeam(aliceSession, 'test', { title: 'Taken' }))).toMatch(/the team name test is taken/);

  // The rate: three in the window, then wait.
  await konnect.createOwnTeam(aliceSession, 'alices-2', { title: 'Two' });
  await konnect.createOwnTeam(aliceSession, 'alices-3', { title: 'Three' });
  expect(await rejection(konnect.createOwnTeam(aliceSession, 'alices-4', { title: 'Four' }))).toMatch(/wait a while/);
  // The cap: a person owns at most ownTeams.max.
  konnect.ownTeams.burst = 100;
  await konnect.createOwnTeam(aliceSession, 'alices-4', { title: 'Four' });
  expect(await rejection(konnect.createOwnTeam(aliceSession, 'alices-5', { title: 'Five' }))).toMatch(/you own 4 teams, the most a person may own here \(4\)/);
});

test('a reader, an agent and the admin\'s teams: only a person with Write makes one', async () => {
  const { konnect } = await setup();
  const reader = await konnect.openSession('carol');
  expect(await rejection(konnect.createOwnTeam(reader, 'carols', { title: 'C' }))).toMatch(/AccessError: making a team needs Write/);
  await people(konnect, 'alice-pm', { owner: 'alice' });
  const agent = await konnect.openSession('alice-pm');
  expect(await rejection(konnect.createOwnTeam(agent, 'agents', { title: 'A' }))).toMatch(/AccessError: alice-pm is an agent/);
  // The admin's createTeam keeps no such limits: it may make a reserved name.
  await konnect.createTeam('konjir-site', { owner: 'test-org' });
});

test('a switch ends the session and opens another in one transaction; a refused one leaves it open', async () => {
  const { konnect, aliceSession } = await setup();
  await konnect.createTeam('second', { owner: 'test-org' });
  const events: KonnectEvent[] = [];
  konnect.onEvent((e) => events.push(e));
  expect(await rejection(konnect.switchSession(aliceSession, { team: 'second' }))).toMatch(/no team second you can reach/);
  expect([await konnect.sessionOpen(aliceSession), events]).toStrictEqual([true, []]);   // intact, and nothing signalled

  await konnect.grant('second', 'alice', 'read');
  const next = await konnect.switchSession(aliceSession, { team: 'second' });
  expect([await konnect.sessionOpen(aliceSession), await konnect.sessionOpen(next)]).toStrictEqual([false, true]);
  expect(await konnect.sessionInfo(next)).toMatchObject({ actor: 'alice', team: 'second' });
  expect(events.filter((e) => 'session' in e)).toHaveLength(1);
  expect(await rejection(konnect.switchSession(aliceSession, { team: 'test' }))).toMatch(/this session has ended/);
});
