// konnect on one host (docs/plans/konnect-pwa-self-hosting.md; Lee, 2026-12-13): the server's own
// routes and konnect's app answer on the same origin, konnect's app calls /mcp with the person's
// session cookie from that origin alone, and a legacy host (KONJIR_LEGACY_HOSTS) answers installed
// clients and sends everything else to the public host.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@jest/globals';
import { FolderStore } from '@konjir/blob-store';
import { APP_WEB_REDIRECT_URI } from '@konjir/engine';
import { appSignIn, closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';
import { legacyHostsFromEnv } from '../src/web/hosts.js';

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

async function serve(extra: { publicHost?: string; legacyHosts?: string[]; artifactStore?: FolderStore } = {}) {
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
  const { access } = await appSignIn(konnect, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });
  const got = await whoami(port, access, host);
  expect([got.status, got.body.includes('ann')]).toStrictEqual([200, true]);
  // No other host's name reaches it.
  expect((await whoami(port, access, `evil.example:${port}`)).status).toBe(403);
  // No other origin is answered with CORS: the app is on the server's own.
  for (const other of ['https://konnect.konjir.com', `http://konnect.localhost:${port}`, 'null']) {
    expect([other, (await preflight(port, host, other)).headers['access-control-allow-origin']]).toStrictEqual([other, undefined]);
  }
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

test('a legacy host answers what installed clients call, as itself, and sends everything else to the public host', async () => {
  const { konnect, port } = await serve({ publicHost: 'konnect.konjir.com', legacyHosts: ['kolab.konjir.com'], artifactStore: new FolderStore(mkdtempSync(join(tmpdir(), 'one-host-store-'))) });
  const legacy = 'kolab.konjir.com';
  for (const path of ['/', '/hub', '/oauth/authorize?client_id=x&resource=https%3A%2F%2Fkolab.konjir.com%2Fmcp', '/api/session/present', '/oauth/callback/github?code=c']) {
    const a = await page(port, legacy, path);
    expect([path, a.status, a.headers.location]).toStrictEqual([path, 308, `https://konnect.konjir.com${path}`]);
  }
  expect((await send(port, 'GET', '/healthz', { host: legacy })).body).toBe('ok');
  const meta = JSON.parse((await send(port, 'GET', '/.well-known/oauth-authorization-server', { host: legacy })).body) as { issuer: string; token_endpoint: string };
  expect([meta.issuer, meta.token_endpoint]).toStrictEqual(['https://kolab.konjir.com', 'https://kolab.konjir.com/oauth/token']);
  const resource = JSON.parse((await send(port, 'GET', '/.well-known/oauth-protected-resource/mcp', { host: legacy })).body) as { resource: string };
  expect(resource.resource).toBe('https://kolab.konjir.com/mcp');
  // /mcp without a token: a challenge naming this host's metadata; on the public host, its own.
  const challenge = (h: string) => whoami(port, 'nope', h).then((a) => String(a.headers['www-authenticate']));
  expect(await challenge(legacy)).toContain('resource_metadata="https://kolab.konjir.com/.well-known/oauth-protected-resource/mcp"');
  expect(await challenge('konnect.konjir.com')).toContain('resource_metadata="https://konnect.konjir.com/.well-known/oauth-protected-resource/mcp"');
  const { access } = await appSignIn(konnect, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });
  for (const h of [legacy, 'konnect.konjir.com']) {
    const got = await whoami(port, access, h);
    expect([h, got.status, got.body.includes('ann')]).toStrictEqual([h, 200, true]);
  }
  // Artifacts' and uploads' routes, asked with a token as an installed CLI asks: answered on the
  // legacy host itself, since a redirect would drop the token. Without one, redirected as a page is.
  const up = await send(port, 'POST', '/api/teams/hub/uploads', { host: legacy, authorization: `Bearer ${access}`, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#general'), 'konnect-file-name': 'a.txt' }, 'hello');
  expect(up.status).toBe(201);
  const id = (JSON.parse(up.body) as { id: string }).id;
  expect((await send(port, 'GET', `/api/teams/hub/uploads/${id}`, { host: legacy, authorization: `Bearer ${access}` })).body).toBe('hello');
  expect((await send(port, 'GET', '/api/teams/hub/artifacts', { host: legacy, authorization: `Bearer ${access}` })).status).toBe(200);
  const cookie = await send(port, 'GET', `/api/teams/hub/uploads/${id}`, { host: legacy, cookie: 'kj_session=x' });
  expect([cookie.status, cookie.headers.location]).toStrictEqual([308, `https://konnect.konjir.com/api/teams/hub/uploads/${id}`]);
  // The public host serves the app; another host nothing.
  expect((await page(port, 'konnect.konjir.com', '/hub')).body.includes('<title>konnect</title>')).toBe(true);
  expect((await whoami(port, access, 'other.konjir.com')).status).toBe(403);
});

test('KONJIR_LEGACY_HOSTS: host names, comma-separated, only beside a public host that isn\'t one of them', async () => {
  expect(legacyHostsFromEnv({ KONJIR_LEGACY_HOSTS: ' Kolab.Konjir.com , old.example.org,kolab.konjir.com' })).toStrictEqual(['kolab.konjir.com', 'old.example.org']);
  expect(legacyHostsFromEnv({})).toStrictEqual([]);
  for (const bad of ['https://kolab.konjir.com', 'kolab.konjir.com:443', 'kolab', 'kolab.konjir.com/x']) {
    expect(() => legacyHostsFromEnv({ KONJIR_LEGACY_HOSTS: bad })).toThrow('KONJIR_LEGACY_HOSTS names host names');
  }
  const konnect = await openKonnect();
  await expect(startServer({ adminToken: null, konnect, webRoot: null, legacyHosts: ['kolab.konjir.com'] })).rejects.toThrow('KONJIR_LEGACY_HOSTS is for a server on a public host');
  await expect(startServer({ adminToken: null, konnect, webRoot: null, publicHost: 'konnect.konjir.com', legacyHosts: ['konnect.konjir.com'] })).rejects.toThrow('names the public host itself');
});
