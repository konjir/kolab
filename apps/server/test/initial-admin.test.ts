// A self-hosted konnect's first admin and its load balancer (docs/plans/konnect-pwa-self-hosting.md,
// part 5): KONJIR_INITIAL_ADMIN makes that GitHub username a Konjir admin when it signs in while
// konnect has none, and never once it has one; KONJIR_TRUST_PROXY counts clients by the address a
// load balancer in the same network appends, whatever the balancer's own address.
import { createHash } from 'node:crypto';
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import type { Request } from 'express';
import { StubIdentity, initialAdminFromEnv, startServer, trustProxyFromEnv } from '../src/server.js';
import { clientAddress } from '../src/oauth/oauth.controller.js';

const CB = 'http://127.0.0.1:9/cb';
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');

async function serve(konnect: Konnect, initialAdmin: string | null) {
  const idp = new StubIdentity();
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: idp, initialAdmin });
  closeAtEnd(server);
  const base = new URL(server.url).origin;
  const client = (await konnect.registerClient({ redirectUris: [CB] })).id;
  /** `who` signs in at the stub and reaches the consent page: signed in, as far as konnect's people go. */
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
    expect(res.status).toBe(200);
    return res.text();
  };
  return { signIn };
}

test('KONJIR_INITIAL_ADMIN is a GitHub username or nothing; KONJIR_TRUST_PROXY is on or off', () => {
  expect(initialAdminFromEnv({})).toBeUndefined();
  expect(initialAdminFromEnv({ KONJIR_INITIAL_ADMIN: '  ' })).toBeUndefined();
  expect(initialAdminFromEnv({ KONJIR_INITIAL_ADMIN: ' IcedLee-337 ' })).toBe('IcedLee-337');
  for (const bad of ['@ann', 'ann bob', '-ann', 'ann-', 'an--n', 'a'.repeat(40), 'ann@example.com']) {
    expect(() => initialAdminFromEnv({ KONJIR_INITIAL_ADMIN: bad })).toThrow(/KONJIR_INITIAL_ADMIN is a GitHub username/);
  }
  expect(trustProxyFromEnv({})).toBe(false);
  expect(trustProxyFromEnv({ KONJIR_TRUST_PROXY: 'off' })).toBe(false);
  expect(trustProxyFromEnv({ KONJIR_TRUST_PROXY: ' ON ' })).toBe(true);
  expect(() => trustProxyFromEnv({ KONJIR_TRUST_PROXY: 'yes' })).toThrow('KONJIR_TRUST_PROXY is on or off');
});

test('the initial admin is made a Konjir admin on signing in while konnect has none, matched by login in any case, recorded as konnect\'s own; someone else signing in first is not', async () => {
  const konnect = await openKonnect();
  const { signIn } = await serve(konnect, 'Ann');
  await signIn({ subject: '22', login: 'bob' });
  expect(await konnect.isAdmin('bob')).toBe(false);
  expect(await konnect.admins()).toStrictEqual([]);

  await signIn({ subject: '11', login: 'ann' });
  expect(await konnect.isAdmin('ann')).toBe(true);
  expect(await konnect.admins()).toMatchObject([{ actor: 'ann', granted_by: 'system', archived: false, signs_in: true }]);
  const audit = (await konnect.db.query<{ action: string; subject: string; done_by: string; detail: unknown }>(
    `select action, subject, done_by, detail from audit_event where action = 'admin.granted'`)).rows;
  expect(audit).toStrictEqual([{ action: 'admin.granted', subject: 'ann', done_by: 'system', detail: { initial_admin: true } }]);

  // Signing in again changes nothing.
  await signIn({ subject: '11', login: 'ann' });
  expect((await konnect.admins()).map((a) => a.actor)).toStrictEqual(['ann']);
});

test('once konnect has an admin, the initial admin\'s login gains nothing, as when it changes hands on GitHub', async () => {
  const konnect = await openKonnect();
  const { actor: zed } = await konnect.signInWith({ provider: 'stub', subject: '9', login: 'zed' });
  await konnect.makeAdmin(zed, { by: 'admin' });
  const { signIn } = await serve(konnect, 'ann');
  await signIn({ subject: '11', login: 'ann' });
  expect(await konnect.isAdmin('ann')).toBe(false);
  expect((await konnect.admins()).map((a) => a.actor)).toStrictEqual(['zed']);
});

test('without the setting no one is made an admin by signing in', async () => {
  const konnect = await openKonnect();
  const { signIn } = await serve(konnect, null);
  await signIn({ subject: '11', login: 'ann' });
  expect(await konnect.admins()).toStrictEqual([]);
});

test('a client\'s address: behind a load balancer it trusts (trustProxy), the last X-Forwarded-For whatever the peer; otherwise only behind a proxy on loopback', () => {
  const req = (peer: string, xff?: string) => ({ socket: { remoteAddress: peer }, headers: xff ? { 'x-forwarded-for': xff } : {} }) as unknown as Request;
  const publicHost = 'team.example.com';
  expect(clientAddress(req('10.0.1.7', '198.51.100.1, 203.0.113.5'), { publicHost, trustProxy: true })).toBe('ip:203.0.113.5');
  expect(clientAddress(req('10.0.1.7', '203.0.113.5'), { publicHost })).toBe('ip:10.0.1.7');
  expect(clientAddress(req('127.0.0.1', '203.0.113.5'), { publicHost })).toBe('ip:203.0.113.5');
  expect(clientAddress(req('10.0.1.7', '203.0.113.5'), { trustProxy: true })).toBe('ip:10.0.1.7');
  expect(clientAddress(req('10.0.1.7'), { publicHost, trustProxy: true })).toBe('ip:10.0.1.7');
});

test('KONJIR_TRUST_PROXY needs a public host', async () => {
  const konnect = await openKonnect();
  await expect(startServer({ adminToken: null, konnect, webRoot: null, trustProxy: true })).rejects.toThrow(/KONJIR_TRUST_PROXY=on is for a server behind a load balancer/);
});
