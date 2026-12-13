// konnect's app in a browser (docs/plans/konnect-web.md): /mcp answers its one origin across
// origins, without credentials, and no look-alike; its sign-in is the app's own, as the phone's is;
// and nothing else of Kolab's opens to it.
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@jest/globals';
import { APP_WEB_DEV_ORIGIN, APP_WEB_DEV_REDIRECT_URI, APP_WEB_ORIGIN, APP_WEB_REDIRECT_URI } from '@konjir/engine';
import { appSignIn, closeAtEnd, openKolab } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect-app', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const by = { by: 'admin' } as const;

/** Origins that look like the app's and aren't. */
const LOOK_ALIKES = ['https://konnect.konjir.com.evil.example', 'http://konnect.konjir.com', 'https://konnect.konjir.com:443', 'https://konnect.konjir.com/', 'https://KONNECT.konjir.com',
  'https://xkonnect.konjir.com', 'https://konjir.com', 'https://www.konjir.com', 'https://evil.example', 'null', 'http://localhost:8082', 'http://127.0.0.1:8081', 'https://localhost:8081'];

interface Answer { status: number; headers: Record<string, string | string[] | undefined>; body: string }

/** One request, with exactly these headers: `host` too, which fetch won't send. */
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

const preflight = (port: number, origin: string, host?: string) => send(port, 'OPTIONS', '/mcp', {
  origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type,mcp-protocol-version,mcp-method,mcp-name', ...(host ? { host } : {}),
});

/** konjir_whoami, as the app's MCP client sends it from a page of `origin`. */
const whoami = (port: number, token: string, origin: string | undefined, host?: string) => send(port, 'POST', '/mcp', {
  authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_whoami',
  ...(origin === undefined ? {} : { origin }), ...(host ? { host } : {}),
}, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_whoami', arguments: {}, _meta: META } }));

/** The CORS headers of an answer, each by its name. */
const cors = (a: Answer) => Object.fromEntries(Object.entries(a.headers).filter(([k]) => k.startsWith('access-control-')));

const freePort = () => new Promise<number>((resolve) => { const t = createServer().listen(0, '127.0.0.1', () => { const p = (t.address() as AddressInfo).port; t.close(() => resolve(p)); }); });

async function team(appDevSchemes: boolean) {
  const kolab = await openKolab({ appDevSchemes });
  await kolab.signInWith({ provider: 'stub', subject: '11', login: 'ann' });
  await kolab.createKolab('hub', { owner: 'ann', ...by });
  return kolab;
}

test('/mcp answers konnect\'s app in a browser across origins: its one origin, its preflight, never credentials, and no look-alike', async () => {
  const kolab = await team(false);
  const server = await startServer({ adminToken: 'admin-token', kolab, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const port = Number(new URL(server.url).port);
  const { access } = await appSignIn(kolab, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });

  const pre = await preflight(port, APP_WEB_ORIGIN);
  expect([pre.status, cors(pre), pre.headers.vary]).toStrictEqual([204, {
    'access-control-allow-origin': APP_WEB_ORIGIN,
    'access-control-allow-methods': 'POST, GET, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, last-event-id, konjir-kolab',
    'access-control-expose-headers': 'mcp-protocol-version, mcp-session-id, www-authenticate',
    'access-control-max-age': '600',
  }, 'Origin']);

  const got = await whoami(port, access, APP_WEB_ORIGIN);
  expect([got.status, got.headers['access-control-allow-origin'], got.headers['access-control-allow-credentials'], got.headers.vary]).toStrictEqual([200, APP_WEB_ORIGIN, undefined, 'Origin']);
  expect(got.body).toContain('ann');
  // Without a token it is refused as anyone is, and the page may read why.
  const anon = await whoami(port, 'nope', APP_WEB_ORIGIN);
  expect([anon.status, anon.headers['access-control-allow-origin']]).toStrictEqual([401, APP_WEB_ORIGIN]);
  // A phone, which sends no origin, as before: no CORS headers at all.
  const phone = await whoami(port, access, undefined);
  expect([phone.status, cors(phone)]).toStrictEqual([200, {}]);

  // The development build's origin is the app's only where a Kolab allows development builds.
  for (const origin of [...LOOK_ALIKES, APP_WEB_DEV_ORIGIN]) {
    const p = await preflight(port, origin);
    expect([origin, cors(p)]).toStrictEqual([origin, {}]);
    const r = await whoami(port, access, origin);
    expect([origin, r.status, cors(r)]).toStrictEqual([origin, 403, {}]);
  }
});

test('a Kolab that allows development builds answers Expo\'s web server on this machine too, and still no look-alike', async () => {
  const kolab = await team(true);
  const server = await startServer({ adminToken: 'admin-token', kolab, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const port = Number(new URL(server.url).port);
  const { access } = await appSignIn(kolab, 'ann', 'hub', { redirectUri: APP_WEB_DEV_REDIRECT_URI });
  for (const origin of [APP_WEB_ORIGIN, APP_WEB_DEV_ORIGIN]) {
    const p = await preflight(port, origin);
    expect([origin, p.status, p.headers['access-control-allow-origin'], p.headers['access-control-allow-credentials']]).toStrictEqual([origin, 204, origin, undefined]);
    const r = await whoami(port, access, origin);
    expect([origin, r.status, r.headers['access-control-allow-origin'], r.headers['access-control-allow-credentials']]).toStrictEqual([origin, 200, origin, undefined]);
  }
  for (const origin of LOOK_ALIKES) {
    const r = await whoami(port, access, origin);
    expect([origin, r.status, cors(r)]).toStrictEqual([origin, 403, {}]);
  }
});

test('behind the TLS proxy too: the app\'s origin and Kolab\'s own, and no other', async () => {
  const kolab = await team(false);
  const port = await freePort();
  const host = 'kolab.example.com';
  closeAtEnd(await startServer({ adminToken: 'admin-token', kolab, port, webRoot: null, publicHost: host, identity: new StubIdentity() }));
  const { access } = await appSignIn(kolab, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });

  const pre = await preflight(port, APP_WEB_ORIGIN, host);
  expect([pre.status, pre.headers['access-control-allow-origin'], pre.headers['access-control-allow-credentials']]).toStrictEqual([204, APP_WEB_ORIGIN, undefined]);
  const got = await whoami(port, access, APP_WEB_ORIGIN, host);
  expect([got.status, got.headers['access-control-allow-origin'], got.headers['access-control-allow-credentials']]).toStrictEqual([200, APP_WEB_ORIGIN, undefined]);
  // Kolab's own origin, as before, with no CORS headers: it needs none.
  const own = await whoami(port, access, `https://${host}`, host);
  expect([own.status, cors(own)]).toStrictEqual([200, {}]);
  for (const origin of [...LOOK_ALIKES, APP_WEB_DEV_ORIGIN]) {
    const r = await whoami(port, access, origin, host);
    expect([origin, r.status, cors(r)]).toStrictEqual([origin, 403, {}]);
  }
});

test('the browser\'s sign-in is the app\'s own: it lists and makes teams, as a phone\'s does, and a client that mixes its redirect with another\'s doesn\'t', async () => {
  const kolab = await team(false);
  const server = await startServer({ adminToken: 'admin-token', kolab, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const { access } = await appSignIn(kolab, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });
  expect((await kolab.myTeams(access)).teams.map((t) => t.kolab)).toStrictEqual(['hub']);

  // Registration over HTTP takes it, and any page may ask (the OAuth endpoints use no cookie).
  const base = new URL(server.url).origin;
  const reg = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json', origin: APP_WEB_ORIGIN }, body: JSON.stringify({ client_name: 'konnect', redirect_uris: [APP_WEB_REDIRECT_URI] }) });
  expect([reg.status, reg.headers.get('access-control-allow-origin'), reg.headers.get('access-control-allow-credentials')]).toStrictEqual([201, '*', null]);

  // A client that registers the app's redirect beside another's isn't the app: its sign-in is refused.
  const mixed = (await kolab.registerClient({ name: 'konnect', redirectUris: [APP_WEB_REDIRECT_URI, 'https://app.example/cb'] })).id;
  await expect(appSignIn(kolab, 'ann', 'hub', { client: mixed, redirectUri: APP_WEB_REDIRECT_URI })).rejects.toThrow(/receives its answer elsewhere/);
});

test('nothing else of Kolab\'s opens to the app\'s origin: the web interface\'s API refuses it, and answers it no CORS', async () => {
  const kolab = await team(true);
  const server = await startServer({ adminToken: 'admin-token', kolab, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const port = Number(new URL(server.url).port);
  for (const origin of [APP_WEB_ORIGIN, APP_WEB_DEV_ORIGIN]) {
    const r = await send(port, 'POST', '/api/session', { origin, 'content-type': 'application/json' }, JSON.stringify({ token: 'admin-token' }));
    expect([origin, r.status, cors(r)]).toStrictEqual([origin, 403, {}]);
    const p = await send(port, 'OPTIONS', '/api/session', { origin, 'access-control-request-method': 'POST' });
    expect([origin, cors(p)]).toStrictEqual([origin, {}]);
  }
});
