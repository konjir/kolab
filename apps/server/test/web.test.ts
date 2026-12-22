// Signing in and out in a browser (W3.1, API8): a person's session, kept in an HttpOnly cookie, as
// konnect's app shares it; and the built pages the server serves at the root.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, jest, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, people, setup } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

async function serve(konnect: Konnect, opts: { webRoot?: string | null } = {}) {
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: opts.webRoot ?? null });
  closeAtEnd(server);
  return new URL(server.url).origin;
}

/** A page of konnect's signed in as `token`, with its cookie and origin. */
async function signIn(base: string, token: string) {
  const res = await fetch(`${base}/api/session`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ token }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.getSetCookie()[0];
  expect(cookie).toMatch(/^konjir_session=.+; Path=\/; HttpOnly; SameSite=Strict$/);   // a session cookie: no Max-Age
  const jar = cookie.split(';')[0];
  return { me: await res.json(), jar };
}

test('a person signs in with a session token; the admin token, a stranger, another host or origin are refused', async () => {
  const { konnect, aliceSession } = await setup();
  const base = await serve(konnect);
  const post = (body: unknown, headers: Record<string, string> = { origin: base }) => fetch(`${base}/api/session`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  expect((await post({ token: 'admin-token' })).status).toBe(401);
  expect((await post({ token: 'kjs_nope' })).status).toBe(401);
  expect((await post({ token: aliceSession }, { origin: 'http://evil.example' })).status).toBe(403);
  expect((await post({ token: aliceSession }, {})).status).toBe(403);   // no origin at all
  expect((await post({ token: aliceSession }, { origin: 'null' })).status).toBe(403);   // an opaque origin

  const { me, jar } = await signIn(base, aliceSession);
  expect(me).toMatchObject({ actor: 'alice', kind: 'person', team: 'test' });
  expect(me).not.toHaveProperty('layer');
  expect(me).not.toHaveProperty('role');
  // The token is never in a response body.
  expect(JSON.stringify(me)).not.toContain(aliceSession);

  // A request naming a host konnect doesn't serve is refused, as /mcp refuses it (DNS rebinding).
  const port = new URL(base).port;
  const status = await new Promise<number>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/api/session/present', headers: { host: `evil.example:${port}`, cookie: jar } }, (r) => { r.resume(); resolve(r.statusCode!); })
      .on('error', reject).end();
  });
  expect(status).toBe(403);

  // An agent's session is refused: the web interface is for people.
  await people(konnect, 'alice-pm', { owner: 'alice' });
  const agent = await konnect.openSession('alice-pm');
  expect((await post({ token: agent })).status).toBe(403);
  // …and signing out with one in the cookie clears the cookie but ends nothing.
  const agentOut = await fetch(`${base}/api/session`, { method: 'DELETE', headers: { origin: base, cookie: `konjir_session=${agent}` } });
  expect([agentOut.status, await konnect.sessionOpen(agent)]).toStrictEqual([204, true]);

  // Signing out ends the session itself, so the token is revoked everywhere, and clears the cookie.
  const out = await fetch(`${base}/api/session`, { method: 'DELETE', headers: { origin: base, cookie: jar } });
  expect(out.status).toBe(204);
  expect(out.headers.getSetCookie()[0]).toMatch(/^konjir_session=; .*Max-Age=0/);
  expect(await konnect.sessionOpen(aliceSession)).toBe(false);
});


test('a check that fails, the database away, is a server error and never signs the person out', async () => {
  const { konnect, aliceSession } = await setup();
  const base = await serve(konnect);
  const { jar } = await signIn(base, aliceSession);
  const whoami = () => fetch(`${base}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', origin: base, cookie: `${jar}; konjir_refresh=kjr_x` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_whoami', arguments: {} } }),
  });
  const calls = {
    mcp: whoami,
    artifacts: () => fetch(`${base}/api/teams/test/artifacts`, { headers: { origin: base, cookie: jar } }),
    // A bearer token's own check, past the cookie's.
    artifactsBearer: () => fetch(`${base}/api/teams/test/artifacts`, { headers: { authorization: `Bearer ${aliceSession}` } }),
    fromUploadBearer: () => fetch(`${base}/api/teams/test/uploads/01ARZ3NDEKTSV4RRFFQ69G5FAV/artifact`, { method: 'POST', headers: { authorization: `Bearer ${aliceSession}`, 'content-type': 'application/json' }, body: '{}' }),
    uploadsBearer: () => fetch(`${base}/api/teams/test/uploads`, { headers: { authorization: `Bearer ${aliceSession}` } }),
  };
  const statuses = async () => Object.fromEntries(await Promise.all(Object.entries(calls).map(async ([k, f]) => {
    const r = await f();
    expect(r.headers.getSetCookie()).toStrictEqual([]);
    return [k, r.status];
  })));
  const well = await statuses();
  expect(Object.values(well)).not.toContain(401);
  const down = () => Promise.reject(new Error('password authentication failed for user "konnect"'));
  // The session's lookup fails; then its lookup finds it ended, and it is the refresh that fails.
  const live = jest.spyOn(konnect, 'liveSession').mockImplementation(down);
  expect(await statuses()).toStrictEqual({ mcp: 500, artifacts: 500, artifactsBearer: 500, fromUploadBearer: 500, uploadsBearer: 500 });
  live.mockResolvedValue(undefined);
  const refresh = jest.spyOn(konnect, 'refreshGrant').mockImplementation(down);
  expect((await whoami()).status).toBe(500);
  expect((await whoami()).status).toBe(500);
  expect(refresh).toHaveBeenCalledTimes(2);   // a failed refresh isn't kept for the next call
  // konnect's own refusal is still signed out.
  refresh.mockRestore();
  expect((await whoami()).status).toBe(401);
  live.mockRestore();
  expect(await statuses()).toStrictEqual(well);
});

test('behind the TLS proxy the cookie is __Host- prefixed: Secure, Path=/, no Domain', async () => {
  const { konnect, aliceSession } = await setup();
  // The server names its public host in its URL, so give it a port of our own to reach it on.
  const port = await new Promise<number>((resolve) => { const t = createServer().listen(0, '127.0.0.1', () => { const p = (t.address() as AddressInfo).port; t.close(() => resolve(p)); }); });
  closeAtEnd(await startServer({ adminToken: 'admin-token', konnect, port, webRoot: null, publicHost: 'team.example.com' }));
  const res = await new Promise<{ status: number; cookie: string }>((resolve, reject) => {
    const body = JSON.stringify({ token: aliceSession });
    const r = request({ host: '127.0.0.1', port, path: '/api/session', method: 'POST',
      headers: { host: 'team.example.com', origin: 'https://team.example.com', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
    (x) => { x.resume(); resolve({ status: x.statusCode!, cookie: String(x.headers['set-cookie']?.[0]) }); });
    r.on('error', reject);
    r.end(body);
  });
  expect(res.status).toBe(200);
  expect(res.cookie).toMatch(/^__Host-konjir_session=.+; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
});


test('whether a request carries a session is said without a 401, and without checking it', async () => {
  const { konnect, aliceSession } = await setup();
  const base = await serve(konnect);
  const present = async (cookie?: string) => (await fetch(`${base}/api/session/present`, { headers: { origin: base, ...(cookie ? { cookie } : {}) } })).json();
  expect(await present()).toStrictEqual({ present: false });
  const alice = await signIn(base, aliceSession);
  expect(await present(alice.jar)).toStrictEqual({ present: true });
  expect(await present('konjir_session=nonsense')).toStrictEqual({ present: true });
});


test('the server serves the built pages at the root, with their security headers, and never over its own routes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'konjir-web-'));
  roots.push(root);
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>konnect</title>');
  writeFileSync(join(root, 'assets', 'app-abc123.js'), 'console.log(1)');
  writeFileSync(join(root, 'assets', 'face-abc123.woff2'), 'wOF2');
  const { konnect } = await setup();
  const base = await serve(konnect, { webRoot: root });

  const page = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
  expect([page.status, await page.text()]).toStrictEqual([200, '<!doctype html><title>konnect</title>']);
  // Everything is konnect's own: fonts are files it serves (font-src 'self', no data:), which the
  // web build keeps so (apps/web/vite.config.ts fails a build that inlines one).
  expect(page.headers.get('content-security-policy')).toBe([
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
    "img-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
  ].join('; '));
  expect(page.headers.get('x-frame-options')).toBe('DENY');
  // A referrer for konnect alone: never no-referrer, under which a browser may send the page's own
  // changes with Origin: null, which /api refuses (apps/web/e2e/sign-in.spec.ts, in Chromium).
  expect(page.headers.get('referrer-policy')).toBe('same-origin');
  const deep = await fetch(`${base}/questions`, { headers: { accept: 'text/html' } });
  expect(await deep.text()).toContain('<title>konnect</title>');
  const asset = await fetch(`${base}/assets/app-abc123.js`);
  expect([asset.status, asset.headers.get('cache-control')]).toStrictEqual([200, 'public, max-age=31536000, immutable']);
  const font = await fetch(`${base}/assets/face-abc123.woff2`);
  expect([font.status, font.headers.get('content-type'), font.headers.get('content-security-policy')]).toStrictEqual([200, 'font/woff2', page.headers.get('content-security-policy')]);
  expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
  const api = await fetch(`${base}/api/nowhere`, { headers: { accept: 'text/html' } });
  expect([api.status, await api.text()]).toStrictEqual([404, expect.not.stringContaining('<title>')]);
  expect(await (await fetch(`${base}/healthz`)).text()).toBe('ok');

  const { konnect: other } = await setup();
  const unbuilt = await serve(other, { webRoot: null });
  const none = await fetch(`${unbuilt}/`, { headers: { accept: 'text/html' } });
  expect([none.status, await none.text()]).toStrictEqual([503, expect.stringContaining("npx nx run @konjir/browser-konnect:build")]);
});

