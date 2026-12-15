// konnect is by invitation (Lee, 2026-12-15), through the server's own sign-in: someone uninvited is
// refused at GitHub's answer, with nothing made; someone invited signs up, and their page offers
// no new team, since only a Konjir admin makes one.
import { createHash } from 'node:crypto';
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

const CB = 'http://127.0.0.1:9/cb';
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');

async function serve(konnect: Konnect) {
  const idp = new StubIdentity();
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: idp, initialAdmin: null });
  closeAtEnd(server);
  const base = new URL(server.url).origin;
  const client = (await konnect.registerClient({ redirectUris: [CB] })).id;
  /** `who` signs in at the stub: the page konnect answers GitHub's answer with. */
  const signIn = async (who: { subject: string; login: string }) => {
    idp.next(who);
    const u = new URL('/oauth/authorize', base);
    u.search = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: CB, state: 's', code_challenge: s256('v'.repeat(43)), code_challenge_method: 'S256', resource: `${base}/mcp` }).toString();
    const cookies = new Map<string, string>();
    let res = await fetch(u, { redirect: 'manual' });
    for (let i = 0; i < 10 && res.status >= 300 && res.status < 400; i++) {
      for (const c of res.headers.getSetCookie()) { const kv = c.split(';')[0]; cookies.set(kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)); }
      res = await fetch(new URL(res.headers.get('location')!, base), { redirect: 'manual', headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    }
    return { status: res.status, html: await res.text() };
  };
  return { signIn };
}

test('signing in uninvited is refused, and makes no one; invited, it signs up, and the page offers no new team to anyone but an admin', async () => {
  const konnect = await openKonnect({ selfRegistration: false });
  await konnect.addActor('ann', { by: 'admin' });
  await konnect.linkIdentity('ann', { provider: 'stub', subject: '11', login: 'ann' }, { by: 'admin' });
  await konnect.makeAdmin('ann', { by: 'admin' });
  await konnect.makeOwnTeam('ann', 'anns', 'Ann\'s');
  const { signIn } = await serve(konnect);

  const refused = await signIn({ subject: '77', login: 'stranger' });
  expect(refused.status).toBe(403);
  expect(refused.html).toContain('konnect here is by invitation, and no invitation waits for @stranger');
  expect((await konnect.listActors()).map((a) => a.id)).not.toContain('stranger');

  const session = await konnect.openSession('ann', { team: 'anns' });
  await konnect.inviteAccounts(session, ['bob'], { provider: 'stub', find: async () => ({ subject: '22', login: 'bob', person: true }) });
  const bob = await signIn({ subject: '22', login: 'bob' });
  expect(bob.status).toBe(200);
  expect(bob.html).toContain('new to konnect');
  expect(bob.html).not.toContain('A new private team of your own');
  expect(bob.html).toContain('only a Konjir admin makes teams here');

  // The admin's page offers one.
  const ann = await signIn({ subject: '11', login: 'ann' });
  expect(ann.html).toContain('A new private team of your own');
});
