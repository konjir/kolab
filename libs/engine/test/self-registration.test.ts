// konnect is by invitation (Lee, 2026-12-15): someone with no account signs up only when an
// invitation waits for their identity, or as the initial admin while konnect has none; an admin adds
// anyone else by linking their identity. Only a Konjir admin makes teams.
import { expect, test } from '@jest/globals';
import { ADMIN_DOER } from '@konjir/types';
import { SignUpClosedError, type AccountLookup } from '../src/index.js';
import { openKonnect, rejection } from '../src/testing.js';

const github = (subject: string, login: string) => ({ provider: 'github', subject, login });
const ACCOUNTS: Record<string, { subject: string; login: string; person: boolean }> = {
  bob: { subject: '22', login: 'bob', person: true },
  cy: { subject: '33', login: 'cy', person: true },
};
const lookup = { provider: 'github', find: (async (login) => ACCOUNTS[login.toLowerCase()]) as AccountLookup };

/** Ann, an admin, owns `anns`; konnect is then by invitation. */
async function closed() {
  const konnect = await openKonnect({ selfRegistration: false });
  await konnect.addActor('ann', { by: ADMIN_DOER });
  await konnect.linkIdentity('ann', github('11', 'ann'), { by: ADMIN_DOER });
  await konnect.makeAdmin('ann', { by: ADMIN_DOER });
  await konnect.makeOwnTeam('ann', 'anns', 'Ann\'s');
  const session = await konnect.openSession('ann', { team: 'anns' });
  return { konnect, session };
}

test('someone with no account and no invitation is refused at sign-in, and nothing is made for them', async () => {
  const { konnect } = await closed();
  const e = await konnect.signInWith(github('77', 'stranger')).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(SignUpClosedError);
  expect(String(e)).toContain('by invitation, and no invitation waits for @stranger');
  expect((await konnect.listActors()).map((a) => a.id)).not.toContain('stranger');
  // Someone with an account signs in as ever.
  expect(await konnect.signInWith(github('11', 'ann'))).toStrictEqual({ actor: 'ann', created: false });
});

test('an invitation waiting for an identity lets it sign up; a withdrawn one, or one for another identity, doesn\'t', async () => {
  const { konnect, session } = await closed();
  const r = await konnect.inviteAccounts(session, ['bob', 'cy'], lookup);
  expect(await konnect.signInWith(github('22', 'bob'))).toStrictEqual({ actor: 'bob', created: true });
  // The invitation is by GitHub's permanent id: the same login on another account isn't invited.
  expect(await rejection(konnect.signInWith(github('44', 'cy')))).toContain('no invitation waits for @cy');
  await konnect.withdrawInvitation(session, r.invited.find((i) => i.account === 'cy')!.id);
  expect(await rejection(konnect.signInWith(github('33', 'cy')))).toContain('no invitation waits for @cy');
});

test('a person an admin adds, by linking their identity, signs in uninvited', async () => {
  const { konnect } = await closed();
  await konnect.addActor('dee', { by: 'ann' });
  await konnect.linkIdentity('dee', github('55', 'dee'), { by: 'ann' });
  expect(await konnect.signInWith(github('55', 'dee'))).toStrictEqual({ actor: 'dee', created: false });
});

test('the initial admin signs up uninvited while konnect has no admin, and only then', async () => {
  const konnect = await openKonnect({ selfRegistration: false });
  konnect.initialAdmin.login = 'Lee';
  expect(await konnect.signInWith(github('1', 'lee'))).toStrictEqual({ actor: 'lee', created: true });
  expect(await konnect.isAdmin('lee')).toBe(true);
  // The login on another GitHub account, once konnect has an admin, is no one invited.
  expect(await rejection(konnect.signInWith(github('2', 'LEE')))).toContain('no invitation waits for @LEE');
});

test('only a Konjir admin makes a team: anyone else is refused by every way of making one, and their page offers none', async () => {
  const { konnect, session } = await closed();
  await konnect.inviteAccounts(session, ['bob'], lookup);
  const { actor: bob } = await konnect.signInWith(github('22', 'bob'));
  const only = 'only a Konjir admin makes teams here';
  expect(await konnect.teamMakerRefusal(bob)).toContain(only);
  expect(await konnect.teamMakerRefusal('ann')).toBeUndefined();
  expect(await rejection(konnect.makeOwnTeam(bob, 'bobs', 'Bob\'s'))).toContain(only);
  expect(await konnect.teamPlan(bob, 'bobs', 'create')).toMatchObject({ kind: 'refused', refused: `no team named bobs exists, and ${only}: ask one to make the team, or ask a team's owner to invite you` });
  expect((await konnect.setupPlan(bob, { team: 'bobs', agents: [] })).refused).toContain(only);
  expect((await konnect.listTeams()).map((k) => k.id)).not.toContain('bobs');
  // An admin makes one as before.
  await konnect.makeOwnTeam('ann', 'second', 'Second');
  expect(await konnect.teamPlan('ann', 'third', 'create')).toStrictEqual({ team: 'third', kind: 'make' });
});
