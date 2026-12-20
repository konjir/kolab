// A request finds its session once (docs/plans/konnect-streamline.md, 1.2): inside Konnect.request
// a token's session is read once, in one query, however many times it is looked up; outside, each
// lookup reads; nothing is kept from one request to the next; and a session ended inside one is
// found ended by the next lookup in it.
import { expect, test } from '@jest/globals';
import { sessionKey } from '@konjir/engine';
import { appSignIn, openKonnect, people, rejection, statements, TEST_TEAM } from '@konjir/engine/testing';

test('a token looked up twice inside a request reads once; outside one, twice; two requests share nothing', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'ann');
  const token = await konnect.openSession('ann', { team: TEST_TEAM });
  const twice = async () => { await konnect.liveSession(token); await konnect.sessionInfo(token); };
  expect(await statements(twice)).toBe(2);
  expect(await statements(() => konnect.request(twice))).toBe(1);
  expect(await statements(() => konnect.request(async () => { await konnect.request(twice); await konnect.request(twice); }))).toBe(2);
  // Ended by `end`, a request's note serves no more.
  expect(await statements(() => konnect.request(async (end) => { await konnect.liveSession(token); end(); await konnect.liveSession(token); }))).toBe(2);
});

test('a session ended inside a request is found ended by the next lookup in it', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'ann');
  const token = await konnect.openSession('ann', { team: TEST_TEAM });
  await konnect.request(async () => {
    expect((await konnect.sessionInfo(token)).actor).toBe('ann');
    await konnect.endSession(token);
    expect(await konnect.liveSession(token)).toBeUndefined();
    expect(await rejection(konnect.sessionInfo(token))).toMatch(/no open session/);
  });
});

test('the one query: a person\'s session, an agent\'s, an admin\'s, a hand-issued one, an expired one, and one whose team is archived', async () => {
  const konnect = await openKonnect();
  await people(konnect, ['ann', 'bo']);
  await people(konnect, 'ann-kj', { owner: 'ann' });
  await konnect.makeAdmin('bo');
  const ann = await appSignIn(konnect, 'ann', TEST_TEAM);
  const bo = await appSignIn(konnect, 'bo', TEST_TEAM);
  const agent = await konnect.openSession('ann-kj', { team: TEST_TEAM });
  const handIssued = await konnect.openSession('bo', { team: TEST_TEAM });
  const live = async (token: string) => {
    const s = await konnect.liveSession(token);
    return s && { actor: s.actor, granted: s.granted, admin: s.admin, id: s.id };
  };
  expect(await live(ann.access)).toStrictEqual({ actor: 'ann', granted: true, admin: false, id: ann.session });
  expect(await live(bo.access)).toStrictEqual({ actor: 'bo', granted: true, admin: true, id: bo.session });
  // An admin's hand-issued session runs no admin verb, nor an agent's.
  expect(await live(handIssued)).toStrictEqual({ actor: 'bo', granted: false, admin: false, id: sessionKey(handIssued) });
  expect(await live(agent)).toStrictEqual({ actor: 'ann-kj', granted: false, admin: false, id: sessionKey(agent) });
  expect(await konnect.sessionInfo(agent)).toMatchObject({ actor: 'ann-kj', kind: 'agent', owner: 'ann', team: TEST_TEAM, access: { level: 'write' } });
  expect(await konnect.whoIs(bo.access)).toMatchObject({ actor: 'bo', kind: 'person', admin: true });
  expect(await konnect.whoIs(ann.access)).toMatchObject({ actor: 'ann', admin: false });
  // Expired: no session.
  await konnect.db.query(`update session set expires_at = now() - interval '1 minute' where id = $1`, [sessionKey(handIssued)]);
  expect(await live(handIssued)).toBeUndefined();
  expect(await rejection(konnect.sessionInfo(handIssued))).toMatch(/no open session/);
  // Its team archived outside konnect's verbs: refused, and the sessions there ended.
  await konnect.db.query(`update team set archived_at = now() where id = $1`, [TEST_TEAM]);
  expect(await rejection(konnect.request(() => konnect.sessionInfo(agent)))).toMatch(/can no longer reach team test; its session has ended/);
  expect(await live(agent)).toBeUndefined();
});

test('a sealed refresh is cleared by its access token\'s use, once in a request; with none sealed, no update runs', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'ann');
  const ann = await appSignIn(konnect, 'ann', TEST_TEAM);
  const updates: string[] = [];
  const query = konnect.db.query.bind(konnect.db);
  konnect.db.query = (async (sql: string, params?: unknown[]) => {
    if (/update oauth_refresh_token/.test(sql)) updates.push(sql);
    return query(sql, params);
  }) as typeof konnect.db.query;
  await konnect.request(async () => { await konnect.liveSession(ann.access); await konnect.sessionInfo(ann.access); });
  expect(updates).toHaveLength(0);
  // A refresh seals its answer, for a retry, until the new access token is used.
  const r1 = await konnect.refreshGrant({ refreshToken: ann.refresh, clientId: ann.client });
  const sealed = async () => (await query<{ n: number }>(`select count(*)::int as n from oauth_refresh_token where successor is not null`)).rows[0]!.n;
  expect(await sealed()).toBe(1);
  await konnect.request(async () => { await konnect.liveSession(r1.accessToken); await konnect.sessionInfo(r1.accessToken); });
  expect([updates.length, await sealed()]).toStrictEqual([1, 0]);
  await konnect.sessionInfo(r1.accessToken);
  expect(updates).toHaveLength(1);
});
