// konnect and Kolab's web app from one server, chosen by the request's host
// (docs/plans/konnect-pwa-self-hosting.md, part 1; prototype item 3): konnect's host is konnect's
// alone, Kolab's keeps the server's own routes beside its pages, and konnect's origin may call /mcp.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@jest/globals';
import { APP_WEB_REDIRECT_URI } from '@konjir/engine';
import { appSignIn, closeAtEnd, openKolab } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';
import { konnectHostFromEnv, isKonnectOrigin, pairedKolabHost } from '../src/web/hosts.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect-pwa', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };

interface Answer { status: number; headers: Record<string, string | string[] | undefined>; body: string }

function send(port: number, method: string, path: string, headers: Record<string, string>, body?: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path, method, headers: { ...headers, ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }) } }, (x) => {
      let text = '';
      x.setEncoding('utf8');
      x.on('data', (c: string) => { text += c; });
      x.on('end', () => resolve({ status: x.statusCode!, headers: x.headers, body: text }));
    });
    r.on('error', reject);
    r.end(body);
  });
}
const page = (port: number, host: string, path: string) => send(port, 'GET', path, { host, accept: 'text/html' });
const whoami = (port: number, token: string, host: string, origin?: string) => send(port, 'POST', '/mcp', {
  host, authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_whoami',
  ...(origin ? { origin } : {}),
}, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_whoami', arguments: {}, _meta: META } }));
const preflight = (port: number, host: string, origin: string) => send(port, 'OPTIONS', '/mcp', { host, origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' });

/** A build as SvelteKit's adapter-static writes one: index.html with its inline start script, hashed files, version.json. */
function build(name: string): { root: string; script: string } {
  const root = mkdtempSync(join(tmpdir(), `konjir-${name}-`));
  const script = `\n__sveltekit_${name} = { base: "" }; import("/_app/immutable/entry/start.js");\n`;
  mkdirSync(join(root, '_app', 'immutable', 'entry'), { recursive: true });
  writeFileSync(join(root, 'index.html'), `<!doctype html><title>${name}</title><div><script>${script}</script></div>`);
  writeFileSync(join(root, '_app', 'immutable', 'entry', 'start.js'), `/* ${name} */`);
  writeFileSync(join(root, '_app', 'version.json'), '{"version":"1"}');
  return { root, script };
}

const freePort = () => new Promise<number>((resolve) => { const t = createServer().listen(0, '127.0.0.1', () => { const p = (t.address() as AddressInfo).port; t.close(() => resolve(p)); }); });

async function serve(extra: { publicHost?: string; konnectHost?: string | null } = {}) {
  const kolab = await openKolab();
  await kolab.signInWith({ provider: 'stub', subject: '11', login: 'ann' });
  await kolab.createKolab('hub', { owner: 'ann', by: 'admin' });
  const konnect = build('konnect');
  const web = build('kolab');
  const port = await freePort();
  const server = await startServer({ port, adminToken: 'admin-token', kolab, webRoot: web.root, konnectRoot: konnect.root, identity: new StubIdentity(), konnectHost: 'konnect.localhost', ...extra });
  closeAtEnd(server);
  return { kolab, port, konnect, web };
}

test('konnect\'s host answers with konnect alone: its pages, its files, and nothing of the server\'s', async () => {
  const { port, konnect } = await serve();
  const host = `konnect.localhost:${port}`;
  for (const path of ['/', '/hub', '/hub/c/channel/general?message=m42', '/sign-in']) {
    const a = await page(port, host, path);
    expect([path, a.status, a.body.includes('<title>konnect</title>'), a.headers['cache-control']]).toStrictEqual([path, 200, true, 'no-cache']);
    // The page's own start script runs, by its hash; nothing else inline does.
    expect(a.headers['content-security-policy']).toContain(`script-src 'self' 'sha256-${createHash('sha256').update(konnect.script).digest('base64')}'`);
    // It may call Kolab, at the paired host on the page's own port, and nothing else but its own origin.
    expect(a.headers['content-security-policy']).toContain(`connect-src 'self' http://kolab.localhost:${port};`);
  }
  // Paths the server answers on its own host are konnect's pages here, or nothing.
  for (const path of ['/mcp', '/api/me', '/healthz', '/oauth/authorize', '/.well-known/oauth-authorization-server']) {
    const a = await page(port, host, path);
    expect([path, a.status, a.body.includes('<title>konnect</title>')]).toStrictEqual([path, 200, true]);
    const json = await send(port, 'GET', path, { host, accept: 'application/json' });
    expect([path, json.status]).toStrictEqual([path, 404]);
  }
  expect((await whoami(port, 'nope', host)).status).toBe(404);
  const file = await send(port, 'GET', '/_app/immutable/entry/start.js', { host });
  expect([file.status, file.body, file.headers['cache-control']]).toStrictEqual([200, '/* konnect */', 'public, max-age=31536000, immutable']);
  const version = await send(port, 'GET', '/_app/version.json', { host });
  expect([version.status, version.headers['cache-control']]).toStrictEqual([200, 'no-cache']);
  expect((await send(port, 'GET', '/_app/immutable/missing.js', { host })).status).toBe(404);
});

test('Kolab\'s host keeps /mcp, /api, /oauth, /healthz and /.well-known, and serves its own pages beside them', async () => {
  const { kolab, port } = await serve();
  for (const host of [`kolab.localhost:${port}`, `127.0.0.1:${port}`]) {
    for (const path of ['/', '/people', '/invitations']) {
      const a = await page(port, host, path);
      expect([host, path, a.status, a.body.includes('<title>kolab</title>')]).toStrictEqual([host, path, 200, true]);
    }
    expect((await send(port, 'GET', '/healthz', { host })).status).toBe(200);
    const meta = await send(port, 'GET', '/.well-known/oauth-authorization-server', { host });
    expect([meta.status, meta.body.startsWith('{')]).toStrictEqual([200, true]);
    const me = await send(port, 'GET', '/api/me', { host, accept: 'application/json' });
    expect(me.body.startsWith('{')).toBe(true);
  }
  // /mcp answers on kolab.localhost, as on loopback's own names.
  const { access } = await appSignIn(kolab, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });
  const got = await whoami(port, access, `kolab.localhost:${port}`);
  expect([got.status, got.body.includes('ann')]).toStrictEqual([200, true]);
  // No other host's name reaches it.
  expect((await whoami(port, access, `evil.example:${port}`)).status).toBe(403);
});

test('konnect\'s origin, from KONJIR_KONNECT_HOST, may call /mcp across origins, with credentials (its session cookie, prototype item 8); no look-alike may', async () => {
  const { kolab, port } = await serve();
  const host = `kolab.localhost:${port}`;
  const origin = `http://konnect.localhost:${port}`;
  const pre = await preflight(port, host, origin);
  expect([pre.status, pre.headers['access-control-allow-origin'], pre.headers['access-control-allow-credentials']]).toStrictEqual([204, origin, 'true']);
  const { access } = await appSignIn(kolab, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });
  const got = await whoami(port, access, host, origin);
  expect([got.status, got.headers['access-control-allow-origin'], got.body.includes('ann')]).toStrictEqual([200, origin, true]);
  for (const other of [`http://konnect.localhost.evil.example:${port}`, `http://xkonnect.localhost:${port}`, `http://kolab.localhost:${port}`, 'null', `http://konnect.localhost:${port}/`]) {
    expect([other, (await preflight(port, host, other)).headers['access-control-allow-origin']]).toStrictEqual([other, undefined]);
  }
});

test('/mcp takes the person\'s web session cookie from konnect\'s origin and Kolab\'s own, and from no other (prototype item 8)', async () => {
  const { kolab, port } = await serve({ konnectHost: 'konnect.konjir.localhost' });
  const host = `kolab.konjir.localhost:${port}`;
  const person = await kolab.openSession('ann', 'product', { kolab: 'hub', by: 'admin' });
  const cookie = `konjir_session=${encodeURIComponent(person)}`;
  const call = (headers: Record<string, string>) => send(port, 'POST', '/mcp', {
    host, cookie, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_whoami', ...headers,
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_whoami', arguments: {}, _meta: META } }));
  const konnect = `http://konnect.konjir.localhost:${port}`;
  const own = `http://kolab.konjir.localhost:${port}`;
  const ok = await call({ origin: konnect });
  expect([ok.status, ok.headers['access-control-allow-credentials'], ok.body.includes('ann')]).toStrictEqual([200, 'true', true]);
  expect([(await call({ origin: own })).status]).toStrictEqual([200]);
  // No origin, a look-alike, a form's content type: the cookie isn't read.
  expect((await call({})).status).toBe(401);
  expect((await call({ origin: `http://evil.konjir.localhost:${port}` })).status).not.toBe(200);
  expect((await call({ origin: konnect, 'content-type': 'text/plain' })).status).not.toBe(200);
  // A bearer token wins over the cookie.
  expect((await call({ origin: konnect, authorization: 'Bearer nope' })).status).toBe(401);
  // konnect's page is told where Kolab is, and may connect there alone.
  const p = await send(port, 'GET', '/', { host: `konnect.konjir.localhost:${port}`, accept: 'text/html' });
  expect(p.headers['content-security-policy']).toContain(`connect-src 'self' ${own}`);
  // A sign-in comes back only to konnect's pages or Kolab's own.
  const start = (back: string) => send(port, 'GET', `/api/session/oauth/start?return=${encodeURIComponent(back)}`, { host });
  expect((await start(`${konnect}/hub`)).status).toBe(302);
  expect((await start('https://evil.example/')).status).toBe(400);
});

test('behind a public host, konnect\'s origin is exactly https://<KONJIR_KONNECT_HOST>', async () => {
  const { port } = await serve({ publicHost: 'kolab.konjir.com', konnectHost: 'konnect.konjir.com' });
  const pre = await preflight(port, 'kolab.konjir.com', 'https://konnect.konjir.com');
  expect([pre.status, pre.headers['access-control-allow-origin']]).toStrictEqual([204, 'https://konnect.konjir.com']);
  for (const other of ['http://konnect.konjir.com', 'https://konnect.konjir.com:8443', 'https://konnect.localhost']) {
    expect([other, (await preflight(port, 'kolab.konjir.com', other)).headers['access-control-allow-origin']]).toStrictEqual([other, undefined]);
  }
  const a = await page(port, 'konnect.konjir.com', '/hub');
  expect(a.body.includes('<title>konnect</title>')).toBe(true);
  expect(a.headers['content-security-policy']).toContain("connect-src 'self' https://kolab.konjir.com;");
  const b = await page(port, 'kolab.konjir.com', '/people');
  expect(b.body.includes('<title>kolab</title>')).toBe(true);
  // kolab.localhost is only a local Kolab's.
  expect((await send(port, 'GET', '/api/me', { host: 'kolab.localhost', accept: 'application/json' })).status).toBe(403);
});

test('without a konnect host, no host serves konnect', async () => {
  const { port } = await serve({ konnectHost: null });
  const a = await page(port, 'konnect.localhost', '/hub');
  expect(a.body.includes('<title>kolab</title>')).toBe(true);
});

test('KONJIR_KONNECT_HOST is a host name; kolab.<rest> is its local pair', () => {
  expect(konnectHostFromEnv({ KONJIR_KONNECT_HOST: ' Konnect.Konjir.com ' })).toBe('konnect.konjir.com');
  expect(konnectHostFromEnv({})).toBeUndefined();
  for (const bad of ['https://konnect.konjir.com', 'konnect.konjir.com:443', 'konnect', 'konnect.konjir.com/x']) {
    expect(() => konnectHostFromEnv({ KONJIR_KONNECT_HOST: bad })).toThrow('KONJIR_KONNECT_HOST is a host name');
  }
  expect(pairedKolabHost('konnect.localhost')).toBe('kolab.localhost');
  expect(pairedKolabHost('chat.example.com')).toBeUndefined();
  expect(isKonnectOrigin('http://konnect.localhost:5173', 'konnect.localhost', true)).toBe(true);
  expect(isKonnectOrigin('http://konnect.localhost:5173', 'konnect.localhost', false)).toBe(false);
});
