// Invitations by account (migration 0053; Lee's instruction of 2026-11-16, konnect): a team's owner
// invites people by their GitHub usernames, each kept as the account's permanent id, so only that
// account accepts it; it waits until accepted or declined on the sign-in page, or withdrawn. A
// person's own sign-in that leaves the team to the page (choose:kolab, team:<name>), and a member
// removed or leaving, their agents with them. GitHub itself is never called: the lookup is injected.
import { createHash } from 'node:crypto';
import { expect, test } from '@jest/globals';
import { KONNECT_ROOT_ADDRESSES } from '@konjir/types';
import { isReservedTeamName, personScope, type AccountLookup } from '../src/index.js';
import { openKonnect, rejection, type TestKonnect } from '../src/testing.js';

const github = (subject: string, login: string) => ({ provider: 'github', subject, login });
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');
const VERIFIER = 'v'.repeat(43);
const CB = 'http://127.0.0.1:9/cb';

/** GitHub's accounts, as the lookup sees them: by login in any case. */
const ACCOUNTS: Record<string, { subject: string; login: string; person: boolean }> = {
  bob: { subject: '22', login: 'bob', person: true },
  cy: { subject: '33', login: 'cy', person: true },
  ann: { subject: '11', login: 'ann', person: true },
  'acme-org': { subject: '99', login: 'acme-org', person: false },
};
function lookup() {
  const asked: string[] = [];
  const find: AccountLookup = async (login) => { asked.push(login); return ACCOUNTS[login.toLowerCase()]; };
  return { provider: 'github', find, asked };
}

/** Ann, signed up with GitHub, owns `anns`, and works there as product. */
async function anns(konnect?: TestKonnect) {
  const k = konnect ?? await openKonnect();
  const { actor: ann } = await k.signInWith(github('11', 'ann'));
  await k.makeOwnTeam(ann, 'anns', 'Ann\'s');
  const session = await k.openSession(ann, { team: 'anns' });
  return { konnect: k, ann, session };
}

/** A person's own sign-in whose scope is `scope`, from an app on their own computer, signed in with GitHub as `who`, at its consent page. */
async function signingIn(konnect: TestKonnect, who: { subject: string; login: string }, scope: string, redirectUris = [CB]) {
  const client = (await konnect.registerClient({ name: 'konnect', redirectUris })).id;
  const { binding, state } = await konnect.beginAuthorization({ provider: 'github', clientId: client, redirectUri: redirectUris[0], codeChallenge: s256(VERIFIER), scope });
  const { actor: person } = await konnect.signInWith(github(who.subject, who.login));
  const { csrf } = await konnect.identifyAuthorization(binding, state, person);
  const exchange = (code: string) => konnect.exchangeCode({ code, clientId: client, redirectUri: redirectUris[0], codeVerifier: VERIFIER });
  return { client, binding, csrf, person, exchange };
}

test('no new team takes a name of konnect\'s root addresses, nor Konjir\'s own; a team screen\'s name, or one that only starts like a reserved one, is free', () => {
  for (const name of KONNECT_ROOT_ADDRESSES) expect([name, isReservedTeamName(name)]).toStrictEqual([name, true]);
  for (const name of ['about', 'oauth', 'server', 'sign-in', 'delete-account', 'dev', 'assets', 'kolab', 'konjir', 'konjir-x']) expect([name, isReservedTeamName(name)]).toStrictEqual([name, true]);
  for (const name of ['new', 'note', 'team', 'c', 'search', 'notifications', 'instructions', 'abouts', 'dev-team', 'hub', 'teams']) expect([name, isReservedTeamName(name)]).toStrictEqual([name, false]);
});

test('a scope that leaves the team to the page names choose:kolab or team:<name>, alone', () => {
  expect(personScope('konjir choose:kolab')).toStrictEqual({ choose: true });
  expect(personScope('konjir team:acme')).toStrictEqual({ team: 'acme' });
  expect(personScope('konjir kolab:anns role:product')).toBeUndefined();
  expect(personScope('konjir kolab:anns setup:cli:product')).toBeUndefined();
  expect(personScope('konjir team:anns agent:ann-cli')).toBeUndefined();
  // A role word, which older clients send, is ignored.
  expect(personScope('konjir choose:kolab role:engineer')).toStrictEqual({ choose: true });
  expect(personScope('konjir team:acme role:product')).toStrictEqual({ team: 'acme' });
  expect(personScope(null)).toBeUndefined();
  for (const bad of ['konjir team:Acme', 'konjir team:', `konjir team:${'a'.repeat(41)}`, 'konjir choose:anything', 'konjir team:a team:b', 'konjir choose:kolab team:a',
    'konjir team:a kolab:a', 'konjir choose:kolab agent:x', 'konjir team:a setup:cli:product', 'konjir choose:kolab as:self']) {
    expect([bad, 'error' in (personScope(bad) ?? {})]).toStrictEqual([bad, true]);
  }
});

test('the owner invites by GitHub username: each looked up first and kept by its permanent id; a name with no account, or an organization\'s, invites no one', async () => {
  const { konnect, session } = await anns();
  const l = lookup();
  const r = await konnect.inviteAccounts(session, ['@bob', 'Cy'], l);
  expect(r).toMatchObject({ team: 'anns', already_invited: [], already_members: [] });
  expect(r.invited).toMatchObject([
    { team: 'anns', account: 'bob', provider: 'github', level: 'read', invited_by: 'ann', state: 'open', settled_by: null, settled_at: null },
    { team: 'anns', account: 'Cy', provider: 'github', level: 'read', invited_by: 'ann', state: 'open' },
  ]);
  expect(r.invited[0].id).toMatch(/^ivt_[A-Za-z0-9_-]{16}$/);
  // The account's permanent id is what it keeps; the name only as typed, for display.
  expect((await konnect.db.query(`select login, provider, subject from team_invitation order by login`)).rows)
    .toStrictEqual([{ login: 'Cy', provider: 'github', subject: '33' }, { login: 'bob', provider: 'github', subject: '22' }]);

  // A name with no account refuses the whole call, by name, before anything is written; so does an organization's.
  expect(await rejection(konnect.inviteAccounts(session, ['ghost', 'dee', 'bob'], lookup()))).toMatch(/no GitHub account ghost, dee: check the spelling\. Nothing was invited/);
  expect(await rejection(konnect.inviteAccounts(session, ['acme-org'], lookup()))).toMatch(/acme-org isn't a person's account on GitHub \(an organization's or a bot's\)/);
  expect(await rejection(konnect.inviteAccounts(session, ['not a name'], l))).toMatch(/"not a name" isn't a GitHub username/);
  expect(await rejection(konnect.inviteAccounts(session, ['-bob'], l))).toMatch(/isn't a GitHub username/);
  expect(await rejection(konnect.inviteAccounts(session, [], l))).toMatch(/name at least one GitHub account/);
  expect(await rejection(konnect.inviteAccounts(session, Array.from({ length: 11 }, (_, i) => `u${i}`), l))).toMatch(/at most 10 accounts at once/);
  expect((await konnect.db.query(`select count(*)::int as n from team_invitation`)).rows[0]).toStrictEqual({ n: 2 });

  // Again: the open invitation is the same one; the owner is a member already.
  const again = await konnect.inviteAccounts(session, ['BOB', 'ann'], l);
  expect(again).toMatchObject({ invited: [], already_invited: [{ id: r.invited[0].id, account: 'bob' }], already_members: ['ann'] });

  // The owner lists those that wait, newest first, a page at a time.
  const listed = await konnect.invitationsPage(session, { limit: 1 });
  expect(listed.items).toHaveLength(1);
  const rest = await konnect.invitationsPage(session, { cursor: listed.next! });
  expect([...listed.items, ...rest.items].map((i) => i.account).sort()).toStrictEqual(['Cy', 'bob']);
  expect(rest.next).toBeNull();
});

test('only the team\'s owner, a person, invites, lists and withdraws: never a member with Admin, never an agent', async () => {
  const { konnect, ann, session } = await anns();
  const { actor: eli } = await konnect.signInWith(github('44', 'eli'));
  await konnect.grant('anns', eli, 'admin');
  const admin = await konnect.openSession(eli, { team: 'anns' });
  const l = lookup();
  expect(await rejection(konnect.inviteAccounts(admin, ['bob'], l))).toMatch(/only the owner of kolab anns invites people there/);
  expect(await rejection(konnect.invitationsPage(admin))).toMatch(/only the owner of kolab anns lists its invitations there/);
  const agent = await konnect.addOwnAgent(ann, 'cli');
  await konnect.grant('anns', agent, 'write');
  const asAgent = await konnect.openSession(agent, { team: 'anns' });
  expect(await rejection(konnect.inviteAccounts(asAgent, ['bob'], l))).toMatch(/ann-cli is an agent: only a person invites people/);
  // Nothing was looked up for anyone who may not invite.
  expect(l.asked).toStrictEqual([]);
  const { invited: [inv] } = await konnect.inviteAccounts(session, ['bob'], l);
  expect(await rejection(konnect.withdrawInvitation(admin, inv.id))).toMatch(/only the owner of kolab anns withdraws its invitations there/);
  expect(await rejection(konnect.withdrawInvitation(session, 'ivt_nope'))).toMatch(/no open invitation ivt_nope in team anns/);
  expect(await konnect.withdrawInvitation(session, inv.id)).toMatchObject({ id: inv.id, state: 'withdrawn', settled_by: 'ann' });
  expect(await rejection(konnect.withdrawInvitation(session, inv.id))).toMatch(/no open invitation/);
  expect((await konnect.invitationsPage(session)).items).toStrictEqual([]);
});

test('the invited account, and only it, accepts on its sign-in page: it joins at Read, signs in there as itself, sends and reads messages, and brings its own agent', async () => {
  const { konnect, ann, session } = await anns();
  const { invited: [inv] } = await konnect.inviteAccounts(session, ['bob'], lookup());

  // Someone else who now calls themselves bob on GitHub (another account, another id) sees nothing, and can't take it.
  const imposter = await signingIn(konnect, { subject: '777', login: 'bob' }, 'konjir choose:kolab');
  expect(await konnect.chooseOptions(imposter.person)).toStrictEqual({ invitations: [], teams: [] });
  expect(await rejection(konnect.consentPerson(imposter.binding, imposter.csrf, { accept: inv.id }))).toMatch(/that invitation isn't one waiting for you/);
  expect(await konnect.reachable(imposter.person)).toStrictEqual([]);

  // The account invited, renamed on GitHub since, still has it.
  const bob = await signingIn(konnect, { subject: '22', login: 'robert' }, 'konjir choose:kolab');
  expect(bob.person).toBe('robert');
  const offered = await konnect.chooseOptions(bob.person);
  expect(offered).toStrictEqual({ teams: [], invitations: [{ id: inv.id, team: 'anns', title: 'Ann\'s', owner: 'ann', invited_by: 'ann', invited_by_login: 'ann', level: 'read', created_at: inv.created_at }] });
  // A team it isn't a member of can't be chosen instead.
  expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { team: 'anns' }))).toMatch(/you aren't a member of a team anns/);
  const done = await konnect.consentPerson(bob.binding, bob.csrf, { accept: inv.id });
  expect(done).toMatchObject({ team: 'anns', made: false, redirectUri: CB });
  const t = await bob.exchange(done.code);
  expect(t).toMatchObject({ actor: 'robert', team: 'anns', scope: 'konjir team:anns kolab:anns' });
  expect(await konnect.access('robert', 'anns')).toStrictEqual({ level: 'read' });
  expect((await konnect.invitationsPage(session)).items).toStrictEqual([]);
  expect((await konnect.db.query(`select accepted_by from team_invitation where id = $1`, [inv.id])).rows).toStrictEqual([{ accepted_by: 'robert' }]);
  expect((await konnect.auditLog({ team: 'anns', subject: 'robert' }))[0]).toMatchObject({ action: 'grant.set', by: 'robert', detail: { level: 'read', invitation: inv.id } });

  // Read is enough to send and read messages…
  await konnect.sendMessage(t.accessToken, ann, 'hello from bob');
  expect((await konnect.readMessages(session)).messages.map((m) => m.message)).toStrictEqual(['hello from bob']);
  await konnect.sendMessage(session, 'robert', 'welcome');
  expect((await konnect.readMessages(t.accessToken)).messages.map((m) => m.message)).toStrictEqual(['welcome']);
  // …and to bring an agent of their own, which borrows their Read and sends too.
  const agentSignIn = await signingIn(konnect, { subject: '22', login: 'robert' }, 'konjir');
  const a = await konnect.consent(agentSignIn.binding, agentSignIn.csrf, { as: { kind: 'new-agent', label: 'claude' }, team: 'anns' });
  const at = await agentSignIn.exchange(a.code);
  expect(at.actor).toBe('robert-claude');
  expect(await konnect.access('robert-claude', 'anns')).toStrictEqual({ level: 'read' });
  await konnect.sendMessage(at.accessToken, ann, 'and from my agent');

  // Accepted once: it is no longer offered, and can't be accepted again.
  const later = await signingIn(konnect, { subject: '22', login: 'robert' }, 'konjir choose:kolab');
  expect(await konnect.chooseOptions(later.person)).toMatchObject({ invitations: [], teams: [{ id: 'anns', access: { level: 'read' } }] });
  expect(await rejection(konnect.consentPerson(later.binding, later.csrf, { accept: inv.id }))).toMatch(/isn't one waiting for you/);
  // Choosing a team they are a member of signs them in there.
  const again = await konnect.consentPerson(later.binding, later.csrf, { team: 'anns' });
  expect(await later.exchange(again.code)).toMatchObject({ actor: 'robert', team: 'anns' });
});

test('accepting never lowers a grant; a declined or withdrawn invitation, or one whose team is archived, can\'t be accepted', async () => {
  const { konnect, session } = await anns();
  const { actor: cy } = await konnect.signInWith(github('33', 'cy'));
  const { invited: [forCy] } = await konnect.inviteAccounts(session, ['cy'], lookup());
  await konnect.grant('anns', cy, 'write');
  const cyIn = await signingIn(konnect, { subject: '33', login: 'cy' }, 'konjir choose:kolab');
  await konnect.consentPerson(cyIn.binding, cyIn.csrf, { accept: forCy.id });
  expect(await konnect.access(cy, 'anns')).toStrictEqual({ level: 'write' });

  const { invited: [forBob] } = await konnect.inviteAccounts(session, ['bob'], lookup());
  const bob = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir choose:kolab');
  // Declining is the person's own, of an invitation waiting for them alone.
  expect(await rejection(konnect.declineInvitation('cy', forBob.id))).toMatch(/isn't one waiting for you/);
  expect(await konnect.declineInvitation(bob.person, forBob.id)).toStrictEqual({ team: 'anns' });
  expect(await rejection(konnect.declineInvitation(bob.person, forBob.id))).toMatch(/isn't one waiting for you/);
  expect(await konnect.chooseOptions(bob.person)).toStrictEqual({ invitations: [], teams: [] });
  expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { accept: forBob.id }))).toMatch(/isn't one waiting for you/);
  expect((await konnect.db.query(`select declined_by from team_invitation where id = $1`, [forBob.id])).rows).toStrictEqual([{ declined_by: 'bob' }]);

  // A new one, a month later, withdrawn before it is accepted.
  await konnect.db.query(`update team_invitation set declined_at = now() - interval '31 days' where id = $1`, [forBob.id]);
  const { invited: [second] } = await konnect.inviteAccounts(session, ['bob'], lookup());
  expect(second.id).not.toBe(forBob.id);
  expect((await konnect.chooseOptions(bob.person)).invitations.map((i) => i.id)).toStrictEqual([second.id]);
  await konnect.withdrawInvitation(session, second.id);
  expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { accept: second.id }))).toMatch(/isn't one waiting for you/);

  // An archived team's invitations wait for no one.
  const { invited: [third] } = await konnect.inviteAccounts(session, ['bob'], lookup());
  await konnect.archive({ team: 'anns' });
  expect((await konnect.chooseOptions(bob.person)).invitations).toStrictEqual([]);
  expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { accept: third.id }))).toMatch(/isn't one waiting for you/);
  expect(await konnect.reachable(bob.person)).toStrictEqual([]);
});

test('the owner removes a member, and a member leaves: their grant goes, their agents\' with it, and every session of theirs there ends', async () => {
  const { konnect, ann, session } = await anns();
  const { actor: bob } = await konnect.signInWith(github('22', 'bob'));
  const { actor: cy } = await konnect.signInWith(github('33', 'cy'));
  for (const p of [bob, cy]) await konnect.grant('anns', p, 'read');
  const bobAgent = await konnect.addOwnAgent(bob, 'claude');
  const cyAgent = await konnect.addOwnAgent(cy, 'claude');
  await konnect.grant('anns', bobAgent, 'read');
  await konnect.grant('anns', cyAgent, 'read');
  const bobSession = await konnect.openSession(bob, { team: 'anns' });
  const bobAgentSession = await konnect.openSession(bobAgent, { team: 'anns' });
  const cySession = await konnect.openSession(cy, { team: 'anns' });
  const cyAgentSession = await konnect.openSession(cyAgent, { team: 'anns' });

  // Only the owner removes, never themselves, never an agent, never someone who isn't a member.
  expect(await rejection(konnect.removeTeamMember(bobSession, cy))).toMatch(/only the owner of kolab anns removes members there/);
  expect(await rejection(konnect.removeTeamMember(bobAgentSession, cy))).toMatch(/bob-claude is an agent: only a person removes members/);
  expect(await rejection(konnect.removeTeamMember(session, ann))).toMatch(/you own kolab anns, so you stay its member/);
  expect(await rejection(konnect.removeTeamMember(session, bobAgent))).toMatch(/bob-claude is an agent: remove its owner/);
  expect(await rejection(konnect.removeTeamMember(session, 'nobody'))).toMatch(/nobody isn't a member of team anns by a grant of their own, so nothing was removed/);

  const removed = await konnect.removeTeamMember(session, bob);
  expect(removed).toStrictEqual({ team: 'anns', removed: 'bob', agents: ['bob-claude'], ended: 2 });
  expect(await konnect.access(bob, 'anns')).toMatchObject({ level: null });
  expect(await konnect.access(bobAgent, 'anns')).toMatchObject({ level: null });
  expect(await konnect.sessionOpen(bobSession)).toBe(false);
  expect(await konnect.sessionOpen(bobAgentSession)).toBe(false);
  // The grants themselves are gone, the agent's too, so a later invitation brings back only what it gives.
  expect((await konnect.db.query(`select coalesce(user_id, agent_id) as who from team_grant where team_id = 'anns' order by 1`)).rows).toStrictEqual([{ who: 'cy' }, { who: 'cy-claude' }]);
  expect((await konnect.auditLog({ team: 'anns' })).filter((e) => e.action === 'grant.removed').map((e) => [e.subject, e.by])).toStrictEqual(expect.arrayContaining([['bob', 'ann'], ['bob-claude', 'ann']]));

  // A member leaves; an agent can't, and the owner can't.
  expect(await rejection(konnect.leaveTeam(cyAgentSession))).toMatch(/cy-claude is an agent: a person leaves a team/);
  expect(await rejection(konnect.leaveTeam(session))).toMatch(/you own kolab anns, so you can't leave it/);
  expect(await konnect.leaveTeam(cySession)).toStrictEqual({ left: 'anns', agents: ['cy-claude'], ended: 2 });
  expect(await konnect.sessionOpen(cySession)).toBe(false);
  expect(await konnect.sessionOpen(cyAgentSession)).toBe(false);
  expect(await konnect.access(cy, 'anns')).toMatchObject({ level: null });
  expect((await konnect.db.query(`select count(*)::int as n from team_grant where team_id = 'anns'`)).rows[0]).toStrictEqual({ n: 0 });
  // Ann is still there, alone.
  expect((await konnect.membersPage(session)).items.map((m) => m.actor)).toStrictEqual(['ann']);
});

test('team:<name>: a free name is made, private and the person\'s, with no agent; theirs already, it signs them in; anyone else\'s, it is refused with a free name, and never joined', async () => {
  const { konnect, session: ann } = await anns();
  // Free: made on Allow, and the sign-in works there, as the person.
  const bob = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:acme');
  expect(await konnect.teamPlan(bob.person, 'acme')).toStrictEqual({ team: 'acme', kind: 'make' });
  expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { team: 'other', shown: 'make' }))).toMatch(/this sign-in is for team acme only/);
  expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { team: 'acme' }))).toMatch(/this sign-in is for team acme only/);
  expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { team: 'acme', shown: 'member' }))).toMatch(/team acme changed since this page was shown/);
  expect(await konnect.teamRow('acme')).toBeUndefined();
  const made = await konnect.consentPerson(bob.binding, bob.csrf, { team: 'acme', shown: 'make' });
  expect(made).toMatchObject({ team: 'acme', made: true });
  expect(await bob.exchange(made.code)).toMatchObject({ actor: 'bob', team: 'acme' });
  expect(await konnect.teamRow('acme')).toMatchObject({ owner: 'bob', visibility: 'private', title: 'acme' });
  expect(await konnect.listActors({ owner: 'bob' })).toStrictEqual([]);

  // Theirs already: signed in, nothing made.
  const back = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:acme');
  expect(await konnect.teamPlan(back.person, 'acme')).toMatchObject({ kind: 'member', title: 'acme', access: { level: 'admin' } });
  const switched = await konnect.consentPerson(back.binding, back.csrf, { team: 'acme', shown: 'member' });
  expect(switched).toMatchObject({ team: 'acme', made: false });

  // Ann's: refused, with a free name, and an invitation waiting is pointed to; nothing joined.
  await konnect.inviteAccounts(ann, ['bob'], lookup());
  await konnect.makeOwnTeam('ann', 'anns-bob', 'taken');
  const theirs = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:anns');
  const plan = await konnect.teamPlan(theirs.person, 'anns');
  expect(plan).toMatchObject({ team: 'anns', kind: 'refused', suggest: 'anns-2' });
  expect(plan.kind === 'refused' && plan.refused).toBe('the team name anns is taken, by a team you aren\'t a member of: names are unique across Konjir, and this sign-in never joins anyone else\'s team. An invitation to anns waits for you: sign in without naming a team to accept it. The name anns-2 is free.');
  for (const shown of ['make', 'member']) expect(await rejection(konnect.consentPerson(theirs.binding, theirs.csrf, { team: 'anns', shown }))).toMatch(/the team name anns is taken/);
  expect(await konnect.access('bob', 'anns')).toMatchObject({ level: null });
  // Reserved, or past the person's limits, as makeOwnTeam refuses.
  expect(await konnect.teamPlan('bob', 'konjir-x')).toMatchObject({ kind: 'refused', refused: expect.stringMatching(/reserved for Konjir's own teams/) });
  // A name of one of konnect's addresses, as a team's address there would be another screen's.
  expect(await konnect.teamPlan('bob', 'about')).toMatchObject({ kind: 'refused', refused: 'the team name about is reserved: konnect has an address of that name: choose another' });
  expect(await rejection(konnect.makeOwnTeam('bob', 'oauth', 'x'))).toBe('TenancyError: the team name oauth is reserved: konnect has an address of that name; choose another');
  // A public team read only because it is public is no membership.
  await konnect.db.query(`update team set visibility = 'public' where id = 'anns-bob'`);
  expect(await konnect.teamPlan('bob', 'anns-bob')).toMatchObject({ kind: 'refused' });
  const choosing = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir choose:kolab');
  expect((await konnect.chooseOptions(choosing.person)).teams.map((k) => k.id)).toStrictEqual(['acme']);
  expect(await rejection(konnect.consentPerson(choosing.binding, choosing.csrf, { team: 'anns-bob' }))).toMatch(/you aren't a member of a team anns-bob/);
});

test('a person\'s own sign-in that leaves the team to the page is only for an app on their own computer, only ever the person, and allowed only on its own page', async () => {
  const konnect = await openKonnect();
  // A hosted app: refused, nothing made.
  const hosted = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:acme', ['https://app.example/cb']);
  expect(await rejection(konnect.consentPerson(hosted.binding, hosted.csrf, { team: 'acme', shown: 'make' }))).toMatch(/only for an app on your own computer/);
  expect(await konnect.teamRow('acme')).toBeUndefined();
  // The ordinary consent refuses it, whatever it is asked: no agent, no other team.
  const local = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:acme');
  expect(await rejection(konnect.consent(local.binding, local.csrf, { as: { kind: 'new-agent', label: 'x' }, team: { name: 'acme', title: 'acme' } })))
    .toMatch(/this sign-in is allowed on its own page only/);
  expect(await konnect.teamRow('acme')).toBeUndefined();
  expect(await konnect.listActors({ owner: 'bob' })).toStrictEqual([]);
  // A scope that names it badly, or isn't one, is refused here too.
  const bad = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir choose:kolab agent:bob-x');
  expect(await rejection(konnect.consentPerson(bad.binding, bad.csrf, { team: 'acme', shown: 'make' }))).toMatch(/can't be allowed: it mixes/);
  const plain = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir');
  expect(await rejection(konnect.consentPerson(plain.binding, plain.csrf, { team: 'acme', shown: 'make' }))).toMatch(/doesn't leave its team to the page/);
  // Refused, the sign-in is released, and still works once corrected.
  const ok = await konnect.consentPerson(local.binding, local.csrf, { team: 'acme', shown: 'make' });
  expect(ok.team).toBe('acme');
  // Used once.
  expect(await rejection(konnect.consentPerson(local.binding, local.csrf, { team: 'acme', shown: 'member' }))).toMatch(/expired or was already used/);
});

test('konnect\'s own app, every redirect URI on its schemes, signs the person in as konnect\'s CLI does; a client mixing its scheme with any other redirect is refused, nothing made', async () => {
  const konnect = await openKonnect();
  const native = ['https://www.konjir.com/konnect/app/oauth', 'com.konjir.konnect.dev:/oauth', 'com.konjir.konnect.preview:/oauth'];
  for (const mixed of [['https://www.konjir.com/konnect/app/oauth', 'https://app.example/cb'], ['https://www.konjir.com/konnect/app/oauth', CB]]) {
    const m = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:acme', mixed);
    expect([mixed, await rejection(konnect.consentPerson(m.binding, m.csrf, { team: 'acme', shown: 'make' }))])
      .toStrictEqual([mixed, 'AccessError: a sign-in that leaves its team to the page is only for an app on your own computer or phone, and this one receives its answer elsewhere']);
  }
  expect(await konnect.teamRow('acme')).toBeUndefined();
  const app = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:acme', native);
  const r = await konnect.consentPerson(app.binding, app.csrf, { team: 'acme', shown: 'make' });
  expect([r.team, r.made, r.redirectUri]).toStrictEqual(['acme', true, 'https://www.konjir.com/konnect/app/oauth']);
  const t = await app.exchange(r.code);
  expect([t.actor, t.team, t.scope]).toStrictEqual([app.person, 'acme', 'konjir team:acme kolab:acme']);
  // The code is good once: used again, it is refused, and the grant it issued is revoked.
  expect(await konnect.sessionOpen(t.accessToken)).toBe(true);
  expect(await rejection(app.exchange(r.code))).toMatch(/unknown, expired, already used/);
  expect(await konnect.sessionOpen(t.accessToken)).toBe(false);
  // choose:kolab too, from the dev build's scheme alone.
  const dev = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir choose:kolab', ['com.konjir.konnect.dev:/oauth']);
  expect((await konnect.consentPerson(dev.binding, dev.csrf, { team: 'acme' })).team).toBe('acme');
});

test('an invitation whose maker no longer owns the team, or is archived, waits for no one: it isn\'t listed or counted, and a new owner\'s invitation of the same account replaces it', async () => {
  const konnect = await openKonnect();
  const { actor: amy } = await konnect.signInWith(github('11', 'amy'));
  const { actor: ben } = await konnect.signInWith(github('12', 'ben'));
  await konnect.addOrganization('acme');
  await konnect.addMember('acme', amy, 'owner', { by: 'admin' });
  await konnect.addMember('acme', ben, 'owner', { by: 'admin' });
  await konnect.createTeam('acme-app', { owner: 'acme' });
  const amyIn = await konnect.openSession(amy, { team: 'acme-app' });
  const benIn = await konnect.openSession(ben, { team: 'acme-app' });
  const { invited: [old] } = await konnect.inviteAccounts(amyIn, ['bob'], lookup());
  const bob = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir choose:kolab');
  expect((await konnect.chooseOptions(bob.person)).invitations.map((i) => [i.id, i.invited_by_login])).toStrictEqual([[old.id, 'amy']]);

  // Amy is an owner no more: her invitation waits for no one, and the owners' list doesn't show it.
  await konnect.addMember('acme', amy, 'member', { by: 'admin' });
  expect((await konnect.chooseOptions(bob.person)).invitations).toStrictEqual([]);
  expect((await konnect.invitationsPage(benIn)).items).toStrictEqual([]);
  // Ben invites the same account: the dead one is withdrawn, by him, and a fresh one made.
  const fresh = await konnect.inviteAccounts(benIn, ['bob'], lookup());
  expect(fresh).toMatchObject({ already_invited: [], invited: [{ invited_by: 'ben', state: 'open' }] });
  expect((await konnect.db.query(`select withdrawn_by from team_invitation where id = $1`, [old.id])).rows).toStrictEqual([{ withdrawn_by: 'ben' }]);
  expect((await konnect.invitationsPage(benIn)).items.map((i) => i.id)).toStrictEqual([fresh.invited[0].id]);
  expect((await konnect.chooseOptions(bob.person)).invitations.map((i) => i.invited_by)).toStrictEqual(['ben']);

  // An archived maker's invitations are no good either, as an invite whose maker lost Admin isn't.
  await konnect.archive({ actor: ben });
  expect((await konnect.chooseOptions(bob.person)).invitations).toStrictEqual([]);
  expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { accept: fresh.invited[0].id }))).toMatch(/isn't one waiting for you/);
});

test('a declined invitation sticks: the team can\'t ask that account again for 30 days, and says so', async () => {
  const { konnect, session } = await anns();
  const { invited: [inv] } = await konnect.inviteAccounts(session, ['bob'], lookup());
  const bob = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir choose:kolab');
  await konnect.declineInvitation(bob.person, inv.id);
  expect(await konnect.inviteAccounts(session, ['bob', 'cy'], lookup())).toMatchObject({ declined_recently: ['bob'], invited: [{ account: 'cy' }], already_invited: [] });
  expect((await konnect.chooseOptions(bob.person)).invitations).toStrictEqual([]);
  // After 30 days it may.
  await konnect.db.query(`update team_invitation set declined_at = now() - interval '31 days' where id = $1`, [inv.id]);
  expect(await konnect.inviteAccounts(session, ['bob'], lookup())).toMatchObject({ declined_recently: [], invited: [{ account: 'bob' }] });
});

test('removed from a public team, or leaving it, a member\'s sessions there end too, though anyone may read it', async () => {
  const { konnect, session } = await anns();
  await konnect.db.query(`update team set visibility = 'public' where id = 'anns'`);
  const { actor: bob } = await konnect.signInWith(github('22', 'bob'));
  const { actor: cy } = await konnect.signInWith(github('33', 'cy'));
  for (const p of [bob, cy]) await konnect.grant('anns', p, 'write');
  const bobIn = await konnect.openSession(bob, { team: 'anns' });
  const cyIn = await konnect.openSession(cy, { team: 'anns' });
  expect(await konnect.removeTeamMember(session, bob)).toMatchObject({ removed: 'bob', ended: 1 });
  expect(await konnect.sessionOpen(bobIn)).toBe(false);
  expect(await konnect.leaveTeam(cyIn)).toMatchObject({ left: 'anns', ended: 1 });
  expect(await konnect.sessionOpen(cyIn)).toBe(false);
  // A public team is still readable by them, as by anyone.
  expect(await konnect.access(bob, 'anns')).toStrictEqual({ level: 'read' });
});

test('a member removed, or one who left, no longer reads or posts in the team\'s channels, even where a public team lets them read its nodes; what they wrote stays', async () => {
  const { konnect, session } = await anns();
  await konnect.db.query(`update team set visibility = 'public' where id = 'anns'`);
  const { actor: bob } = await konnect.signInWith(github('22', 'bob'));
  const { actor: cy } = await konnect.signInWith(github('33', 'cy'));
  for (const p of [bob, cy]) await konnect.grant('anns', p, 'read');
  const bobIn = await konnect.openSession(bob, { team: 'anns' });
  const cyIn = await konnect.openSession(cy, { team: 'anns' });
  await konnect.sendChannelMessage(bobIn, 'general', 'hello from bob');
  await konnect.readChannel(cyIn, 'general');
  await konnect.removeTeamMember(session, bob);
  await konnect.leaveTeam(cyIn);
  // Signed in again, as anyone may read a public team: no channel, to read or to post.
  for (const who of [bob, cy]) {
    const again = await konnect.openSession(who, { team: 'anns' });
    expect(await rejection(konnect.readChannel(again, 'general'))).toMatch(/AccessError/);
    expect(await rejection(konnect.sendChannelMessage(again, 'general', 'still here?'))).toMatch(/AccessError/);
    expect(await rejection(konnect.channelsPage(again))).toMatch(/AccessError/);
    await konnect.endSession(again);
  }
  // What bob wrote stays, for the members.
  expect((await konnect.readChannel(session, 'general')).messages.map((m) => m.message)).toContain('hello from bob');
});

test('a team sign-in\'s intent: intent:join or intent:create beside team:<name> only, once', () => {
  expect(personScope('konjir team:acme intent:join')).toStrictEqual({ team: 'acme', intent: 'join' });
  expect(personScope('konjir intent:create team:acme')).toStrictEqual({ team: 'acme', intent: 'create' });
  expect(personScope('konjir team:acme')).toStrictEqual({ team: 'acme' });
  for (const bad of ['konjir team:acme intent:', 'konjir team:acme intent:admin', 'konjir team:acme intent:join intent:create', 'konjir choose:kolab intent:join', 'konjir team:acme intent:Join']) {
    expect([bad, 'error' in (personScope(bad) ?? {})]).toStrictEqual([bad, true]);
  }
  // An intent alone is no person's sign-in.
  expect(personScope('konjir intent:join')).toBeUndefined();
});

test('intent:join never makes a team: a free name is refused as no such team; a member signs in; anyone else\'s is refused with no free name to make', async () => {
  const { konnect, session: ann } = await anns();
  const bob = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:acme intent:join');
  const free = await konnect.teamPlan(bob.person, 'acme', 'join');
  expect(free).toStrictEqual({ team: 'acme', kind: 'refused', refused: expect.stringMatching(/^no team named acme exists, so there is nothing to join and nothing was made/), refusedForApp: expect.any(String) });
  expect(free.kind === 'refused' && free.refused).not.toMatch(/free|create|make it/i);
  for (const shown of ['make', 'member']) expect(await rejection(konnect.consentPerson(bob.binding, bob.csrf, { team: 'acme', shown }))).toMatch(/no team named acme exists/);
  expect(await konnect.teamRow('acme')).toBeUndefined();

  // Someone else's, with an invitation waiting: pointed to it, and no free name offered.
  await konnect.inviteAccounts(ann, ['bob'], lookup());
  const theirs = await konnect.teamPlan(bob.person, 'anns', 'join');
  expect(theirs).toMatchObject({ kind: 'refused', refused: expect.stringMatching(/you aren't a member of team anns, so this sign-in can't join it.*An invitation to anns waits for you/) });
  expect(theirs).not.toHaveProperty('suggest');
  expect(await konnect.access('bob', 'anns')).toMatchObject({ level: null });

  // A member: signed in, as without an intent.
  await konnect.makeOwnTeam('bob', 'bobs', 'Bob\'s');
  const mine = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:bobs intent:join');
  expect(await konnect.teamPlan(mine.person, 'bobs', 'join')).toMatchObject({ kind: 'member', title: 'Bob\'s' });
  expect(await konnect.consentPerson(mine.binding, mine.csrf, { team: 'bobs', shown: 'member' })).toMatchObject({ team: 'bobs', made: false });
});

test('intent:create only makes a team: a taken name is refused with a free one, even the person\'s own; a free one is made', async () => {
  const { konnect } = await anns();
  await konnect.signInWith(github('22', 'bob'));
  await konnect.makeOwnTeam('bob', 'bobs', 'Bob\'s');
  // Their own: refused, with a free name, and nothing joined or made.
  const own = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:bobs intent:create');
  const plan = await konnect.teamPlan(own.person, 'bobs', 'create');
  expect(plan).toMatchObject({ kind: 'refused', suggest: 'bobs-bob' });
  expect(plan.kind === 'refused' && plan.refused).toBe('the team name bobs is taken, by a team you are a member of: join it instead of creating it. This sign-in only creates a new team, and names are unique across Konjir. The name bobs-bob is free.');
  for (const shown of ['make', 'member']) expect(await rejection(konnect.consentPerson(own.binding, own.csrf, { team: 'bobs', shown }))).toMatch(/the team name bobs is taken/);
  // Someone else's: refused alike, with a free name.
  expect(await konnect.teamPlan('bob', 'anns', 'create')).toMatchObject({ kind: 'refused', suggest: 'anns-bob', refused: expect.stringMatching(/^the team name anns is taken\. This sign-in only creates/) });
  // Free: made.
  const fresh = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir team:acme intent:create');
  expect(await konnect.teamPlan(fresh.person, 'acme', 'create')).toStrictEqual({ team: 'acme', kind: 'make' });
  expect(await konnect.consentPerson(fresh.binding, fresh.csrf, { team: 'acme', shown: 'make' })).toMatchObject({ team: 'acme', made: true });
  expect(await konnect.teamRow('acme')).toMatchObject({ owner: 'bob', visibility: 'private' });
});

test('a person removes their own agent from the team: its grant goes, its sign-ins there are revoked and its sessions end; never someone else\'s, never by an agent', async () => {
  const { konnect, session } = await anns();
  const { actor: bob } = await konnect.signInWith(github('22', 'bob'));
  await konnect.grant('anns', bob, 'read');
  const bobIn = await konnect.openSession(bob, { team: 'anns' });
  const annAgent = await konnect.addOwnAgent('ann', 'claude');
  const annOther = await konnect.addOwnAgent('ann', 'helper');
  const bobAgent = await konnect.addOwnAgent(bob, 'claude');
  for (const a of [annAgent, annOther, bobAgent]) await konnect.grant('anns', a, 'read');
  await konnect.makeOwnTeam('ann', 'elsewhere', 'Elsewhere');
  await konnect.grant('elsewhere', annAgent, 'read');
  const agentIn = await konnect.openSession(annAgent, { team: 'anns' });
  const bobAgentIn = await konnect.openSession(bobAgent, { team: 'anns' });
  // Two sign-ins of the agent's: one to this team, one to another.
  await konnect.db.query(`insert into oauth_grant(id, client_id, actor_id, person_id, scope, expires_at) values
    ($2, 'c', $1, 'ann', 'konjir kolab:anns role:product', now() + interval '1 day'),
    ($3, 'c', $1, 'ann', 'konjir kolab:elsewhere role:product', now() + interval '1 day')`, [annAgent, 'g'.repeat(22), 'h'.repeat(22)]);

  // Never someone else's (refused as no agent of theirs), never by an agent, never a name that is none.
  expect(await rejection(konnect.removeOwnAgent(session, 'bob-claude'))).toMatch(/AccessError: you have no agent bob-claude/);
  expect(await rejection(konnect.removeOwnAgent(session, 'bob/claude'))).toMatch(/AccessError: you have no agent bob\/claude/);
  expect(await rejection(konnect.removeOwnAgent(bobIn, 'ann-claude'))).toMatch(/AccessError: you have no agent ann-claude/);
  expect(await rejection(konnect.removeOwnAgent(agentIn, 'claude'))).toMatch(/AccessError: ann-claude is an agent: only a person removes their agents/);
  expect(await rejection(konnect.removeOwnAgent(session, 'nobody'))).toMatch(/AccessError: you have no agent nobody/);
  expect(await konnect.access(bobAgent, 'anns')).toMatchObject({ level: 'read' });

  // By its label: its grant here goes, its sign-in here is revoked, and its session here ends.
  expect(await konnect.removeOwnAgent(session, 'claude')).toStrictEqual({ team: 'anns', removed: 'ann-claude', label: 'claude', revoked: 1, ended: 1 });
  expect(await konnect.access(annAgent, 'anns')).toMatchObject({ level: null });
  expect(await konnect.sessionOpen(agentIn)).toBe(false);
  expect((await konnect.db.query(`select id, revoked_at is not null as revoked, revoked_by from oauth_grant order by id`)).rows)
    .toStrictEqual([{ id: 'g'.repeat(22), revoked: true, revoked_by: 'ann' }, { id: 'h'.repeat(22), revoked: false, revoked_by: null }]);
  // Elsewhere it keeps what it had; the person, the other agents, and Bob's agent are untouched.
  expect(await konnect.access(annAgent, 'elsewhere')).toMatchObject({ level: 'read' });
  await konnect.endSession(await konnect.openSession(annAgent, { team: 'elsewhere' }));
  expect(await konnect.sessionOpen(session)).toBe(true);
  expect(await konnect.sessionOpen(bobAgentIn)).toBe(true);
  expect(await konnect.access(annOther, 'anns')).toMatchObject({ level: 'read' });
  expect((await konnect.auditLog({ team: 'anns' })).filter((e) => e.action === 'grant.removed').map((e) => [e.subject, e.by])).toStrictEqual([['ann-claude', 'ann']]);
  // Removed already: nothing to remove.
  expect(await rejection(konnect.removeOwnAgent(session, 'claude'))).toMatch(/TenancyError: ann-claude holds no grant in team anns, so nothing was removed/);
  // By its whole name, or <owner>/<label>; and it can be given access here again.
  expect(await konnect.removeOwnAgent(session, 'ann/helper')).toMatchObject({ removed: 'ann-helper', label: 'helper', revoked: 0, ended: 0 });
  await konnect.grant('anns', annAgent, 'read');
  expect(await konnect.access(annAgent, 'anns')).toMatchObject({ level: 'read' });
  expect(await konnect.removeOwnAgent(session, 'ann-claude')).toMatchObject({ removed: 'ann-claude', ended: 0 });
});

test('a person who joins by accepting an invitation starts unread at their joining', async () => {
  const { konnect, session } = await anns();
  await konnect.sendChannelMessage(session, 'general', 'before anyone');
  const { invited: [inv] } = await konnect.inviteAccounts(session, ['bob'], lookup());
  const bob = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir choose:kolab');
  await konnect.consentPerson(bob.binding, bob.csrf, { accept: inv.id });
  const bobIn = await konnect.openSession('bob', { team: 'anns' });
  expect(await konnect.unreadChannels(bobIn)).toStrictEqual([]);
  expect((await konnect.channelMessagesPage(bobIn, 'general')).items.map((m) => m.message)).toStrictEqual(['before anyone']);
  const now = await konnect.sendChannelMessage(session, 'general', 'after both');
  for (const s of [bobIn]) expect((await konnect.unreadChannels(s)).map((c) => c.items.map((m) => m.id))).toStrictEqual([[now.id]]);
});

test('konnect\'s web sign-in (selfOnly) accepts an invitation as the person, joining and issuing the code together; any other consent can\'t, and the invitation still waits', async () => {
  const { konnect, session } = await anns();
  const { invited: [inv] } = await konnect.inviteAccounts(session, ['bob'], lookup());
  // An app's sign-in, as an agent or as the person, accepts nothing, and joins nothing.
  const app = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir');
  for (const as of [{ kind: 'self' } as const, { kind: 'new-agent', label: 'claude' } as const]) {
    expect(await rejection(konnect.consent(app.binding, app.csrf, { as, team: { accept: inv.id } }))).toMatch(/an invitation is accepted by the person it names, on konnect's own sign-in/);
  }
  expect(await konnect.access('bob', 'anns')).toStrictEqual({ level: null });
  expect((await konnect.invitationsFor('bob')).map((i) => i.id)).toStrictEqual([inv.id]);
  // The web's: joined at Read, and the code's session in the team joined.
  const web = await signingIn(konnect, { subject: '22', login: 'bob' }, 'konjir');
  const done = await konnect.consent(web.binding, web.csrf, { as: { kind: 'self' }, team: { accept: inv.id } }, { selfOnly: true });
  expect(done.team).toBe('anns');
  expect(await web.exchange(done.code)).toMatchObject({ actor: 'bob', team: 'anns' });
  expect(await konnect.access('bob', 'anns')).toStrictEqual({ level: 'read' });
  expect(await konnect.invitationsFor('bob')).toStrictEqual([]);
});
