// One sign-in, every team (Lee's instruction of 2026-11-21, konnect's app): over HTTP, with the stub
// identity provider in GitHub's place. konnect's own app, konnect in a browser, takes invitations and
// makes teams in the app, and konjir_list_my_teams lists the person's teams with their own unread
// there, as their answers count it and nothing of any other team; each is refused to an agent, to a
// hand-issued token and to any other client's sign-in. A client on the person's own computer
// (konnect's CLI, on loopback) sees the page that chooses a team; one whose answer goes anywhere
// else is offered only Deny.
import { createHash } from 'node:crypto';
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect, webSignIn, type TestKonnect } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

/** An address on the web, where the phone app's sign-in once got its answer: any other client's now. */
const ELSEWHERE = 'https://www.konjir.com/konnect/app/oauth';
const CB = 'http://127.0.0.1:9/cb';
const VERIFIER = 'v'.repeat(43);
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');
const ANN = { subject: '11', login: 'ann' };
const BOB = { subject: '22', login: 'bob' };
const CAROL = { subject: '33', login: 'carol' };
const DAVE = { subject: '44', login: 'dave' };
const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect-app', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };

async function serve(konnect: Konnect) {
  const idp = new StubIdentity();
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: idp });
  closeAtEnd(server);
  return { base: new URL(server.url).origin, mcp: server.url, idp };
}

/** A browser: cookies kept, konnect's redirects followed, stopping at one that leaves it. */
class Browser {
  readonly cookies = new Map<string, string>();
  constructor(readonly base: string) {}
  async go(url: string | URL, init: RequestInit = {}): Promise<{ res: Response; html: string; left?: URL }> {
    let at = new URL(url, this.base);
    for (let i = 0; ; i++) {
      const res = await fetch(at, { ...init, redirect: 'manual', headers: { ...(init.headers as Record<string, string> | undefined), cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
      for (const c of res.headers.getSetCookie()) {
        const kv = c.split(';')[0];
        const name = kv.slice(0, kv.indexOf('='));
        if (/max-age=0/i.test(c)) this.cookies.delete(name); else this.cookies.set(name, kv.slice(kv.indexOf('=') + 1));
      }
      if (res.status < 300 || res.status >= 400 || i > 10) return { res, html: await res.text() };
      const next = new URL(res.headers.get('location')!, at);
      if (next.origin !== new URL(this.base).origin) return { res, html: '', left: next };
      at = next;
      init = {};
    }
  }
}

async function register(base: string, redirectUris = [CB]) {
  const r = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'konnect', redirect_uris: redirectUris }) });
  return (await r.json() as { client_id: string }).client_id;
}

/** `who` signs in at the stub for `scope`: where konnect's answer leaves for the app (`left`), or the page it shows instead, whose form `post` sends. */
async function signIn(base: string, idp: StubIdentity, client: string, who: { subject: string; login: string }, opts: { scope?: string; redirect?: string } = {}) {
  const browser = new Browser(base);
  idp.next(who);
  const u = new URL('/oauth/authorize', base);
  u.search = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: opts.redirect ?? CB, state: 'st', code_challenge: s256(VERIFIER), code_challenge_method: 'S256', resource: `${base}/mcp`, scope: opts.scope ?? 'konjir choose:kolab' }).toString();
  const first = await browser.go(u);
  const field = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(html)?.[1] ?? '';
  /** Sends the page's form, in this browser, with what a button adds. */
  const post = (fields: Record<string, string>) => browser.go('/oauth/consent', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf: field(first.html, 'csrf'), sign_in: field(first.html, 'sign_in'), ...fields }).toString(),
  });
  return { ...first, post };
}

const tokenEndpoint = async (base: string, form: Record<string, string>) => {
  const r = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  return { status: r.status, body: await r.json() as Record<string, string> };
};
const exchange = (base: string, client: string, code: string, redirect = CB) =>
  tokenEndpoint(base, { grant_type: 'authorization_code', code, client_id: client, redirect_uri: redirect, code_verifier: VERIFIER });

/** One request to /mcp as a 2026-07-28 client sends it, with the session's token. */
async function rpc(mcp: string, token: string, method: string, params: Record<string, unknown>): Promise<{ status: number; result?: Record<string, unknown>; error?: { message: string } }> {
  const name = typeof params.name === 'string' ? params.name : String(params.uri);
  const res = await fetch(mcp, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': method, 'mcp-name': name },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }),
  });
  if (res.status !== 200) return { status: res.status };
  const text = await res.text();
  const body = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result?: Record<string, unknown>; error?: { message: string } };
  return { status: 200, ...body };
}

/** A tool's structured result, or its error's text. */
async function tool(mcp: string, token: string, name: string, args: Record<string, unknown> = {}): Promise<{ ok?: Record<string, unknown>; error?: string; status?: number }> {
  const r = await rpc(mcp, token, 'tools/call', { name, arguments: args });
  if (r.status !== 200) return { status: r.status };
  if (r.error) return { error: r.error.message };
  const result = r.result as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
  return result.isError ? { error: result.content[0].text } : { ok: result.structuredContent };
}

/** The person's answers resource in their session's team. */
async function answers(mcp: string, token: string, team: string, actor: string) {
  const r = await rpc(mcp, token, 'resources/read', { uri: `konjir://answers/${team}/${actor}` });
  const contents = (r.result as { contents: { text: string }[] }).contents;
  return JSON.parse(contents[0].text) as { messages: { unread: number }; channels: { channel: string; following: boolean; unread: number; unread_more: boolean; mentions: number; mentions_more: boolean }[] };
}

/** What konjir_list_my_teams should say of a team, from the answers there: DM unread plus followed channels' unread, and every channel's mentions. */
function fromAnswers(a: Awaited<ReturnType<typeof answers>>) {
  const followed = a.channels.filter((c) => c.following);
  return {
    unread: a.messages.unread + followed.reduce((n, c) => n + c.unread, 0), unread_more: followed.some((c) => c.unread_more),
    mentions: a.channels.reduce((n, c) => n + c.mentions, 0), mentions_more: a.channels.some((c) => c.mentions_more),
  };
}

/** Ann owns `anns`, where Bob holds Read and Dave too; Bob owns `bobs`; Carol owns `carols`, which Bob can't reach. */
async function world(konnect: TestKonnect) {
  for (const who of [ANN, BOB, CAROL, DAVE]) await konnect.signInWith({ provider: 'stub', ...who });
  await konnect.makeOwnTeam('ann', 'anns', 'Ann\'s');
  await konnect.makeOwnTeam('bob', 'bobs', 'Bob\'s');
  await konnect.makeOwnTeam('carol', 'carols', 'Carol\'s');
  await konnect.grant('anns', 'bob', 'read');
  await konnect.grant('anns', 'dave', 'read');
}

/** A page's title, and every button it offers, name=value. */
const titleOf = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1];
const buttons = (html: string) => [...html.matchAll(/<button[^>]*name="([^"]+)" value="([^"]+)"/g)].map((m) => `${m[1]}=${m[2]}`);

test('konjir_accept_invitation, konjir_decline_invitation and konjir_make_team take invitations and make teams in the app, as the sign-in page does, audited alike; refused to an agent, a hand-issued token and any sign-in but konnect\'s own, in a browser', async () => {
  const konnect = await openKonnect();
  const { base, mcp, idp } = await serve(konnect);
  await world(konnect);
  const inCarols = await konnect.openSession('carol', { team: 'carols' });
  const lookup = { provider: 'stub', find: async (login: string) => ({ subject: login === 'bob' ? '22' : '44', login, person: true }) };
  await konnect.inviteAccounts(inCarols, ['bob', 'dave'], lookup);
  // Bob's sign-in to konnect in a browser, in bobs.
  const me = (await webSignIn(konnect, 'bob', 'bobs')).access;

  // Accept: Bob is a member of carols now, his session still in bobs.
  expect((await tool(mcp, me, 'konjir_accept_invitation', { team: 'carols' })).ok).toStrictEqual({ team: 'carols', kolab: 'carols', role: 'product' });
  expect(await konnect.access('bob', 'carols')).toStrictEqual({ level: 'read' });
  expect((await konnect.sessionInfo(me)).team).toBe('bobs');
  const listed = (await tool(mcp, me, 'konjir_list_my_teams')).ok!;
  expect([(listed.teams as { team: string }[]).map((x) => x.team), listed.invitations]).toStrictEqual([['anns', 'bobs', 'carols'], []]);
  // Accepted once is accepted; and no invitation waits for a team nobody invited him to, whether or not it exists.
  for (const k of ['carols', 'anns', 'nosuch', '']) {
    expect([k, (await tool(mcp, me, 'konjir_accept_invitation', { team: k })).error]).toStrictEqual([k, expect.stringMatching(/^TenancyError: no invitation to a team [^:]*waits for you: konjir_list_my_teams lists those that do\./)]);
  }
  // The same grant and audit as Dave's Accept on the sign-in page (here through the CLI's chooser).
  const cli = await register(base);
  const page = await signIn(base, idp, cli, DAVE);
  const accept = buttons(page.html).find((b) => b.startsWith('pick=accept:'))!;
  expect((await page.post({ pick: accept.slice('pick='.length) })).left!.searchParams.get('code')).toBeTruthy();
  const audit = (await konnect.db.query<{ subject: string; action: string; team_id: string; done_by: string; detail: { level: string; invitation: string } }>(
    `select subject, action, team_id, done_by, detail from audit_event where team_id = 'carols' and subject in ('bob', 'dave') order by subject`)).rows;
  expect(audit.map(({ detail: { invitation, ...d }, ...r }) => ({ ...r, detail: d, invitation: /^ivt_/.test(invitation) }))).toStrictEqual([
    { subject: 'bob', action: 'grant.set', team_id: 'carols', done_by: 'bob', detail: { level: 'read' }, invitation: true },
    { subject: 'dave', action: 'grant.set', team_id: 'carols', done_by: 'dave', detail: { level: 'read' }, invitation: true },
  ]);
  const settled = (await konnect.db.query<{ accepted_by: string }>(`select accepted_by from team_invitation where team_id = 'carols' and accepted_at is not null order by accepted_by`)).rows;
  expect(settled.map((r) => r.accepted_by)).toStrictEqual(['bob', 'dave']);

  // Decline: as Decline on the page, by him; then it is neither listed nor acceptable.
  await konnect.makeOwnTeam('carol', 'carols-2', 'Carol\'s too');
  await konnect.endSession(inCarols);
  const inCarols2 = await konnect.openSession('carol', { team: 'carols-2' });
  await konnect.inviteAccounts(inCarols2, ['bob'], lookup);
  expect((await tool(mcp, me, 'konjir_list_my_teams')).ok!.invitations).toMatchObject([{ team: 'carols-2', invited_by: 'carol' }]);
  expect((await tool(mcp, me, 'konjir_decline_invitation', { team: 'carols-2' })).ok).toStrictEqual({ declined: true });
  expect((await konnect.db.query(`select 1 from team_invitation where team_id = 'carols-2' and declined_by = 'bob' and declined_at is not null`)).rows).toHaveLength(1);
  expect((await tool(mcp, me, 'konjir_list_my_teams')).ok!.invitations).toStrictEqual([]);
  expect((await tool(mcp, me, 'konjir_decline_invitation', { team: 'carols-2' })).error).toMatch(/no invitation to a team carols-2 waits for you/);
  expect((await tool(mcp, me, 'konjir_accept_invitation', { team: 'carols-2' })).error).toMatch(/no invitation to a team carols-2 waits for you/);

  // Make: his, private, no agent, the session still where it was.
  expect((await tool(mcp, me, 'konjir_make_team', { name: 'acme' })).ok).toStrictEqual({ team: 'acme', kolab: 'acme', role: 'product' });
  expect(await konnect.teamRow('acme')).toMatchObject({ owner: 'bob', visibility: 'private' });
  expect(await konnect.listActors({ owner: 'bob' })).toStrictEqual([]);
  expect((await konnect.sessionInfo(me)).team).toBe('bobs');
  // As team:<name> intent:create refuses: taken, his own too, with a free name; reserved; not a name.
  expect((await tool(mcp, me, 'konjir_make_team', { name: 'acme' })).error).toMatch(/the team name acme is taken, by a team you are a member of.*The name acme-bob is free\./);
  expect((await tool(mcp, me, 'konjir_make_team', { name: 'carols' })).error).toMatch(/the team name carols is taken/);
  expect((await tool(mcp, me, 'konjir_make_team', { name: 'konjir-x' })).error).toMatch(/reserved/);
  expect((await tool(mcp, me, 'konjir_make_team', { name: 'Bad Name' })).error).toMatch(/can't be a team's name/);
  // konjir_list_my_teams says whether he may make one, so the app offers it only then: where konnect is by invitation, only a Konjir admin.
  expect((await tool(mcp, me, 'konjir_list_my_teams')).ok!.makes_teams).toBe(true);
  konnect.selfRegistration.open = false;
  expect((await tool(mcp, me, 'konjir_list_my_teams')).ok!.makes_teams).toBe(false);
  expect((await tool(mcp, me, 'konjir_make_team', { name: 'acme-2' })).error).toMatch(/only a Konjir admin makes teams here/);
  await konnect.makeAdmin('bob', { by: 'admin' });
  expect((await tool(mcp, me, 'konjir_list_my_teams')).ok!.makes_teams).toBe(true);
  expect((await tool(mcp, me, 'konjir_make_team', { name: 'acme-2' })).ok).toMatchObject({ team: 'acme-2' });
  await konnect.removeAdmin('bob', { by: 'admin', breakGlass: true });
  konnect.selfRegistration.open = true;

  // Refused to an agent, a hand-issued session and the CLI's sign-in, each saying so, and nothing changes.
  await konnect.addOwnAgent('bob', 'bot');
  await konnect.grant('bobs', 'bob-bot', 'read');
  const agent = await konnect.openSession('bob-bot', { team: 'bobs' });
  const hand = await konnect.openSession('bob', { team: 'bobs' });
  const bobCli = await exchange(base, cli, (await (await signIn(base, idp, cli, BOB)).post({ pick: 'team:bobs' })).left!.searchParams.get('code')!);
  await konnect.makeOwnTeam('carol', 'carols-3', 'Carol\'s third');
  await konnect.endSession(inCarols2);
  await konnect.inviteAccounts(await konnect.openSession('carol', { team: 'carols-3' }), ['bob'], lookup);
  const calls: [string, Record<string, string>][] = [['konjir_accept_invitation', { team: 'carols-3' }], ['konjir_decline_invitation', { team: 'carols-3' }], ['konjir_make_team', { name: 'other' }]];
  for (const [name, args] of calls) {
    expect([name, await tool(mcp, agent, name, args)]).toStrictEqual([name, { status: 403 }]); // PersonOnly
    expect([name, (await tool(mcp, hand, name, args)).error]).toStrictEqual([name, expect.stringMatching(/this session is no sign-in through an app/)]);
    expect([name, (await tool(mcp, bobCli.body.access_token, name, args)).error]).toStrictEqual([name, expect.stringMatching(/is for konnect's own app only/)]);
  }
  expect(await konnect.access('bob', 'carols-3')).toMatchObject({ level: null });
  expect(await konnect.teamRow('other')).toBeUndefined();
  expect((await tool(mcp, me, 'konjir_list_my_teams')).ok!.invitations).toMatchObject([{ team: 'carols-3' }]);
});

test('a client on the person\'s own computer sees the page that chooses a team, konnect\'s CLI on loopback; one whose answer goes anywhere else, the address the phone app once used among them, is offered only Deny', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  await world(konnect);
  await konnect.openSession('bob', { team: 'bobs' });
  const cli = await register(base);
  const p = await signIn(base, idp, cli, BOB);
  expect(p.left).toBeUndefined();
  expect(titleOf(p.html)).toBe('Choose where to sign in · konnect');
  expect(p.html).toContain('on this computer asks to work in konnect as you');
  expect(buttons(p.html)).toEqual(expect.arrayContaining(['pick=team:anns', 'pick=team:bobs']));
  // No page about who signed in alone, as the phone app's sign-in had: every such sign-in chooses its team.
  expect(buttons(p.html).filter((b) => b === 'pick=continue' || b === 'pick=other-account')).toStrictEqual([]);
  // With one team only, too.
  const solo = await signIn(base, idp, cli, CAROL);
  expect(solo.left).toBeUndefined();
  expect(solo.html).toContain('value="team:carols"');
  // Naming its team, it signs in on the team page, Allow or Deny.
  const team = await signIn(base, idp, cli, BOB, { scope: 'konjir team:bobs intent:join' });
  expect(team.left).toBeUndefined();
  expect(team.html).toContain('<h1>Sign in to <code>bobs</code></h1>');
  // A client whose answer goes to an address on the web, and one mixing it with loopback: only Deny, whatever the person has and whichever sign-in it asks for.
  for (const [uris, redirect] of [[[ELSEWHERE], ELSEWHERE], [[ELSEWHERE, CB], ELSEWHERE], [[ELSEWHERE, CB], CB]] as const) {
    const other = await register(base, [...uris]);
    for (const scope of ['konjir choose:team', 'konjir choose:kolab', 'konjir team:carols intent:join']) {
      const m = await signIn(base, idp, other, CAROL, { redirect, scope });
      expect([uris, redirect, scope, m.left]).toStrictEqual([uris, redirect, scope, undefined]);
      expect(m.html).toContain('only for an app on your own computer, such as konnect');
      expect(buttons(m.html)).toStrictEqual(['decision=deny']);
    }
  }
});

test('konjir_list_my_teams: every team the person is a member of, with their own unread there as their answers count it, nothing of any team they can\'t reach; refused to an agent, a hand-issued token and any other client\'s sign-in', async () => {
  const konnect = await openKonnect();
  const { base, mcp, idp } = await serve(konnect);
  await world(konnect);
  // Carol's team, where Bob was a member, and was written to, until his grant went; and a public team of hers.
  await konnect.makeOwnTeam('carol', 'gone', 'Gone');
  await konnect.grant('gone', 'bob', 'read');
  await konnect.createTeam('pub', { owner: 'carol', visibility: 'public' });
  const inGone = await konnect.openSession('carol', { team: 'gone' });
  await konnect.sendMessage(inGone, 'bob', 'in gone');
  await konnect.sendChannelMessage(inGone, 'general', 'bob, in gone', { mentions: ['bob'] });
  await konnect.revoke('gone', 'bob');
  await konnect.endSession(inGone);

  // In anns: two messages to Bob and one to Dave; three in #general, which Bob follows, one mentioning him; two in #side, which he doesn't, one mentioning him.
  const annSession = await konnect.openSession('ann', { team: 'anns' });
  await konnect.sendMessage(annSession, 'bob', 'one');
  await konnect.sendMessage(annSession, 'bob', 'two');
  await konnect.sendMessage(annSession, 'dave', 'for dave');
  await konnect.sendChannelMessage(annSession, 'general', 'hello');
  await konnect.sendChannelMessage(annSession, 'general', 'bob, look', { mentions: ['bob'] });
  await konnect.sendChannelMessage(annSession, 'general', 'and dave', { mentions: ['dave'] });
  await konnect.makeChannel(annSession, 'side');
  await konnect.sendChannelMessage(annSession, 'side', 'aside');
  await konnect.sendChannelMessage(annSession, 'side', 'bob, aside', { mentions: ['bob'] });

  // Bob's sign-in to konnect in a browser, in bobs.
  const t = await webSignIn(konnect, 'bob', 'bobs');
  const listed = await tool(mcp, t.access, 'konjir_list_my_teams');
  expect(listed.ok).toStrictEqual({
    teams: [
      { team: 'anns', kolab: 'anns', role: 'product', owner: false, current: false, unread: 5, unread_more: false, mentions: 2, mentions_more: false, badge: 6 },
      { team: 'bobs', kolab: 'bobs', role: 'product', owner: true, current: true, unread: 0, unread_more: false, mentions: 0, mentions_more: false, badge: 0 },
    ],
    invitations: [],
    makes_teams: true,
  });
  // The same numbers as Bob's answers in each team, read by a session of his there.
  const inAnns = await konnect.openSession('bob', { team: 'anns' });
  const teams = listed.ok!.teams as { team: string }[];
  const { team: _k, kolab: _kk, role: _r, owner: _o, current: _c, badge: _b, ...annsCounts } = teams[0] as Record<string, unknown>;
  expect(annsCounts).toStrictEqual(fromAnswers(await answers(mcp, inAnns, 'anns', 'bob')));
  const { team: _k2, kolab: _kk2, role: _r2, owner: _o2, current: _c2, badge: _b2, ...bobsCounts } = teams[1] as Record<string, unknown>;
  expect(bobsCounts).toStrictEqual(fromAnswers(await answers(mcp, t.access, 'bobs', 'bob')));
  // The badge is what a push counts: his unread messages and followed channels' unread, and an unfollowed channel's mentions (6 = 2 + 3 + 1).
  // Neither the team he left, written to while he was there, nor a public one, nor Carol's, is among them.
  expect(teams.map((x) => x.team)).toStrictEqual(['anns', 'bobs']);
  // Dave's are his own: his message and his mention, never Bob's.
  const daves = await tool(mcp, (await webSignIn(konnect, 'dave', 'anns')).access, 'konjir_list_my_teams');
  expect(daves.ok!.teams).toStrictEqual([{ team: 'anns', kolab: 'anns', role: 'product', owner: false, current: true, unread: 4, unread_more: false, mentions: 1, mentions_more: false, badge: 4 }]);

  // Reading counts marks nothing: the answers still hold the same.
  expect((await answers(mcp, inAnns, 'anns', 'bob')).messages.unread).toBe(2);

  // An invitation waiting for him is listed, by who invited him and when.
  const inCarols = await konnect.openSession('carol', { team: 'carols' });
  const { invited: [inv] } = await konnect.inviteAccounts(inCarols, ['bob'], { provider: 'stub', find: async () => ({ subject: '22', login: 'bob', person: true }) });
  expect((await tool(mcp, t.access, 'konjir_list_my_teams')).ok!.invitations).toStrictEqual([{ team: 'carols', kolab: 'carols', invited_by: 'carol', invited_at: inv.created_at }]);

  // An agent's session is refused, even its owner's agent.
  await konnect.addOwnAgent('bob', 'bot');
  await konnect.grant('bobs', 'bob-bot', 'read');
  const agent = await konnect.openSession('bob-bot', { team: 'bobs' });
  expect(await tool(mcp, agent, 'konjir_list_my_teams')).toStrictEqual({ status: 403 }); // PersonOnly
  // And to any sign-in but konnect's own: a hand-issued session of his, or his CLI's.
  expect((await tool(mcp, inAnns, 'konjir_list_my_teams')).error).toMatch(/this session is no sign-in through an app: listing your teams is for konnect's own app/);
  const cli = await register(base);
  const p = await signIn(base, idp, cli, BOB);
  const c = await exchange(base, cli, (await p.post({ pick: 'team:bobs' })).left!.searchParams.get('code')!);
  expect((await tool(mcp, c.body.access_token, 'konjir_list_my_teams')).error).toMatch(/listing your teams is for konnect's own app only/);
});
