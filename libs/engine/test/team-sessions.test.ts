// One web sign-in across a person's teams (migration 0068; Lee, 2026-12-12): a person's web
// session (Kolab's own client, konjir-web, the cookie konnect in a browser shares with Kolab's
// pages) works in another kolab of theirs through a team session Kolab makes from it
// (teamSession): its own session there, its access checked as any session's is, its token derived
// from the web session's, renewed in place as that rotates, and ended with it. A kolab the person
// isn't a member of is refused, and so is any other kind of session.
import { randomBytes } from 'node:crypto';
import { expect, test } from '@jest/globals';
import { ADMIN_DOER } from '@konjir/types';
import { AccessError, Kolab, teamToken, webMachine } from '../src/index.js';
import { appSignIn, openKolab, rejection } from '../src/testing.js';

const by = { by: ADMIN_DOER };

/** Ann owns hub and is in ops (Ed's); lab is Cy's, which she isn't in. */
async function world() {
  const kolab = await openKolab();
  for (const p of ['ann', 'cy', 'ed']) await kolab.signInWith({ provider: 'stub', subject: `s-${p}`, login: p });
  await kolab.makeOwnKolab('ann', 'hub', 'Hub');
  await kolab.makeOwnKolab('ed', 'ops', 'Ops');
  await kolab.makeOwnKolab('cy', 'lab', 'Lab');
  await kolab.grant('ops', 'ann', 'write', by);
  return kolab;
}

/** Ann's sign-in to Kolab's web pages, in hub, as its callback leaves one: a grant of konjir-web, on a browser's machine. */
async function webSignIn(kolab: Kolab, person = 'ann', k = 'hub') {
  const s = await appSignIn(kolab, person, k);
  await kolab.db.query(`update oauth_grant g set client_id = 'konjir-web' from session s where s.id = $1 and g.id = s.grant_id`, [s.session]);
  await kolab.db.query(`update session set machine_key = $2 where id = $1`, [s.session, webMachine(randomBytes(32).toString('base64url'))]);
  return s;
}

const row = async (kolab: Kolab, id: string) => (await kolab.db.query<{ kolab_id: string; team_of: string | null; ended_at: Date | null; grant_id: string; active_role: string; machine_key: string }>(
  `select kolab_id, team_of, ended_at, grant_id, active_role, machine_key from session where id = $1`, [id])).rows[0];

test('a web session works in each of the person\'s kolabs: its own token in its own, and a team session in another, made once and reused', async () => {
  const kolab = await world();
  const web = await webSignIn(kolab);
  expect(await kolab.teamSession(web.access, 'hub')).toBe(web.access);
  const ops = await kolab.teamSession(web.access, 'ops');
  const info = await kolab.sessionInfo(ops);
  expect(ops).toBe(teamToken(web.access, 'ops', info.session));
  expect(ops).toMatch(/^kjs_[A-Za-z0-9_-]{32}$/);
  expect([info.actor, info.kolab, info.role]).toStrictEqual(['ann', 'ops', (await kolab.sessionInfo(web.access)).role]);
  // Its own session, on the web session's grant and machine, part of it.
  const team = (await row(kolab, info.session))!;
  const own = (await row(kolab, web.session))!;
  expect([team.team_of, team.grant_id, team.machine_key, team.ended_at]).toStrictEqual([web.session, own.grant_id, own.machine_key, null]);
  // Asked again: the same, and no other session made.
  expect(await kolab.teamSession(web.access, 'ops')).toBe(ops);
  expect((await kolab.db.query(`select count(*)::int as n from session where team_of = $1`, [web.session])).rows[0]).toStrictEqual({ n: 1 });
  // It works there as any session does: Ann reads ops's channels with it.
  expect((await kolab.channelsPage(ops, {})).items.map((c) => c.channel)).toContain('general');
  // The person's own list of sessions shows the web session alone.
  expect((await kolab.listOwnSessions(web.access)).sessions.map((s) => s.session)).toStrictEqual([web.session]);
});

test('a kolab the person isn\'t a member of is refused, the same whether it exists or not, and the web session stays as it was', async () => {
  const kolab = await world();
  const web = await webSignIn(kolab);
  for (const k of ['lab', 'nope', 'Not A Name']) {
    const e = await kolab.teamSession(web.access, k).catch((x: unknown) => x);
    expect([k, e instanceof AccessError, (e as Error).message]).toStrictEqual([k, true, `you aren't a member of a kolab ${k}`]);
  }
  expect((await kolab.db.query(`select count(*)::int as n from session where team_of is not null`)).rows[0]).toStrictEqual({ n: 0 });
  expect(await kolab.sessionOpen(web.access)).toBe(true);
});

test('only a person\'s live web session makes team sessions: an agent\'s, a hand-issued one, another app\'s sign-in and a team session itself are refused', async () => {
  const kolab = await world();
  const agent = await kolab.addOwnAgent('ann', 'claude');
  await kolab.grant('hub', agent, 'write', by);
  const agentToken = await kolab.openSession(agent, 'engineer', { kolab: 'hub', ...by });
  expect(await rejection(kolab.teamSession(agentToken, 'ops'))).toMatch(/is an agent/);
  const handIssued = await kolab.openSession('ann', 'product', { kolab: 'hub', ...by });
  expect(await rejection(kolab.teamSession(handIssued, 'ops'))).toMatch(/for a person's sign-in to Kolab's web pages or konnect in a browser/);
  const app = await appSignIn(kolab, 'ann', 'hub');
  expect(await rejection(kolab.teamSession(app.access, 'ops'))).toMatch(/for a person's sign-in to Kolab's web pages or konnect in a browser/);
  const web = await webSignIn(kolab);
  const ops = await kolab.teamSession(web.access, 'ops');
  expect(await rejection(kolab.teamSession(ops, 'hub'))).toMatch(/for a person's sign-in to Kolab's web pages or konnect in a browser/);
  expect(await rejection(kolab.teamSession('kjs_nonsense', 'ops'))).toMatch(/no open session/);
});

test('a refresh renews the web session alone; the team session is renewed in place by the next request, its old token dead, its id kept', async () => {
  const kolab = await world();
  const web = await webSignIn(kolab);
  const ops = await kolab.teamSession(web.access, 'ops');
  const id = (await kolab.sessionInfo(ops)).session;
  const t = await kolab.refreshGrant({ refreshToken: web.refresh, clientId: 'konjir-web' });
  expect([t.session, t.kolab]).toStrictEqual([web.session, 'hub']);
  const ops2 = await kolab.teamSession(t.accessToken, 'ops');
  expect(ops2).not.toBe(ops);
  expect(await kolab.sessionOpen(ops)).toBe(false);
  expect((await kolab.sessionInfo(ops2)).session).toBe(id);
  // The old web token no longer makes one.
  expect(await rejection(kolab.teamSession(web.access, 'ops'))).toMatch(/no open session/);
});

test('signing out ends the web session and its team sessions; so does any end of the web session; ending a team session alone leaves the web session', async () => {
  const kolab = await world();
  const ended: string[] = [];
  kolab.onEvent((e) => { if ('session' in e && e.session === 'ended') ended.push(e.id); });
  // Signing out (the refresh token revoked, as DELETE /api/session does): every session of the grant.
  const a = await webSignIn(kolab);
  const aOps = (await kolab.sessionInfo(await kolab.teamSession(a.access, 'ops'))).session;
  expect(await kolab.revokeToken(a.refresh, { clientId: 'konjir-web' })).toBe(true);
  expect([(await row(kolab, a.session))!.ended_at !== null, (await row(kolab, aOps))!.ended_at !== null]).toStrictEqual([true, true]);
  expect(ended).toEqual(expect.arrayContaining([a.session, aOps]));

  // The web session ended another way (a switch, here): its team sessions end with it (the trigger), by the same person.
  const b = await webSignIn(kolab);
  const bOps = await kolab.teamSession(b.access, 'ops');
  const bOpsId = (await kolab.sessionInfo(bOps)).session;
  await kolab.switchSession(b.access, { kolab: 'hub', role: 'engineer' });
  expect(await kolab.sessionOpen(bOps)).toBe(false);
  expect((await kolab.db.query(`select ended_by from session where id = $1`, [bOpsId])).rows).toStrictEqual([{ ended_by: 'ann' }]);

  // Ann leaves ops: her team session there ends, the web session stays, and ops is refused from then on.
  const c = await webSignIn(kolab);
  const cOps = await kolab.teamSession(c.access, 'ops');
  await kolab.revoke('ops', 'ann', by);
  expect([await kolab.sessionOpen(cOps), await kolab.sessionOpen(c.access)]).toStrictEqual([false, true]);
  expect(await rejection(kolab.teamSession(c.access, 'ops'))).toMatch(/you aren't a member of a kolab ops/);
  // Back in ops: a new team session.
  await kolab.grant('ops', 'ann', 'write', by);
  const again = await kolab.teamSession(c.access, 'ops');
  expect(await kolab.sessionOpen(again)).toBe(true);
});

test('erasing a kolab where a person has only a team session ends that, and leaves their web sign-in', async () => {
  const kolab = await world();
  const web = await webSignIn(kolab);
  const ops = await kolab.teamSession(web.access, 'ops');
  const ed = await kolab.openSession('ed', 'product', { kolab: 'ops', ...by });
  await kolab.eraseOwnKolab(ed, 'ops');
  expect([await kolab.sessionOpen(ops), await kolab.sessionOpen(web.access)]).toStrictEqual([false, true]);
  expect((await kolab.refreshGrant({ refreshToken: web.refresh, clientId: 'konjir-web' })).kolab).toBe('hub');
});
