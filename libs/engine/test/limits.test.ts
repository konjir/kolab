// Limits (W2.21, P13, D71): names and titles are refused past their limit, with a message that
// names it. (Messages have no hourly limit: messages.test.ts.)
import { expect, test } from '@jest/globals';
import { MAX_TEAM_TITLE, MAX_NAME } from '@konjir/types';
import { people, rejection, setup } from '@konjir/engine/testing';
import { ADMIN_DOER } from '@konjir/types';

const long = (n: number) => 'x'.repeat(n);

test('an organization\'s agents send as anyone does, with no limit of the organization\'s: nothing is counted for them either', async () => {
  const { konnect, aliceSession } = await setup();
  // Two agents of the organization that owns the test team: they shared one budget of the organization's.
  await people(konnect, ['org-a', 'org-b'], { owner: 'test-org' });
  const [orgA, orgB] = await Promise.all(['org-a', 'org-b'].map((id) => konnect.openSession(id, { by: ADMIN_DOER })));
  for (let i = 0; i < 6; i++) await konnect.sendMessage(i % 2 ? orgA : orgB, 'alice', `From the organization, ${i}?`);
  await konnect.sendChannelMessage(orgA, 'general', 'And in the channel.');
  expect((await konnect.readMessages(aliceSession)).messages.map((m) => m.from)).toStrictEqual(['org-b', 'org-a', 'org-b', 'org-a', 'org-b', 'org-a']);
  expect((await konnect.db.query(`select 1 from channel_message where sent_by = 'org-a'`)).rows).toHaveLength(1);
  expect((await konnect.db.query(`select 1 from rate_event`)).rows).toStrictEqual([]);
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
