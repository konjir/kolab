// Limits (W2.21, P13, D71): names and titles are refused past their limit, with a message that
// names it. (Messages have no hourly limit: messages.test.ts.)
import { expect, test } from '@jest/globals';
import { MAX_TEAM_TITLE, MAX_NAME } from '@konjir/types';
import { rejection, setup } from '@konjir/engine/testing';

const long = (n: number) => 'x'.repeat(n);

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
