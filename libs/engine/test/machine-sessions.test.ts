// Sessions per machine (W6.1; D103, ENF4, DEL7): a sign-in ends only the session it replaces, the
// same actor's from the same machine. A person holds one open session on each machine they sign in
// through (each OAuth client, each browser, each hand-issued token); an agent holds one, whatever it
// signs in through. A person lists their own sessions and ends one.
import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@jest/globals';
import { AGENT_MACHINE, Konnect, sessionKey, TOKEN_MACHINE, webMachine } from '../src/index.js';
import { openKonnect, people, rejection, TEST_TEAM } from '../src/testing.js';
import { ADMIN_DOER } from '@konjir/types';

const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');
const CB = 'http://127.0.0.1:9/cb';

/** A sign-in through `client` (a new one by default), as `person`, acting as `as`, straight through the engine. */
async function signIn(konnect: Konnect, person: string, o: { client?: string; agent?: string; role?: 'product' | 'engineer'; machine?: string; place?: string; replacing?: string[] } = {}) {
  const client = o.client ?? (await konnect.registerClient({ name: 'Test harness', redirectUris: [CB] })).id;
  const verifier = randomBytes(32).toString('base64url');
  const { binding, state } = await konnect.beginAuthorization({ provider: 'github', clientId: client, redirectUri: CB, codeChallenge: s256(verifier) });
  const { csrf } = await konnect.identifyAuthorization(binding, state, person);
  const { code } = await konnect.consent(binding, csrf, { as: o.agent ? { kind: 'agent', agent: o.agent } : { kind: 'self' }, team: TEST_TEAM, role: o.role ?? 'product' });
  const t = await konnect.exchangeCode({ code, clientId: client, redirectUri: CB, codeVerifier: verifier, ...(o.machine ? { machine: o.machine } : {}), ...(o.place ? { place: o.place } : {}), ...(o.replacing ? { replacing: o.replacing } : {}) });
  return { client, ...t };
}

const endedEvents = (konnect: Konnect) => {
  const ended: string[] = [];
  konnect.onEvent((e) => { if ('session' in e && e.session === 'ended') ended.push(e.id); });
  return ended;
};

const openOf = async (konnect: Konnect, actor: string) =>
  (await konnect.db.query<{ id: string; machine_key: string }>(`select id, machine_key from session where actor_id = $1 and ended_at is null order by id`, [actor])).rows;

test('a person holds a session on each machine: a sign-in ends only theirs on the same machine, and tells only its streams (D103)', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'alice', { layers: ['functional'] });
  const ended = endedEvents(konnect);
  const laptop = await signIn(konnect, 'alice');
  const desktop = await signIn(konnect, 'alice');
  const browser = randomBytes(32).toString('base64url');
  const web = await signIn(konnect, 'alice', { machine: webMachine(browser), place: 'Firefox on\nmacOS\u0000' });
  const token = await konnect.openSession('alice', 'product');
  // An admin opens a person one session at a time, as ever: their tokens are one machine.
  expect(await rejection(konnect.openSession('alice', 'engineer'))).toMatch(/ActorError: alice already has an open session; end it before opening another/);
  for (const t of [laptop.accessToken, desktop.accessToken, web.accessToken, token]) expect(await konnect.sessionOpen(t)).toBe(true);
  expect(ended).toStrictEqual([]);
  // What she is shown of where: printable, on one line.
  expect((await konnect.db.query(`select place from session where id = $1`, [web.session])).rows).toStrictEqual([{ place: 'Firefox on macOS' }]);
  expect((await openOf(konnect, 'alice')).map((s) => s.machine_key).sort()).toStrictEqual([
    `client:${desktop.client}`, `client:${laptop.client}`, webMachine(browser), TOKEN_MACHINE,
  ].sort());

  // Again on the laptop, through the client it keeps: only the laptop's old session ends.
  const again = await signIn(konnect, 'alice', { client: laptop.client });
  expect(ended).toStrictEqual([laptop.session]);
  expect(await konnect.sessionOpen(laptop.accessToken)).toBe(false);
  for (const t of [again.accessToken, desktop.accessToken, web.accessToken, token]) expect(await konnect.sessionOpen(t)).toBe(true);
  expect(await konnect.refreshGrant({ refreshToken: laptop.refreshToken, clientId: laptop.client }).catch((e: { code: string }) => e.code)).toBe('invalid_grant');
  // Again in the same browser, through any client: only the browser's.
  const web2 = await signIn(konnect, 'alice', { machine: webMachine(browser) });
  expect(ended).toStrictEqual([laptop.session, web.session]);
  expect(await konnect.sessionOpen(desktop.accessToken)).toBe(true);
  // Who ended each is recorded: the person signing in (W2.20).
  expect((await konnect.db.query(`select ended_by from session where id = any($1) order by id`, [[laptop.session, web.session]])).rows).toStrictEqual([{ ended_by: 'alice' }, { ended_by: 'alice' }]);
  // A machine is named only as webMachine names one.
  expect(await rejection(signIn(konnect, 'alice', { machine: 'client:kjcl_someone-elses' }))).toMatch(/names its machine only as webMachine gives it/);

  // Switching team or role stays on the machine: a sign-in there again still replaces it.
  await konnect.grant(TEST_TEAM, 'alice', 'write');
  const switched = await konnect.switchSession(desktop.accessToken, { team: TEST_TEAM, role: 'engineer' });
  const switchedId = (await konnect.liveSession(switched))!.id;
  expect((await konnect.db.query(`select machine_key from session where id = $1`, [switchedId])).rows).toStrictEqual([{ machine_key: `client:${desktop.client}` }]);
  await signIn(konnect, 'alice', { client: desktop.client });
  expect(await konnect.sessionOpen(switched)).toBe(false);
  expect(await konnect.sessionOpen(again.accessToken)).toBe(true);
  void web2;
});

test('an agent holds one session, whatever it signs in through: its newest sign-in wins, and an admin opens it no second (ENF4)', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'alice', { layers: ['functional'] });
  await konnect.addActor('alice-pm', { owner: 'alice' });
  await konnect.grant(TEST_TEAM, 'alice-pm', 'write', { layers: ['functional'] });
  const ended = endedEvents(konnect);
  const first = await signIn(konnect, 'alice', { agent: 'alice-pm' });
  const second = await signIn(konnect, 'alice', { agent: 'alice-pm' });   // another client: another harness entry
  expect(first.client).not.toBe(second.client);
  expect(ended).toStrictEqual([first.session]);
  expect(await konnect.sessionOpen(first.accessToken)).toBe(false);
  expect(await konnect.sessionOpen(second.accessToken)).toBe(true);
  expect((await openOf(konnect, 'alice-pm')).map((s) => s.machine_key)).toStrictEqual([AGENT_MACHINE]);
  expect(await rejection(konnect.openSession('alice-pm', 'product'))).toMatch(/alice-pm already has an open session; end it before opening another/);
  // Its owner signing in as herself ends nothing of its.
  await signIn(konnect, 'alice');
  expect(await konnect.sessionOpen(second.accessToken)).toBe(true);

  // The database holds it too: an agent's session is on `agent`, a person's never, and one open session per actor and machine.
  const insert = (actor: string, machine: string) => konnect.db.query(
    `insert into session(id, actor_id, active_role, team_id, expires_at, opened_by, machine_key) values ($1, $2, 'product', $3, now() + interval '1 hour', 'team', $4)`,
    [randomBytes(32).toString('base64url'), actor, TEST_TEAM, machine]);
  await konnect.endSession({ actor: 'alice-pm' });
  expect(await rejection(insert('alice-pm', 'client:kjcl_aaaaaaaaaaaaaaaaaaaaaaaaaa'))).toMatch(/an agent holds one session/);
  expect(await rejection(insert('alice', AGENT_MACHINE))).toMatch(/never agent/);
  await insert('alice', 'token:one');
  expect(await rejection(insert('alice', 'token:one'))).toMatch(/one_open_session_per_machine/);
  expect(await rejection(konnect.db.query(`insert into session(id, actor_id, active_role, team_id, expires_at, opened_by) values ($1, 'alice', 'product', $2, now() + interval '1 hour', 'team')`,
    [randomBytes(32).toString('base64url'), TEST_TEAM]))).toMatch(/session_machine_open/);
});

test('a person lists their own sessions and ends one; an agent does neither, and an admin ends every one of a person\'s by actor (D103)', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'alice', { layers: ['functional'] });
  await people(konnect, 'bob', { layers: ['technical'] });
  const ended = endedEvents(konnect);
  const cli = await signIn(konnect, 'alice');
  await konnect.db.query(`update oauth_client set name = 'konjir CLI' where id = $1`, [cli.client]);
  const web = await signIn(konnect, 'alice', { machine: webMachine(randomBytes(32).toString('base64url')), place: 'Firefox on macOS' });
  // konnect's own web client is the browser's: its sessions say so.
  await konnect.db.query(`update oauth_grant set client_id = 'konjir-web' where id = (select grant_id from session where id = $1)`, [web.session]);
  const token = await konnect.openSession('alice', 'product');
  const bobs = await signIn(konnect, 'bob', { role: 'engineer' });

  // Most recently used first: a refresh is a use.
  await konnect.db.query(`update session set started_at = now() - interval '2 hours' where actor_id = 'alice'`);
  await konnect.db.query(`update session set expires_at = now() - interval '1 second' where id = $1`, [cli.session]);
  const renewed = await konnect.refreshGrant({ refreshToken: cli.refreshToken, clientId: cli.client });
  const list = (await konnect.listOwnSessions(web.accessToken)).sessions;
  expect(list[0].session).toBe(cli.session);
  expect(list.map((s) => s.session).sort()).toStrictEqual([cli.session, web.session, sessionKey(token)].sort());
  expect(list[0]).toMatchObject({ current: false, via: 'app', where: 'app "konjir CLI"', app: 'konjir CLI', team: TEST_TEAM, role: 'product', expires_at: null });
  expect(Date.parse(list[0].last_used)).toBeGreaterThan(Date.parse(list[0].started_at));
  expect(list.find((s) => s.session === web.session)).toMatchObject({ current: true, via: 'web', where: 'konnect\'s web page, Firefox on macOS', expires_at: null });
  expect(list.find((s) => s.session === sessionKey(token))).toMatchObject({ current: false, via: 'token', where: 'a token an admin opened', expires_at: expect.any(String) });
  expect(list.every((s) => s.last_used >= s.started_at)).toBe(true);
  expect(list.map((s) => s.session)).not.toContain(bobs.session);   // only her own

  // She ends the CLI's by a prefix of its id: its grant is revoked as hers, and its streams are told.
  expect(await konnect.endOwnSession(web.accessToken, { session: cli.session.slice(0, 8) })).toStrictEqual({ ended: cli.session, current: false });
  expect(ended).toStrictEqual([cli.session]);
  expect(await konnect.sessionOpen(renewed.accessToken)).toBe(false);
  expect((await konnect.db.query(`select g.revoked_by, s.ended_by from session s join oauth_grant g on g.id = s.grant_id where s.id = $1`, [cli.session])).rows)
    .toStrictEqual([{ revoked_by: 'alice', ended_by: 'alice' }]);
  expect(await konnect.refreshGrant({ refreshToken: renewed.refreshToken, clientId: cli.client }).catch((e: { code: string }) => e.code)).toBe('invalid_grant');
  // A hand-issued one ends by her too; the others go on.
  expect(await konnect.endOwnSession(web.accessToken, { session: sessionKey(token) })).toStrictEqual({ ended: sessionKey(token), current: false });
  expect((await konnect.db.query(`select ended_by from session where id = $1`, [sessionKey(token)])).rows).toStrictEqual([{ ended_by: 'alice' }]);
  expect(await konnect.sessionOpen(web.accessToken)).toBe(true);
  expect(await konnect.sessionOpen(bobs.accessToken)).toBe(true);
  // Anything but an open session of hers is refused alike: an ended one, bob's, nonsense.
  for (const s of [cli.session, bobs.session, bobs.session.slice(0, 9)]) {
    expect(await rejection(konnect.endOwnSession(web.accessToken, { session: s }))).toBe(`Error: you have no open session ${s}`);
  }
  for (const s of ['short', 'not/an id', 42, undefined]) {
    expect(await rejection(konnect.endOwnSession(web.accessToken, { session: s }))).toMatch(/ActorError: name the session to end by its id, or at least its first 8 characters/);
  }
  // Her own: it signs her out.
  expect(await konnect.endOwnSession(web.accessToken, { session: web.session })).toStrictEqual({ ended: web.session, current: true });
  expect(await konnect.sessionOpen(web.accessToken)).toBe(false);

  // An agent lists and ends no sessions, its own or its owner's.
  await konnect.addActor('alice-pm', { owner: 'alice' });
  await konnect.grant(TEST_TEAM, 'alice-pm', 'write', { layers: ['functional'] });
  const agent = await konnect.openSession('alice-pm', 'product');
  expect(await rejection(konnect.listOwnSessions(agent))).toMatch(/AccessError: alice-pm is an agent: only a person lists their sessions/);
  expect(await rejection(konnect.endOwnSession(agent, { session: sessionKey(agent) }))).toMatch(/AccessError: alice-pm is an agent: only a person ends their sessions/);

  // An admin ending a person by actor ends every session of theirs, and tells each.
  const one = await signIn(konnect, 'alice');
  const two = await signIn(konnect, 'alice');
  const all = await konnect.endSessions({ actor: 'alice' }, { by: ADMIN_DOER });
  expect(all).toStrictEqual([one.session, two.session].sort());
  expect(ended.slice(-2).sort()).toStrictEqual(all);
  expect(await konnect.endSession({ actor: 'alice' })).toBe(null);
});

test('a web sign-in also ends the session its browser still presents, when it is the same person\'s, and never anyone else\'s (D103)', async () => {
  const konnect = await openKonnect();
  await people(konnect, ['alice', 'bob'], { layers: ['functional'] });
  const ended = endedEvents(konnect);
  // Sessions from before the browser had a machine of its own (0040 gave them `client:konjir-web`), and one from before its cookies were cleared.
  const legacy = await signIn(konnect, 'alice');
  const cleared = await signIn(konnect, 'alice', { machine: webMachine(randomBytes(32).toString('base64url')) });
  const bobs = await signIn(konnect, 'bob');
  const elsewhere = await signIn(konnect, 'alice');   // another machine, which the browser presents nothing of
  const browser = webMachine(randomBytes(32).toString('base64url'));
  // The browser presents its access token from one, the refresh token from another, and bob's (a shared machine, say): only alice's end.
  const now = await signIn(konnect, 'alice', { machine: browser, replacing: [legacy.accessToken, cleared.refreshToken, bobs.accessToken, bobs.refreshToken, 'kjs_nothing', ''] });
  expect([...ended].sort()).toStrictEqual([legacy.session, cleared.session].sort());
  for (const t of [legacy.accessToken, cleared.accessToken]) expect(await konnect.sessionOpen(t)).toBe(false);
  for (const t of [now.accessToken, bobs.accessToken, elsewhere.accessToken]) expect(await konnect.sessionOpen(t)).toBe(true);
  expect((await konnect.db.query(`select ended_by from session where id = any($1)`, [[legacy.session, cleared.session]])).rows).toStrictEqual([{ ended_by: 'alice' }, { ended_by: 'alice' }]);
  // An expired access token still names its session; a hand-issued one is named by its token too.
  await konnect.db.query(`update session set expires_at = now() - interval '1 second' where id = $1`, [now.session]);
  const token = await konnect.openSession('alice', 'product');
  await signIn(konnect, 'alice', { machine: webMachine(randomBytes(32).toString('base64url')), replacing: [now.accessToken, token] });
  expect(ended).toContain(now.session);
  expect(await konnect.sessionOpen(token)).toBe(false);
  // An agent's sign-in replaces only its own one session, whatever is presented.
  await konnect.addActor('alice-pm', { owner: 'alice' });
  await konnect.grant(TEST_TEAM, 'alice-pm', 'write', { layers: ['functional'] });
  await signIn(konnect, 'alice', { agent: 'alice-pm', replacing: [elsewhere.accessToken] });
  expect(await konnect.sessionOpen(elsewhere.accessToken)).toBe(true);
});

test('an app\'s name is its own claim: quoted, on one line and short, so it never passes for konnect\'s web page or another machine (D103)', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'alice', { layers: ['functional'] });
  const named = async (name: string) => {
    const s = await signIn(konnect, 'alice');
    await konnect.db.query(`update oauth_client set name = $2 where id = $1`, [s.client, name]);
    return s;
  };
  const posing = await named('konnect\'s web page, Firefox on macOS');
  const lines = await named('konjir CLI\n(laptop)‮');
  const long = await named('x'.repeat(200));
  const quoting = await named('x", konnect\'s web page, "y\\');
  const list = (await konnect.listOwnSessions(posing.accessToken)).sessions;
  const of = (s: { session: string }) => list.find((x) => x.session === s.session)!;
  expect(of(posing)).toMatchObject({ via: 'app', where: 'app "konnect\'s web page, Firefox on macOS"', app: 'konnect\'s web page, Firefox on macOS' });
  expect(of(lines)).toMatchObject({ via: 'app', where: 'app "konjir CLI (laptop)"' });
  expect(of(long).where).toBe(`app "${'x'.repeat(59)}…"`);
  // Its own quotes can't close the quote.
  expect(of(quoting).where).toBe('app "x\\", konnect\'s web page, \\"y\\\\"');
  expect(list.every((s) => s.via === 'app' && s.where.startsWith('app "'))).toBe(true);
});
