// The statement budgets (docs/plans/konnect-streamline.md, 1.9): how many statements a request
// costs the database, counted over HTTP against a server on PGlite (statements), each a test that
// fails when its budget is passed. konjir_whoami does nothing but find its session (sessionInfo),
// so what it costs is what finding the session costs a request.
import { request } from 'node:http';
import { expect, test } from '@jest/globals';
import { closeAtEnd, openKonnect, statements, webSignIn } from '@konjir/engine/testing';
import { ADMIN_DOER } from '@konjir/types';
import { StubIdentity, startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect-pwa', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const by = { by: ADMIN_DOER };

/** At most this many statements, each budget's: what it cost before (1.9's "now") is in the comment beside it. */
const BUDGET = {
  /** A request's session, from the app's cookie, in another of the person's teams (14 before; 1.2's 3). */
  cookie: 4,
  /** The same, in the team the person signed in to (13 before). */
  cookieHome: 1,
  /** A request's session, from a sign-in's bearer token (5 before). */
  bearer: 1,
  /** The same, from a hand-issued token (3 before). */
  bearerHandIssued: 1,
  /** konjir_list_channel_messages, with a bearer token (6 before). */
  channelMessages: 4,
  /** An agent's answers, nothing unread (17 before). */
  answers: 12,
  /** konjir_list_my_agents_status, however many agents the person has (about 5, and 7 more for each agent, before). */
  myAgents: 11,
  /**
   * konjir_list_my_teams from the app's cookie, however many teams they are in (8 or so for each
   * team before): 8, and one to ask whether the person is a Konjir admin (makes_teams), which a
   * server that is by invitation asks each time.
   */
  myTeams: 9,
};

/** That `n` is within the budget `name`: a failure names the budget, and what it cost. */
const within = (name: keyof typeof BUDGET, n: number) => expect({ [name]: n }).toStrictEqual({ [name]: Math.min(n, BUDGET[name]) });

interface Answer { status: number; body: string }

function send(port: number, headers: Record<string, string>, body: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) } }, (x) => {
      let text = '';
      x.setEncoding('utf8');
      x.on('data', (c: string) => { text += c; });
      x.on('end', () => resolve({ status: x.statusCode!, body: text }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

const parsed = (a: Answer) => JSON.parse(a.body.startsWith('{') ? a.body : /^data: (.*)$/m.exec(a.body)![1]!) as { result?: { structuredContent?: Record<string, unknown>; isError?: boolean; contents?: { text: string }[] } };

/** Ann owns hub and is in ops (Ed's), with Bo, and Bo's agent bo-kj, in hub; #general has a few messages. */
async function serve() {
  const konnect = await openKonnect();
  for (const p of ['ann', 'bo', 'ed']) await konnect.signInWith({ provider: 'stub', subject: `s-${p}`, login: p });
  await konnect.makeOwnTeam('ann', 'hub', 'Hub');
  await konnect.makeOwnTeam('ed', 'ops', 'Ops');
  await konnect.grant('ops', 'ann', 'write', by);
  await konnect.grant('hub', 'bo', 'write', by);
  await konnect.addActor('bo-kj', { owner: 'bo', ...by });
  await konnect.grant('hub', 'bo-kj', 'write', by);
  const server = await startServer({ port: 0, adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const port = Number(new URL(server.url).port);
  const host = `localhost:${port}`;
  const origin = `http://localhost:${port}`;
  // Ann's sign-in to konnect in a browser, in hub: a grant of konjir-web, as its callback leaves one.
  const web = await webSignIn(konnect, 'ann', 'hub');
  const cookie = `konjir_session=${encodeURIComponent(web.access)}`;
  const bo = await konnect.openSession('bo', { team: 'hub', ...by });
  const boSignedIn = (await webSignIn(konnect, 'bo', 'hub')).access;
  const agent = await konnect.openSession('bo-kj', { team: 'hub', ...by });
  for (let i = 1; i <= 3; i++) await konnect.sendChannelMessage(bo, 'general', `message ${i}`);
  await konnect.readChannel(agent, 'general');
  const rpc = (method: string, params: Record<string, unknown>, headers: Record<string, string>) => send(port, {
    host, origin, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    'mcp-protocol-version': PROTOCOL, 'mcp-method': method, 'mcp-name': String(params.name ?? params.uri), ...headers,
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }));
  const tool = (name: string, args: Record<string, unknown>, headers: Record<string, string>) => rpc('tools/call', { name, arguments: args }, headers);
  return { konnect, cookie, bo, boSignedIn, agent, rpc, tool };
}

/** How many statements `call` ran, after it has run once, so nothing made the first time is counted; and that it answered. */
async function cost(call: () => Promise<Answer>): Promise<number> {
  const first = await call();
  expect(first.status).toBe(200);
  expect(parsed(first).result?.isError).toBeFalsy();
  let a!: Answer;
  const n = await statements(async () => { a = await call(); });
  expect(a.status).toBe(200);
  return n;
}

test('a request finds its session in at most the budget\'s statements, from the app\'s cookie and from a bearer token', async () => {
  const { cookie, bo, boSignedIn, tool } = await serve();
  within('cookie', await cost(() => tool('konjir_whoami', {}, { cookie, 'konjir-team': 'ops' })));
  within('cookieHome', await cost(() => tool('konjir_whoami', {}, { cookie, 'konjir-team': 'hub' })));
  within('bearer', await cost(() => tool('konjir_whoami', {}, { authorization: `Bearer ${boSignedIn}` })));
  within('bearerHandIssued', await cost(() => tool('konjir_whoami', {}, { authorization: `Bearer ${bo}` })));
});

test('konjir_list_channel_messages, with a bearer token, runs at most the budget\'s statements', async () => {
  const { bo, tool } = await serve();
  within('channelMessages', await cost(() => tool('konjir_list_channel_messages', { channel: 'general' }, { authorization: `Bearer ${bo}` })));
});

test('an agent\'s answers, with nothing unread, run at most the budget\'s statements', async () => {
  const { agent, rpc } = await serve();
  const uri = 'konjir://answers/hub/bo-kj';
  const n = await cost(() => rpc('resources/read', { uri }, { authorization: `Bearer ${agent}` }));
  const body = JSON.parse(parsed(await rpc('resources/read', { uri }, { authorization: `Bearer ${agent}` })).result!.contents![0]!.text) as { messages: { unread: number }; channels: unknown[] };
  expect([body.messages.unread, body.channels]).toStrictEqual([0, []]);
  within('answers', n);
});

test('a person\'s agents\' status and their teams each cost the same however many agents and teams they have', async () => {
  const { konnect, bo, cookie, tool } = await serve();
  const agents = () => cost(() => tool('konjir_list_my_agents_status', {}, { authorization: `Bearer ${bo}` }));
  // Counted as a server that is by invitation runs it (the tests' own is open to anyone, which spares it asking whether the person is a Konjir admin, for makes_teams).
  const teams = async () => {
    konnect.selfRegistration.open = false;
    try { return await cost(() => tool('konjir_list_my_teams', {}, { cookie, 'konjir-team': 'hub' })); } finally { konnect.selfRegistration.open = true; }
  };
  const [oneAgent, twoTeams] = [await agents(), await teams()];
  for (const n of [1, 2]) {   // a person makes at most 3 teams in 10 minutes, ops among Ed's
    await konnect.addActor(`bo-more${n}`, { owner: 'bo', ...by });
    await konnect.grant('hub', `bo-more${n}`, 'write', by);
    await konnect.makeOwnTeam('ed', `team${n}`, `Team ${n}`);
    await konnect.grant(`team${n}`, 'ann', 'write', by);
  }
  const [threeAgents, fourTeams] = [await agents(), await teams()];
  expect([threeAgents, fourTeams]).toStrictEqual([oneAgent, twoTeams]);
  within('myAgents', threeAgents);
  within('myTeams', fourTeams);
});

test('each of a person\'s teams has its own counts, whatever waits in the others', async () => {
  const { konnect, bo, cookie, tool } = await serve();
  const ed = await konnect.openSession('ed', { team: 'ops', ...by });
  await konnect.sendMessage(bo, 'ann', 'one in hub');
  for (let i = 1; i <= 2; i++) await konnect.sendMessage(ed, 'ann', `${i} in ops`);
  await konnect.sendChannelMessage(ed, 'general', 'ann, look', { mentions: ['ann'] });
  await konnect.makeOwnTeam('ed', 'quiet', 'Quiet');
  await konnect.grant('quiet', 'ann', 'write', by);
  const listed = parsed(await tool('konjir_list_my_teams', {}, { cookie, 'konjir-team': 'hub' })).result!.structuredContent!.teams as Record<string, unknown>[];
  // hub: a direct message and #general's three; ops: two and one, which mentions her.
  expect(listed.map((t) => [t.team, t.owner, t.current, t.unread, t.mentions, t.badge])).toStrictEqual([
    ['hub', true, true, 4, 0, 4], ['ops', false, false, 3, 1, 3], ['quiet', false, false, 0, 0, 0],
  ]);
});
