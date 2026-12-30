// konnect on one host (docs/plans/konnect-pwa-self-hosting.md; Lee, 2026-12-13): the server's own
// routes and konnect's app answer on the same origin, konnect's app calls /mcp with the person's
// session cookie from that origin alone, and behind a TLS proxy that origin is the public host
// (KONJIR_PUBLIC_HOST), with no other host answered.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@jest/globals';
import { closeAtEnd, openKonnect, webSignIn } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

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
/** The CORS headers of an answer, each by its name. */
const cors = (a: Answer) => Object.fromEntries(Object.entries(a.headers).filter(([k]) => k.startsWith('access-control-')));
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

async function serve(extra: { publicHost?: string } = {}) {
  const konnect = await openKonnect();
  await konnect.signInWith({ provider: 'stub', subject: '11', login: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann', by: 'admin' });
  const app = build('konnect');
  const port = await freePort();
  const server = await startServer({ port, adminToken: 'admin-token', konnect, webRoot: app.root, identity: new StubIdentity(), ...extra });
  closeAtEnd(server);
  return { konnect, port, app };
}

test('one host serves konnect\'s app at its root, and the server\'s own routes beside it', async () => {
  const { konnect, port, app } = await serve();
  const host = `127.0.0.1:${port}`;
  // An upload's page ends in its file's name, and is the app's all the same; another name with an extension is a missing file.
  for (const path of ['/', '/hub', '/hub/c/channel/general?message=m42', '/sign-in', '/hub/uploads/01JF8Z3Q4R5S6T7V8W9X0Y1Z2A/shot%201.png']) {
    const a = await page(port, host, path);
    expect([path, a.status, a.body.includes('<title>konnect</title>'), a.headers['cache-control']]).toStrictEqual([path, 200, true, 'no-cache']);
    // The page's own start script runs, by its hash; nothing else inline does, and it connects to its own origin alone.
    expect(a.headers['content-security-policy']).toContain(`script-src 'self' 'sha256-${createHash('sha256').update(app.script).digest('base64')}'`);
    expect(a.headers['content-security-policy']).toContain("connect-src 'self';");
  }
  const file = await send(port, 'GET', '/_app/immutable/entry/start.js', { host });
  expect([file.status, file.body, file.headers['cache-control']]).toStrictEqual([200, '/* konnect */', 'public, max-age=31536000, immutable']);
  const version = await send(port, 'GET', '/_app/version.json', { host });
  expect([version.status, version.headers['cache-control']]).toStrictEqual([200, 'no-cache']);
  expect((await send(port, 'GET', '/_app/immutable/missing.js', { host })).status).toBe(404);
  expect((await page(port, host, '/hub/uploads/not-an-id/shot.png')).status).toBe(404);
  expect((await send(port, 'GET', '/healthz', { host })).body).toBe('ok');
  const meta = await send(port, 'GET', '/.well-known/oauth-authorization-server', { host });
  expect([meta.status, JSON.parse(meta.body).issuer]).toStrictEqual([200, `http://${host}`]);
  const { access } = await webSignIn(konnect, 'ann', 'hub');
  const got = await whoami(port, access, host);
  expect([got.status, got.body.includes('ann')]).toStrictEqual([200, true]);
  // No other host's name reaches it.
  expect((await whoami(port, access, `evil.example:${port}`)).status).toBe(403);
  // No other origin is answered with CORS: the app is on the server's own.
  for (const other of ['https://konnect.konjir.com', `http://konnect.localhost:${port}`, 'null']) {
    expect([other, (await preflight(port, host, other)).headers['access-control-allow-origin']]).toStrictEqual([other, undefined]);
  }
  // Nor on /api: another origin's request is refused, and its preflight gets no CORS header, the origins the old app's builds ran on among them.
  for (const other of ['https://konnect.konjir.com', 'http://localhost:8081']) {
    const r = await send(port, 'POST', '/api/session', { host, origin: other, 'content-type': 'application/json' }, JSON.stringify({ token: 'admin-token' }));
    expect([other, r.status, cors(r)]).toStrictEqual([other, 403, {}]);
    expect([other, cors(await send(port, 'OPTIONS', '/api/session', { host, origin: other, 'access-control-request-method': 'POST' }))]).toStrictEqual([other, {}]);
  }
  // Registering a client alone answers a page of any origin: the OAuth endpoints use no cookie.
  const reg = await send(port, 'POST', '/oauth/register', { host, origin: 'https://app.example', 'content-type': 'application/json' }, JSON.stringify({ client_name: 'An app', redirect_uris: ['https://app.example/cb'] }));
  expect([reg.status, reg.headers['access-control-allow-origin'], reg.headers['access-control-allow-credentials']]).toStrictEqual([201, '*', undefined]);
});

test('/mcp takes the person\'s web session cookie from the server\'s own origin, and from no other', async () => {
  const { konnect, port } = await serve();
  const host = `localhost:${port}`;
  const person = await konnect.openSession('ann', { team: 'hub', by: 'admin' });
  const cookie = `konjir_session=${encodeURIComponent(person)}`;
  const call = (headers: Record<string, string>) => send(port, 'POST', '/mcp', {
    host, cookie, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_whoami', ...headers,
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_whoami', arguments: {}, _meta: META } }));
  const own = `http://localhost:${port}`;
  const ok = await call({ origin: own });
  expect([ok.status, ok.headers['access-control-allow-origin'], ok.body.includes('ann')]).toStrictEqual([200, undefined, true]);
  // No origin, another origin, a form's content type: the cookie isn't read.
  expect((await call({})).status).toBe(401);
  expect((await call({ origin: `http://konnect.localhost:${port}` })).status).not.toBe(200);
  expect((await call({ origin: own, 'content-type': 'text/plain' })).status).not.toBe(200);
  // A bearer token wins over the cookie.
  expect((await call({ origin: own, authorization: 'Bearer nope' })).status).toBe(401);
  // A sign-in comes back only to the server's own pages.
  const start = (back: string) => send(port, 'GET', `/api/session/oauth/start?return=${encodeURIComponent(back)}`, { host });
  expect((await start(`${own}/hub`)).status).toBe(302);
  expect((await start(`http://konnect.localhost:${port}/hub`)).status).toBe(400);
  expect((await start('https://evil.example/')).status).toBe(400);
});

test('behind a TLS proxy the public host is the one host: its app, its metadata and /mcp answer there, and no other host is answered', async () => {
  const pub = 'konnect.example.com';
  const { konnect, port } = await serve({ publicHost: pub });
  expect((await page(port, pub, '/hub')).body.includes('<title>konnect</title>')).toBe(true);
  const meta = JSON.parse((await send(port, 'GET', '/.well-known/oauth-authorization-server', { host: pub })).body) as { issuer: string; token_endpoint: string };
  expect([meta.issuer, meta.token_endpoint]).toStrictEqual([`https://${pub}`, `https://${pub}/oauth/token`]);
  // /mcp without a token: a challenge naming the public host's metadata.
  expect(String((await whoami(port, 'nope', pub)).headers['www-authenticate'])).toContain(`resource_metadata="https://${pub}/.well-known/oauth-protected-resource/mcp"`);
  const { access } = await webSignIn(konnect, 'ann', 'hub');
  const got = await whoami(port, access, pub);
  expect([got.status, got.body.includes('ann')]).toStrictEqual([200, true]);
  // A host it was never given, an older name of the deployment say, is refused, token or not.
  expect((await whoami(port, access, 'old.example.com')).status).toBe(403);
});
