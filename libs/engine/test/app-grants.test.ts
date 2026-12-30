// A sign-in whose person can no longer work in its team (removed, left, their access gone, the team
// erased or archived): its session there ends and is told, and nothing opens anywhere else, for
// konnect's own sign-in in a browser as for any other client's. (konnect's phone app's sign-in once
// moved to another of the person's teams; that went with the app, migration 0083.) A refresh that
// finds the access gone ends the session and is refused. A sign-out and a refresh take the access
// lock first, so on Postgres they never deadlock on the grant's and its session's rows.
import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@jest/globals';
import { sessionKey } from '@konjir/engine';
import { openKonnect, rejection, webSignIn, type TestKonnect } from '@konjir/engine/testing';

/** Ann owns `anns`, where Bob and Dee hold Read; Bob owns `bobs` too. */
async function world() {
  const k = await openKonnect();
  for (const id of ['ann', 'bob', 'dee']) await k.addActor(id);
  await k.createTeam('anns', { owner: 'ann' });
  await k.createTeam('bobs', { owner: 'bob' });
  for (const id of ['bob', 'dee']) await k.grant('anns', id, 'read');
  const ann = await k.openSession('ann', { team: 'anns' });
  const ended: string[] = [];
  k.onEvent((e) => { if ('session' in e && e.session === 'ended') ended.push(e.id); });
  return { k, ann, ended };
}

/** The grant a refresh token belongs to: its scope, whether it is revoked, and the teams of its open sessions. */
async function grantOf(k: TestKonnect, refresh: string) {
  return (await k.db.query<{ scope: string; revoked: boolean; open: string[] }>(
    `select g.scope, g.revoked_at is not null as revoked,
            coalesce((select array_agg(s.team_id) from session s where s.grant_id = g.id and s.ended_at is null), '{}') as open
       from oauth_grant g join oauth_refresh_token t on t.grant_id = g.id where t.key = $1`, [sessionKey(refresh)])).rows[0];
}

/** Bob's sign-in from a client of his own machine (a loopback redirect, as konnect's CLI's is), in `team`. */
async function cliSignIn(k: TestKonnect, person: string, team: string) {
  const redirectUri = 'http://127.0.0.1:9/cb';
  const client = (await k.registerClient({ name: 'konnect', redirectUris: [redirectUri] })).id;
  const verifier = randomBytes(32).toString('base64url');
  const { binding, state } = await k.beginAuthorization({ provider: 'github', clientId: client, redirectUri, codeChallenge: createHash('sha256').update(verifier).digest('base64url'), scope: 'konjir choose:kolab' });
  const { csrf } = await k.identifyAuthorization(binding, state, person);
  const { code } = await k.consentPerson(binding, csrf, { team });
  const t = await k.exchangeCode({ code, clientId: client, redirectUri, codeVerifier: verifier });
  return { access: t.accessToken, refresh: t.refreshToken, client, session: t.session };
}

test('removed from its team, a sign-in\'s session ends and is told, and nothing opens elsewhere: konnect\'s own sign-in and another client\'s alike, though the person has another team; its refresh is refused', async () => {
  const { k, ann, ended } = await world();
  const web = await webSignIn(k, 'bob', 'anns');
  const cli = await cliSignIn(k, 'bob', 'anns');
  await k.removeTeamMember(ann, 'bob');
  for (const s of [web, cli]) {
    expect(ended).toContain(s.session);
    expect(await k.sessionOpen(s.access)).toBe(false);
    // The grant stays as it was, in the team it began in: it isn't moved to bobs, and isn't revoked.
    expect(await grantOf(k, s.refresh)).toStrictEqual({ scope: 'konjir team:anns kolab:anns', revoked: false, open: [] });
    expect(await rejection(k.refreshGrant({ refreshToken: s.refresh, clientId: s.client }))).toMatch(/OAuthGrantError/);
    expect((await grantOf(k, s.refresh)).open).toStrictEqual([]);
  }
});

test('leaving, losing access by any change, erasing and archiving the team each end the sign-in\'s session there the same way, and open none in the person\'s other team', async () => {
  const { k } = await world();
  // Leaving, from the sign-in itself: its own session ends.
  const left = await webSignIn(k, 'bob', 'anns');
  await k.leaveTeam(left.access);
  expect(await grantOf(k, left.refresh)).toMatchObject({ revoked: false, open: [] });
  // An admin's revoke (a change of access).
  await k.grant('anns', 'bob', 'read');
  const revoked = await webSignIn(k, 'bob', 'anns');
  await k.revoke('anns', 'bob');
  expect(await grantOf(k, revoked.refresh)).toMatchObject({ revoked: false, open: [] });
  // Erasing the team the sign-in works in, from it: the sign-in that began there is revoked, as erasing revokes it.
  await k.createTeam('scratch', { owner: 'bob' });
  const erasing = await webSignIn(k, 'bob', 'scratch');
  await k.eraseOwnTeam(erasing.access, 'scratch');
  expect(await grantOf(k, erasing.refresh)).toMatchObject({ revoked: true, open: [] });
  // Archiving it.
  await k.grant('anns', 'bob', 'read');
  const archived = await webSignIn(k, 'bob', 'anns');
  await k.archive({ team: 'anns' });
  expect(await grantOf(k, archived.refresh)).toMatchObject({ open: [] });
});

test('access gone outside konnect\'s verbs: the next refresh finds it, ends the session and is refused, and nothing opens in the person\'s other team', async () => {
  const { k, ended } = await world();
  const outside = await webSignIn(k, 'bob', 'anns');
  await k.db.transaction(async (tx) => {
    await tx.query(`delete from team_grant where team_id = 'anns' and user_id = 'bob'`);
    // The database requires a change of access to be recorded (W2.20), even one made by hand.
    await tx.query(`insert into audit_event(action, team_id, subject, done_by) values ('grant.removed', 'anns', 'bob', 'test')`);
  });
  expect((await grantOf(k, outside.refresh)).open).toStrictEqual(['anns']);
  expect(await rejection(k.refreshGrant({ refreshToken: outside.refresh, clientId: outside.client }))).toMatch(/OAuthGrantError: .*can no longer reach its team; sign in again/);
  expect(ended).toContain(outside.session);
  expect(await grantOf(k, outside.refresh)).toStrictEqual({ scope: 'konjir team:anns kolab:anns', revoked: false, open: [] });
});

test('a sign-out and a refresh of one grant at once each take the access lock first: neither deadlocks or fails for the order, and the grant ends revoked with no session', async () => {
  const { k } = await world();
  for (let i = 0; i < 5; i++) {
    const bob = await webSignIn(k, 'bob', 'anns');
    const [out, re] = await Promise.allSettled([
      k.revokeToken(bob.refresh),
      k.refreshGrant({ refreshToken: bob.refresh, clientId: bob.client }),
    ]);
    expect(out).toMatchObject({ status: 'fulfilled', value: true });
    // The refresh either went first or is refused as a revoked sign-in is: never by a deadlock.
    if (re.status === 'rejected') expect(String(re.reason)).not.toMatch(/deadlock/);
    expect(await grantOf(k, bob.refresh)).toMatchObject({ revoked: true, open: [] });
  }
});
