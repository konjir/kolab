// One sign-in across a person's teams, over HTTP (migration 0068; Lee, 2026-12-12): konnect and
// konnect's pages call /mcp with the person's web session cookie, naming the team each request
// works in (the konjir-kolab header). konnect works there through a team session (Konnect.teamSession),
// refuses a team the person isn't a member of (403, readable by the page), and signing out ends
// them all. A bearer token (the CLI, an agent) is as before: the header is never read with one.
import { request } from 'node:http';
import { expect, test } from '@jest/globals';
import { closeAtEnd, openKonnect, webSignIn } from '@konjir/engine/testing';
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

/** Ann owns hub and is in ops (Ed's); Cy's lab she isn't in. konnect's app on the server's own origin. */
async function serve() {
  const konnect = await openKonnect();
  for (const p of ['ann', 'cy', 'ed']) await konnect.signInWith({ provider: 'stub', subject: `s-${p}`, login: p });
  await konnect.makeOwnTeam('ann', 'hub', 'Hub');
  await konnect.makeOwnTeam('ed', 'ops', 'Ops');
  await konnect.makeOwnTeam('cy', 'lab', 'Lab');
  await konnect.grant('ops', 'ann', 'write', by);
  const server = await startServer({ port: 0, adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const port = Number(new URL(server.url).port);
  const host = `localhost:${port}`;
  const origin = `http://localhost:${port}`;
  // Ann's sign-in to konnect's web pages, in hub: a grant of konjir-web, as its callback leaves one.
  const web = await webSignIn(konnect, 'ann', 'hub');
  const cookie = `konjir_session=${encodeURIComponent(web.access)}`;
  const tool = (name: string, headers: Record<string, string>, args: Record<string, unknown> = {}) => send(port, 'POST', '/mcp', {
    host, origin, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': name, ...headers,
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: META } }));
  return { konnect, port, host, origin, web, cookie, tool };
}

test('one cookie works in each of the person\'s teams, named on each request; without one, where they signed in', async () => {
  const { tool, cookie } = await serve();
  const where = async (headers: Record<string, string>) => {
    const a = await tool('konjir_whoami', { cookie, ...headers });
    expect(a.status).toBe(200);
    const me = result(a);
    return [me.actor, me.team];
  };
  expect(await where({})).toStrictEqual(['ann', 'hub']);
  expect(await where({ 'konjir-team': 'ops' })).toStrictEqual(['ann', 'ops']);
  expect(await where({ 'konjir-team': 'hub' })).toStrictEqual(['ann', 'hub']);
  expect(await where({ 'konjir-kolab': 'ops' })).toStrictEqual(['ann', 'ops']);
  // The person's teams, from the one sign-in.
  const teams = result(await tool('konjir_list_my_teams', { cookie, 'konjir-kolab': 'ops' })) as { teams: { team: string; current: boolean }[] };
  expect(teams.teams.map((t) => [t.team, t.current])).toStrictEqual([['hub', false], ['ops', true]]);
});

test('konnect in a browser reads and sets notification prefs with the person\'s cookie, in the team they signed in to and another they belong to', async () => {
  const { tool, cookie } = await serve();
  for (const [team, headers] of [['hub', {}], ['ops', { 'konjir-team': 'ops' }]] as const) {
    const first = await tool('konjir_get_notification_prefs', { cookie, ...headers });
    expect([first.status, result(first)]).toStrictEqual([200, { team, kolab: team, level: 'mentions_and_dms', muted_channels: [], hide_preview: false, agents: {} }]);
    const set = await tool('konjir_set_notification_prefs', { cookie, ...headers }, { level: 'all', hide_preview: true });
    expect([set.status, result(set)]).toStrictEqual([200, { team, kolab: team, level: 'all', muted_channels: [], hide_preview: true, agents: {} }]);
    const again = await tool('konjir_get_notification_prefs', { cookie, ...headers });
    expect([again.status, result(again)]).toStrictEqual([200, { team, kolab: team, level: 'all', muted_channels: [], hide_preview: true, agents: {} }]);
  }
});

test('a team the person isn\'t a member of is refused, 403, readable by konnect\'s page, the same whether it exists or not; the sign-in stays', async () => {
  const { tool, cookie } = await serve();
  for (const k of ['lab', 'nope']) {
    const a = await tool('konjir_whoami', { cookie, 'konjir-team': k });
    expect([a.status, JSON.parse(a.body)]).toStrictEqual([403, { error: 'forbidden', message: `you aren't a member of a team ${k}` }]);
  }
  expect((await tool('konjir_whoami', { cookie, 'konjir-kolab': 'ops' })).status).toBe(200);
});

test('the header\'s old name, konjir-kolab, is read as konjir-team, which wins when both are sent', async () => {
  const { tool, cookie } = await serve();
  const where = async (headers: Record<string, string>) => result(await tool('konjir_whoami', { cookie, ...headers })).team;
  expect(await where({ 'konjir-kolab': 'ops' })).toBe('ops');
  expect(await where({ 'konjir-team': 'ops', 'konjir-kolab': 'hub' })).toBe('ops');
});

test('a bearer token is as before: the header isn\'t read, so a sign-in\'s token and a hand-issued one work where their session is, the web session\'s own sent as a bearer too', async () => {
  const { konnect, tool, web } = await serve();
  const handIssued = await konnect.openSession('ann', { team: 'hub', ...by });
  for (const token of [web.access, handIssued]) {
    for (const team of ['ops', 'lab']) {
      const a = await tool('konjir_whoami', { authorization: `Bearer ${token}`, 'konjir-kolab': team });
      expect([a.status, result(a).team]).toStrictEqual([200, 'hub']);
    }
  }
});

test('signing out ends the sign-in in every team: the old cookie opens none of them', async () => {
  const { port, host, origin, tool, cookie } = await serve();
  expect((await tool('konjir_whoami', { cookie, 'konjir-kolab': 'ops' })).status).toBe(200);
  const out = await send(port, 'DELETE', '/api/session', { host, origin, cookie });
  expect(out.status).toBeLessThan(300);
  for (const team of ['ops', 'hub']) expect([team, (await tool('konjir_whoami', { cookie, 'konjir-kolab': team })).status]).toStrictEqual([team, 401]);
});

test('konnect in a browser answers an invitation with the person\'s cookie: accepted, the team is theirs; declined, it is gone', async () => {
  const { konnect, port, host, origin, cookie } = await serve();
  const lookup = { provider: 'stub', find: async (login: string) => ({ subject: `s-${login}`, login, person: true }) };
  await konnect.makeOwnTeam('cy', 'lab-2', 'Lab 2');
  const cy = await konnect.openSession('cy', { team: 'lab', ...by });
  await konnect.inviteAccounts(cy, ['ann'], lookup);
  await konnect.endSession(cy);
  await konnect.inviteAccounts(await konnect.openSession('cy', { team: 'lab-2', ...by }), ['ann'], lookup);
  const call = (name: string, args: Record<string, string>) => send(port, 'POST', '/mcp', {
    host, origin, cookie, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': name,
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: META } }));
  expect(result(await call('konjir_accept_invitation', { team: 'lab' }))).toMatchObject({ team: 'lab' });
  expect(result(await call('konjir_decline_invitation', { team: 'lab-2' }))).toStrictEqual({ declined: true });
  expect(await konnect.access('ann', 'lab')).toMatchObject({ level: 'read' });
  expect(await konnect.access('ann', 'lab-2')).toMatchObject({ level: null });
});

test('konnect in a browser makes a team and deletes the person\'s account with their cookie alone, through a team session (a team other than the one they signed in to); another origin\'s request with the cookie is refused', async () => {
  const { konnect, port, host, origin, cookie } = await serve();
  const call = (name: string, args: Record<string, string>, team: string) => send(port, 'POST', '/mcp', {
    host, origin, cookie, 'konjir-team': team, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': name,
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: META } }));
  // From ops, a team session of the sign-in: the request names a team other than the one she signed in to.
  expect(result(await call('konjir_make_team', { name: 'annex' }, 'ops'))).toMatchObject({ team: 'annex' });
  expect(await konnect.access('ann', 'annex')).toMatchObject({ level: 'admin' });
  // Another origin's page is not konnect's: the cookie alone does nothing there.
  const elsewhere = await send(port, 'POST', '/mcp', {
    host, origin: 'https://elsewhere.example', cookie, 'konjir-team': 'ops', 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_delete_my_account',
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_delete_my_account', arguments: { account: 'ann' }, _meta: META } }));
  expect(elsewhere.status).toBe(403);
  expect((await call('konjir_whoami', {}, 'ops')).status).toBe(200);
  // The account goes, from ops again; the cookie then opens nothing.
  expect(result(await call('konjir_delete_my_account', { account: 'ann' }, 'ops'))).toMatchObject({ deleted: 'ann', left: ['ops'], erased: ['annex', 'hub'] });
  for (const team of ['ops', 'hub']) expect([team, (await call('konjir_whoami', {}, team)).status]).toStrictEqual([team, 401]);
});
