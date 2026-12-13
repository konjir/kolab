// One sign-in across a person's teams, over HTTP (migration 0068; Lee, 2026-12-12): konnect and
// Kolab's pages call /mcp with the person's web session cookie, naming the kolab each request
// works in (the konjir-kolab header). Kolab works there through a team session (Kolab.teamSession),
// refuses a kolab the person isn't a member of (403, readable by the page), and signing out ends
// them all. A bearer token (the CLI, an agent, an installed phone) is as before: the header is
// never read with one.
import { request } from 'node:http';
import { expect, test } from '@jest/globals';
import { APP_WEB_REDIRECT_URI } from '@konjir/engine';
import { appSignIn, closeAtEnd, openKolab } from '@konjir/engine/testing';
import { ADMIN_DOER } from '@konjir/types';
import { StubIdentity, startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect-pwa', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const by = { by: ADMIN_DOER };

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

/** A tool's structured result from an answer, JSON or a server-sent event. */
const result = (a: Answer) => {
  const text = a.body.startsWith('{') ? a.body : /^data: (.*)$/m.exec(a.body)![1]!;
  return (JSON.parse(text) as { result: { structuredContent: Record<string, unknown> } }).result.structuredContent;
};

/** Ann owns hub and is in ops (Ed's); Cy's lab she isn't in. konnect at konnect.konjir.localhost, Kolab at kolab.konjir.localhost. */
async function serve() {
  const kolab = await openKolab();
  for (const p of ['ann', 'cy', 'ed']) await kolab.signInWith({ provider: 'stub', subject: `s-${p}`, login: p });
  await kolab.makeOwnKolab('ann', 'hub', 'Hub');
  await kolab.makeOwnKolab('ed', 'ops', 'Ops');
  await kolab.makeOwnKolab('cy', 'lab', 'Lab');
  await kolab.grant('ops', 'ann', 'write', by);
  const server = await startServer({ port: 0, adminToken: 'admin-token', kolab, webRoot: null, konnectRoot: null, identity: new StubIdentity(), konnectHost: 'konnect.konjir.localhost' });
  closeAtEnd(server);
  const port = Number(new URL(server.url).port);
  const host = `kolab.konjir.localhost:${port}`;
  const konnect = `http://konnect.konjir.localhost:${port}`;
  // Ann's sign-in to Kolab's web pages, in hub: a grant of konjir-web, as its callback leaves one.
  const web = await appSignIn(kolab, 'ann', 'hub');
  await kolab.db.query(`update oauth_grant g set client_id = 'konjir-web' from session s where s.id = $1 and g.id = s.grant_id`, [web.session]);
  const cookie = `konjir_session=${encodeURIComponent(web.access)}`;
  const tool = (name: string, headers: Record<string, string>) => send(port, 'POST', '/mcp', {
    host, origin: konnect, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': name, ...headers,
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {}, _meta: META } }));
  return { kolab, port, host, konnect, web, cookie, tool };
}

test('one cookie works in each of the person\'s kolabs, named on each request; without one, where they signed in', async () => {
  const { tool, cookie, konnect } = await serve();
  const where = async (headers: Record<string, string>) => {
    const a = await tool('konjir_whoami', { cookie, ...headers });
    expect([a.status, a.headers['access-control-allow-origin']]).toStrictEqual([200, konnect]);
    const me = result(a);
    return [me.actor, me.kolab];
  };
  expect(await where({})).toStrictEqual(['ann', 'hub']);
  expect(await where({ 'konjir-kolab': 'ops' })).toStrictEqual(['ann', 'ops']);
  expect(await where({ 'konjir-kolab': 'hub' })).toStrictEqual(['ann', 'hub']);
  expect(await where({ 'konjir-kolab': 'ops' })).toStrictEqual(['ann', 'ops']);
  // The person's teams, from the one sign-in.
  const teams = result(await tool('konjir_list_my_teams', { cookie, 'konjir-kolab': 'ops' })) as { teams: { kolab: string; current: boolean }[] };
  expect(teams.teams.map((t) => [t.kolab, t.current])).toStrictEqual([['hub', false], ['ops', true]]);
});

test('a kolab the person isn\'t a member of is refused, 403, readable by konnect\'s page, the same whether it exists or not; the sign-in stays', async () => {
  const { tool, cookie, konnect } = await serve();
  for (const k of ['lab', 'nope']) {
    const a = await tool('konjir_whoami', { cookie, 'konjir-kolab': k });
    expect([a.status, a.headers['access-control-allow-origin'], a.headers['access-control-allow-credentials'], JSON.parse(a.body)])
      .toStrictEqual([403, konnect, 'true', { error: 'forbidden', message: `you aren't a member of a kolab ${k}` }]);
  }
  expect((await tool('konjir_whoami', { cookie, 'konjir-kolab': 'ops' })).status).toBe(200);
});

test('konnect\'s origin may send the header across origins', async () => {
  const { port, host, konnect } = await serve();
  const pre = await send(port, 'OPTIONS', '/mcp', { host, origin: konnect, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,konjir-kolab' });
  expect([pre.status, String(pre.headers['access-control-allow-headers']).split(', ').includes('konjir-kolab')]).toStrictEqual([204, true]);
});

test('a bearer token is as before: the header isn\'t read, so an app\'s sign-in, an agent\'s and a hand-issued token work where their session is', async () => {
  const { kolab, tool } = await serve();
  const phone = await appSignIn(kolab, 'ann', 'hub', { redirectUri: APP_WEB_REDIRECT_URI });
  const handIssued = await kolab.openSession('ann', 'product', { kolab: 'hub', ...by });
  for (const token of [phone.access, handIssued]) {
    for (const team of ['ops', 'lab']) {
      const a = await tool('konjir_whoami', { authorization: `Bearer ${token}`, 'konjir-kolab': team });
      expect([a.status, result(a).kolab]).toStrictEqual([200, 'hub']);
    }
  }
});

test('signing out ends the sign-in in every kolab: the old cookie opens none of them', async () => {
  const { port, host, konnect, tool, cookie } = await serve();
  expect((await tool('konjir_whoami', { cookie, 'konjir-kolab': 'ops' })).status).toBe(200);
  const out = await send(port, 'DELETE', '/api/session', { host, origin: konnect, cookie });
  expect(out.status).toBeLessThan(300);
  for (const team of ['ops', 'hub']) expect([team, (await tool('konjir_whoami', { cookie, 'konjir-kolab': team })).status]).toStrictEqual([team, 401]);
});
