// The redirect of konnect's Expo app in a browser (APP_WEB_REDIRECT_URI), which stays until the
// plan's step 7.3: its sign-in is the app's own, as the phone's is, and no other origin is answered
// with CORS, now that konnect's own app is on the server's origin.
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@jest/globals';
import { APP_WEB_DEV_ORIGIN, APP_WEB_DEV_REDIRECT_URI, APP_WEB_ORIGIN, APP_WEB_REDIRECT_URI } from '@konjir/engine';
import { appSignIn, closeAtEnd, openKonnect } from '@konjir/engine/testing';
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
  const konnect = await openKonnect({ appDevSchemes });
  await konnect.signInWith({ provider: 'stub', subject: '11', login: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann', ...by });
  return konnect;
}

test('the browser\'s sign-in is the app\'s own: it lists and makes teams, as a phone\'s does, and a client that mixes its redirect with another\'s doesn\'t', async () => {
  const konnect = await team(false);
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const { access } = await appSignIn(konnect, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });
  expect((await konnect.myTeams(access)).teams.map((t) => t.team)).toStrictEqual(['hub']);

  // Registration over HTTP takes it, and any page may ask (the OAuth endpoints use no cookie).
  const base = new URL(server.url).origin;
  const reg = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json', origin: APP_WEB_ORIGIN }, body: JSON.stringify({ client_name: 'konnect', redirect_uris: [APP_WEB_REDIRECT_URI] }) });
  expect([reg.status, reg.headers.get('access-control-allow-origin'), reg.headers.get('access-control-allow-credentials')]).toStrictEqual([201, '*', null]);

  // A client that registers the app's redirect beside another's isn't the app: its sign-in is refused.
  const mixed = (await konnect.registerClient({ name: 'konnect', redirectUris: [APP_WEB_REDIRECT_URI, 'https://app.example/cb'] })).id;
  await expect(appSignIn(konnect, 'ann', 'hub', { client: mixed, redirectUri: APP_WEB_REDIRECT_URI })).rejects.toThrow(/receives its answer elsewhere/);
});

test('no other origin is let in: /api refuses one, and nothing answers it with CORS', async () => {
  const konnect = await team(true);
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const port = Number(new URL(server.url).port);
  for (const origin of [APP_WEB_ORIGIN, APP_WEB_DEV_ORIGIN]) {
    const r = await send(port, 'POST', '/api/session', { origin, 'content-type': 'application/json' }, JSON.stringify({ token: 'admin-token' }));
    expect([origin, r.status, cors(r)]).toStrictEqual([origin, 403, {}]);
    const p = await send(port, 'OPTIONS', '/api/session', { origin, 'access-control-request-method': 'POST' });
    expect([origin, cors(p)]).toStrictEqual([origin, {}]);
  }
});
