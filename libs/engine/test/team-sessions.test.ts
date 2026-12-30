// One web sign-in across a person's teams (migration 0068; Lee, 2026-12-12): a person's web
// session (konnect's own client, konjir-web, the cookie konnect in a browser shares with konnect's
// pages) works in another team of theirs through a team session konnect makes from it
// (teamSession): its own session there, its access checked as any session's is, its token derived
// from the web session's, renewed in place as that rotates, and ended with it. A team the person
// isn't a member of is refused, and so is any other kind of session.
import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@jest/globals';
import { ADMIN_DOER } from '@konjir/types';
import { AccessError, Konnect, teamToken } from '../src/index.js';
import { openKonnect, rejection, webSignIn as signIn } from '../src/testing.js';

const by = { by: ADMIN_DOER };

/** Ann owns hub and is in ops (Ed's); lab is Cy's, which she isn't in. */
async function world() {
  const konnect = await openKonnect();
  for (const p of ['ann', 'cy', 'ed']) await konnect.signInWith({ provider: 'stub', subject: `s-${p}`, login: p });
  await konnect.makeOwnTeam('ann', 'hub', 'Hub');
  await konnect.makeOwnTeam('ed', 'ops', 'Ops');
  await konnect.makeOwnTeam('cy', 'lab', 'Lab');
  await konnect.grant('ops', 'ann', 'write', by);
  return konnect;
}

/** Ann's sign-in to konnect's web pages, in hub, as its callback leaves one: a grant of konjir-web, on a browser's machine. */
const webSignIn = (konnect: Konnect, person = 'ann', k = 'hub') => signIn(konnect, person, k);

/** Ann's sign-in from another client on her own machine (a loopback redirect, as konnect's CLI's is), in hub: its access token. */
async function cliSignIn(konnect: Konnect, person = 'ann', k = 'hub') {
  const redirectUri = 'http://127.0.0.1:9/cb';
  const client = (await konnect.registerClient({ name: 'konnect', redirectUris: [redirectUri] })).id;
  const verifier = randomBytes(32).toString('base64url');
  const { binding, state } = await konnect.beginAuthorization({ provider: 'github', clientId: client, redirectUri, codeChallenge: createHash('sha256').update(verifier).digest('base64url'), scope: 'konjir choose:kolab' });
  const { csrf } = await konnect.identifyAuthorization(binding, state, person);
  const { code } = await konnect.consentPerson(binding, csrf, { team: k });
  return (await konnect.exchangeCode({ code, clientId: client, redirectUri, codeVerifier: verifier })).accessToken;
}

const row = async (konnect: Konnect, id: string) => (await konnect.db.query<{ team_id: string; team_of: string | null; ended_at: Date | null; grant_id: string; machine_key: string }>(
  `select team_id, team_of, ended_at, grant_id, machine_key from session where id = $1`, [id])).rows[0];

test('a web session works in each of the person\'s teams: its own token in its own, and a team session in another, made once and reused', async () => {
  const konnect = await world();
  const web = await webSignIn(konnect);
  expect(await konnect.teamSession(web.access, 'hub')).toBe(web.access);
  const ops = await konnect.teamSession(web.access, 'ops');
  const info = await konnect.sessionInfo(ops);
  expect(ops).toBe(teamToken(web.access, 'ops', info.session));
  expect(ops).toMatch(/^kjs_[A-Za-z0-9_-]{32}$/);
  expect([info.actor, info.team]).toStrictEqual(['ann', 'ops']);
  // Its own session, on the web session's grant and machine, part of it.
  const team = (await row(konnect, info.session))!;
  const own = (await row(konnect, web.session))!;
  expect([team.team_of, team.grant_id, team.machine_key, team.ended_at]).toStrictEqual([web.session, own.grant_id, own.machine_key, null]);
  // Asked again: the same, and no other session made.
  expect(await konnect.teamSession(web.access, 'ops')).toBe(ops);
  expect((await konnect.db.query(`select count(*)::int as n from session where team_of = $1`, [web.session])).rows[0]).toStrictEqual({ n: 1 });
  // It works there as any session does: Ann reads ops's channels with it.
  expect((await konnect.channelsPage(ops, {})).items.map((c) => c.channel)).toContain('general');
  // The person's own list of sessions shows the web session alone.
  expect((await konnect.listOwnSessions(web.access)).sessions.map((s) => s.session)).toStrictEqual([web.session]);
});

test('a team the person isn\'t a member of is refused, the same whether it exists or not, and the web session stays as it was', async () => {
  const konnect = await world();
  const web = await webSignIn(konnect);
  for (const k of ['lab', 'nope', 'Not A Name']) {
    const e = await konnect.teamSession(web.access, k).catch((x: unknown) => x);
    expect([k, e instanceof AccessError, (e as Error).message]).toStrictEqual([k, true, `you aren't a member of a team ${k}`]);
  }
  expect((await konnect.db.query(`select count(*)::int as n from session where team_of is not null`)).rows[0]).toStrictEqual({ n: 0 });
  expect(await konnect.sessionOpen(web.access)).toBe(true);
});

test('only a person\'s live web session makes team sessions: an agent\'s, a hand-issued one, another app\'s sign-in and a team session itself are refused', async () => {
  const konnect = await world();
  const agent = await konnect.addOwnAgent('ann', 'claude');
  await konnect.grant('hub', agent, 'write', by);
  const agentToken = await konnect.openSession(agent, { team: 'hub', ...by });
  expect(await rejection(konnect.teamSession(agentToken, 'ops'))).toMatch(/is an agent/);
  const handIssued = await konnect.openSession('ann', { team: 'hub', ...by });
  expect(await rejection(konnect.teamSession(handIssued, 'ops'))).toMatch(/for a person's sign-in to konnect in a browser/);
  const cli = await cliSignIn(konnect);
  expect(await rejection(konnect.teamSession(cli, 'ops'))).toMatch(/for a person's sign-in to konnect in a browser/);
  const web = await webSignIn(konnect);
  const ops = await konnect.teamSession(web.access, 'ops');
  expect(await rejection(konnect.teamSession(ops, 'hub'))).toMatch(/for a person's sign-in to konnect in a browser/);
  expect(await rejection(konnect.teamSession('kjs_nonsense', 'ops'))).toMatch(/no open session/);
});

test('a refresh renews the web session alone; the team session is renewed in place by the next request, its old token dead, its id kept', async () => {
  const konnect = await world();
  const web = await webSignIn(konnect);
  const ops = await konnect.teamSession(web.access, 'ops');
  const id = (await konnect.sessionInfo(ops)).session;
  const t = await konnect.refreshGrant({ refreshToken: web.refresh, clientId: 'konjir-web' });
  expect([t.session, t.team]).toStrictEqual([web.session, 'hub']);
  const ops2 = await konnect.teamSession(t.accessToken, 'ops');
  expect(ops2).not.toBe(ops);
  expect(await konnect.sessionOpen(ops)).toBe(false);
  expect((await konnect.sessionInfo(ops2)).session).toBe(id);
  // The old web token no longer makes one.
  expect(await rejection(konnect.teamSession(web.access, 'ops'))).toMatch(/no open session/);
});

test('signing out ends the web session and its team sessions; so does any end of the web session; ending a team session alone leaves the web session', async () => {
  const konnect = await world();
  const ended: string[] = [];
  konnect.onEvent((e) => { if ('session' in e && e.session === 'ended') ended.push(e.id); });
  // Signing out (the refresh token revoked, as DELETE /api/session does): every session of the grant.
  const a = await webSignIn(konnect);
  const aOps = (await konnect.sessionInfo(await konnect.teamSession(a.access, 'ops'))).session;
  expect(await konnect.revokeToken(a.refresh, { clientId: 'konjir-web' })).toBe(true);
  expect([(await row(konnect, a.session))!.ended_at !== null, (await row(konnect, aOps))!.ended_at !== null]).toStrictEqual([true, true]);
  expect(ended).toEqual(expect.arrayContaining([a.session, aOps]));

  // The web session ended another way (a switch, here): its team sessions end with it (the trigger), by the same person.
  const b = await webSignIn(konnect);
  const bOps = await konnect.teamSession(b.access, 'ops');
  const bOpsId = (await konnect.sessionInfo(bOps)).session;
  await konnect.switchSession(b.access, { team: 'hub' });
  expect(await konnect.sessionOpen(bOps)).toBe(false);
  expect((await konnect.db.query(`select ended_by from session where id = $1`, [bOpsId])).rows).toStrictEqual([{ ended_by: 'ann' }]);

  // Ann leaves ops: her team session there ends, the web session stays, and ops is refused from then on.
  const c = await webSignIn(konnect);
  const cOps = await konnect.teamSession(c.access, 'ops');
  await konnect.revoke('ops', 'ann', by);
  expect([await konnect.sessionOpen(cOps), await konnect.sessionOpen(c.access)]).toStrictEqual([false, true]);
  expect(await rejection(konnect.teamSession(c.access, 'ops'))).toMatch(/you aren't a member of a team ops/);
  // Back in ops: a new team session.
  await konnect.grant('ops', 'ann', 'write', by);
  const again = await konnect.teamSession(c.access, 'ops');
  expect(await konnect.sessionOpen(again)).toBe(true);
});

test('erasing a team where a person has only a team session ends that, and leaves their web sign-in', async () => {
  const konnect = await world();
  const web = await webSignIn(konnect);
  const ops = await konnect.teamSession(web.access, 'ops');
  const ed = await konnect.openSession('ed', { team: 'ops', ...by });
  await konnect.eraseOwnTeam(ed, 'ops');
  expect([await konnect.sessionOpen(ops), await konnect.sessionOpen(web.access)]).toStrictEqual([false, true]);
  expect((await konnect.refreshGrant({ refreshToken: web.refresh, clientId: 'konjir-web' })).team).toBe('hub');
});
