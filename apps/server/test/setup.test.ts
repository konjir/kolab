// A setup (konjir connect, Lee's instruction of 2026-11-01): one page, locked to the team and
// agents its scope names, which makes and grants them on Allow; its code buys a setup token that is
// no session, and that token, used once, has konnect issue each agent the person allowed its own
// sign-in, to the setup's client alone. Over HTTP, with the stub identity provider in GitHub's place.
import { createHash } from 'node:crypto';
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

const CB = 'http://127.0.0.1:9/cb';
const VERIFIER = 'v'.repeat(43);
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');
const ANN = { subject: '41', login: 'ann' };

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

/** Registers a client as published konjir's connect registers, or by `name`. */
async function register(base: string, redirectUris = [CB], name = 'konjir connect') {
  const r = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: redirectUris }) });
  return (await r.json() as { client_id: string }).client_id;
}

const setupScope = (team: string, agents: string[]) => ['konjir', `team:${team}`, ...agents.map((a) => `setup:${a}`)].join(' ');
/** A setup's scope as konnect before 0.13.0 writes it: `kolab:`, and a role for each agent, which konnect ignores. */
const olderSetupScope = (team: string, labels: string[]) => ['konjir', `kolab:${team}`, ...labels.map((l) => `setup:${l}:engineer`)].join(' ');

/** Ann signs in at the stub, and arrives at the setup page for `scope`; `decision` is what she then clicks, if anything. */
async function setupPage(base: string, idp: StubIdentity, client: string, scope: string, o: { decision?: 'allow' | 'deny'; redirect?: string; who?: typeof ANN } = {}) {
  const browser = new Browser(base);
  idp.next(o.who ?? ANN);
  const u = new URL('/oauth/authorize', base);
  u.search = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: o.redirect ?? CB, state: 'st', code_challenge: s256(VERIFIER), code_challenge_method: 'S256', resource: `${base}/mcp`, scope }).toString();
  const page = await browser.go(u);
  const field = (name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(page.html)?.[1] ?? '';
  // The form as the page sends it: its sign-in, its token, and the digest of what it showed.
  const post = (decision: 'allow' | 'deny', extra: Record<string, string> = {}) => browser.go('/oauth/consent', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf: field('csrf'), sign_in: field('sign_in'), shown: field('shown'), decision, ...extra }).toString(),
  });
  if (!o.decision) return { page, post, browser, field };
  return { page, post, browser, field, done: await post(o.decision) };
}

const tokenFor = async (base: string, client: string, code: string, verifier = VERIFIER) => {
  const r = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client, redirect_uri: CB, code_verifier: verifier }).toString() });
  return { status: r.status, body: await r.json() as Record<string, string> };
};

type Minted = { person: string; team: { id: string; made: boolean }; agents: { label: string; agent: string; role?: string; made: boolean; access_token?: string; refresh_token?: string; scope?: string }[]; error?: string; error_description?: string };
const useSetup = async (base: string, bearer: string | undefined, client: string, mint = true) => {
  const r = await fetch(`${base}/oauth/setup`, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify({ client_id: client, mint }) });
  return { status: r.status, body: await r.json() as Minted };
};

const initialize = (mcp: string, bearer: string) => fetch(mcp, {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${bearer}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } }),
}).then((r) => r.status);

/** What a setup page lists: each <dd> it names, with what it says of it. */
const listed = (html: string) => [...html.matchAll(/<dd><code>([^<]+)<\/code>[^<]*<small>(.*?)<\/small><\/dd>/g)].map((m) => `${m[1]}: ${m[2].replace(/<[^>]+>/g, '')}`);

/** A whole setup, allowed: the page, the code, the setup token and what it issued. */
async function allowSetup(base: string, idp: StubIdentity, client: string, scope: string, mint = true) {
  const { page, done } = await setupPage(base, idp, client, scope, { decision: 'allow' });
  const code = done!.left?.searchParams.get('code');
  if (!code) throw new Error(`no code: ${done!.res.status} ${done!.html.slice(0, 600)}`);
  const t = await tokenFor(base, client, code);
  const used = await useSetup(base, t.body.access_token, client, mint);
  return { page: page.html, code, setupToken: t.body.access_token, exchanged: t.body, used };
}

test('a setup: one page names the new team and each new agent, nothing to choose; Allow makes and grants them all, five agents at once; its token is no session, and, used once, issues each agent its own sign-in to the setup\'s client alone', async () => {
  const konnect = await openKonnect();
  const { base, mcp, idp } = await serve(konnect);
  const client = await register(base);
  const other = await register(base);
  const scope = setupScope('anns', ['writer', 'reviewer', 'builder', 'tester', 'approver']);

  const { page, done } = await setupPage(base, idp, client, scope, { decision: 'allow' });
  expect(/<title>([^<]*)<\/title>/.exec(page.html)?.[1]).toBe('Set up Konjir · konnect');
  expect(page.html).toContain('<h1>Set up 5 agents in <code>anns</code></h1>');
  expect(page.html).not.toMatch(/type="(radio|text)"/);
  expect(listed(page.html)).toStrictEqual(['anns: New: made now, private, yours', ...['writer', 'reviewer', 'builder', 'tester', 'approver'].map((l) => `ann-${l}: New: made now`)]);
  expect(page.html).toContain('<code>ann-builder</code><small>');
  const code = done!.left!.searchParams.get('code')!;
  expect(done!.left!.origin + done!.left!.pathname).toBe(CB);
  expect(done!.left!.searchParams.get('state')).toBe('st');

  // Made and granted, as the page said: the team private and Ann's, each agent hers, with Write there.
  expect(await konnect.listActors({ owner: 'ann' })).toHaveLength(5);
  expect((await konnect.db.query(`select owner_id, visibility from team where id = 'anns'`)).rows).toStrictEqual([{ owner_id: 'ann', visibility: 'private' }]);
  expect(await konnect.access('ann-approver', 'anns')).toMatchObject({ level: 'write' });

  // The code, once, with PKCE, by its own client: a setup token, no refresh token, and no session.
  expect((await tokenFor(base, other, code)).status).toBe(400);
  expect((await tokenFor(base, client, code, 'w'.repeat(43))).status).toBe(400);
  const t = await tokenFor(base, client, code);
  expect(t.status).toBe(200);
  expect(t.body).toStrictEqual({ access_token: expect.stringMatching(/^kjs_/), token_type: 'Bearer', expires_in: 300, scope });
  expect(await initialize(mcp, t.body.access_token)).toBe(401);
  expect((await konnect.db.query(`select count(*)::int as n from oauth_grant`)).rows[0]).toStrictEqual({ n: 0 });

  // Nothing but the setup token, by its own client, reaches /oauth/setup.
  const ann = await konnect.openSession('ann', { team: 'anns' });
  expect((await useSetup(base, ann, client)).body.error).toBe('invalid_grant');   // a person's own session
  expect((await useSetup(base, undefined, client)).status).toBe(400);
  expect((await useSetup(base, t.body.access_token, other)).body.error).toBe('invalid_grant');
  expect((await useSetup(base, 'admin-token', client)).body.error).toBe('invalid_grant');

  // Used once: each agent the page named, and no other, signed in as itself, issued to this client.
  const used = await useSetup(base, t.body.access_token, client);
  expect(used.status).toBe(200);
  expect(used.body.person).toBe('ann');
  expect(used.body.team).toStrictEqual({ id: 'anns', made: true });
  // Published konnect (0.12.0 and before) reads the team by its older name, and refuses an answer without it.
  expect((used.body as Minted & { kolab?: unknown }).kolab).toStrictEqual(used.body.team);
  // Each says role engineer, an older name: konnect before 0.13.0 reads it.
  expect(used.body.agents.map((a) => [a.agent, a.role, a.made, a.scope])).toStrictEqual(['writer', 'reviewer', 'builder', 'tester', 'approver']
    .map((l) => [`ann-${l}`, 'engineer', true, `konjir team:anns kolab:anns agent:ann-${l}`]));
  for (const a of used.body.agents) {
    expect(await initialize(mcp, a.access_token!)).toBe(200);
    expect(await konnect.sessionInfo(a.access_token!)).toMatchObject({ actor: a.agent, team: 'anns' });
  }
  expect((await konnect.db.query(`select distinct client_id, person_id from oauth_grant`)).rows).toStrictEqual([{ client_id: client, person_id: 'ann' }]);
  expect((await konnect.db.query(`select count(*)::int as n from oauth_grant where actor_id = 'ann'`)).rows[0]).toStrictEqual({ n: 0 });
  // Its refresh token works as any agent's, by the setup's client only.
  const refresh = (c: string) => fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: used.body.agents[0].refresh_token!, client_id: c }).toString() }).then((r) => r.status);
  expect(await refresh(other)).toBe(400);
  expect(await refresh(client)).toBe(200);
  // Used up: never again; the agents' sign-ins stand.
  expect((await useSetup(base, t.body.access_token, client)).body.error).toBe('invalid_grant');
  expect(await initialize(mcp, used.body.agents[1].access_token!)).toBe(200);

  // A setup token revoked before its use does nothing: /oauth/revoke takes it, by its own client.
  const { done: again } = await setupPage(base, idp, client, scope, { decision: 'allow' });
  const fresh = await tokenFor(base, client, again!.left!.searchParams.get('code')!);
  const revoke = (c: string) => fetch(`${base}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: fresh.body.access_token, client_id: c }).toString() });
  await revoke(other);   // another client's revoke changes nothing (RFC 7009 §2.1)
  expect((await konnect.db.query(`select count(*)::int as n from oauth_setup where revoked_at is not null`)).rows[0]).toStrictEqual({ n: 0 });
  await revoke(client);
  expect((await useSetup(base, fresh.body.access_token, client)).body.error).toBe('invalid_grant');
  expect(await initialize(mcp, used.body.agents[1].access_token!)).toBe(200);
});

test('a setup as konnect before 0.13.0 asks for it, with `kolab:` and a role for each agent, is the same setup: the role is ignored, and said back as engineer', async () => {
  const konnect = await openKonnect();
  const { base, mcp, idp } = await serve(konnect);
  const client = await register(base);
  const s = await allowSetup(base, idp, client, olderSetupScope('anns', ['helper', 'reviewer']));
  expect(listed(s.page)).toStrictEqual(['anns: New: made now, private, yours', 'ann-helper: New: made now', 'ann-reviewer: New: made now']);
  expect(s.used.body.agents.map((a) => [a.label, a.agent, a.role, a.made, a.scope])).toStrictEqual([
    ['helper', 'ann-helper', 'engineer', true, 'konjir team:anns kolab:anns agent:ann-helper'],
    ['reviewer', 'ann-reviewer', 'engineer', true, 'konjir team:anns kolab:anns agent:ann-reviewer'],
  ]);
  for (const a of s.used.body.agents) expect(await initialize(mcp, a.access_token!)).toBe(200);
  // A role that isn't a word is refused, as any setup word that isn't a label is.
  const { page } = await setupPage(base, idp, client, 'konjir kolab:anns setup:x:Bad-Role');
  expect(page.html).not.toContain('value="allow"');
});

test('a setup for a team and agents Ann has: the page says so, with what she holds; allowed, they are reused and signed in afresh, ending their sessions elsewhere; without mint, nothing is issued', async () => {
  const konnect = await openKonnect();
  const { base, mcp, idp } = await serve(konnect);
  const client = await register(base);
  // Ann reaches Rae's team through a grant: Write.
  await konnect.addActor('rae', { by: 'system' });
  await konnect.createTeam('raes', { owner: 'rae', title: 'Rae\'s', by: 'system' });
  await konnect.signInWith({ provider: 'stub', ...ANN });
  await konnect.grant('raes', 'ann', 'write', { by: 'system' });
  const first = await allowSetup(base, idp, client, setupScope('raes', ['pm']));
  expect(listed(first.page)).toStrictEqual(['raes: Yours, existing: you hold Write', 'ann-pm: New: made now']);
  expect(first.page).toContain('<code>raes</code> Rae&#39;s');
  expect(first.used.body.team).toStrictEqual({ id: 'raes', made: false });
  // Never more than Ann holds there (D30).
  expect(await konnect.access('ann-pm', 'raes')).toStrictEqual({ level: 'write' });
  const before = first.used.body.agents[0].access_token!;
  expect(await initialize(mcp, before)).toBe(200);

  // Again: existing, signed in elsewhere; allowed, the same agent, signed in afresh; the old session ends (ENF4).
  const again = await allowSetup(base, idp, client, setupScope('raes', ['pm']));
  expect(listed(again.page)).toStrictEqual(['raes: Yours, existing: you hold Write', 'ann-pm: Yours, existing, signed in elsewhere now: allowing this ends that session.']);
  expect(again.used.body.agents[0]).toMatchObject({ agent: 'ann-pm', made: false });
  expect(await initialize(mcp, before)).toBe(401);
  expect(await initialize(mcp, again.used.body.agents[0].access_token!)).toBe(200);
  expect(await konnect.listActors({ owner: 'ann' })).toHaveLength(1);

  // Without mint (OpenCode's entries sign in by themselves): what was set up, and no sign-in issued.
  const quiet = await allowSetup(base, idp, client, setupScope('raes', ['pm', 'dev']), false);
  expect(quiet.used.body.agents).toStrictEqual([
    { label: 'pm', agent: 'ann-pm', role: 'engineer', made: false },
    { label: 'dev', agent: 'ann-dev', role: 'engineer', made: true },
  ]);
  expect(await initialize(mcp, again.used.body.agents[0].access_token!)).toBe(200);   // untouched
  expect((await konnect.db.query(`select count(*)::int as n from oauth_grant where actor_id = 'ann-dev'`)).rows[0]).toStrictEqual({ n: 0 });
});

test('a setup that can\'t be allowed says why on the page, with Deny alone; Allow posted anyway makes nothing; Deny tells the app why. A team someone else holds, a reserved or too long new name, an agent name not free, past the cap, not on this computer', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  await konnect.addActor('rae', { by: 'system' });
  await konnect.createTeam('raes', { owner: 'rae', by: 'system' });
  const why = async (scope: string, c = client, redirect?: string) => {
    const { page } = await setupPage(base, idp, c, scope, { redirect });
    expect(page.html).toContain('<h1>This setup can\'t be allowed</h1>');
    expect(page.html).not.toContain('value="allow"');
    return /<p class="err" role="alert">([^<]*)<\/p>/.exec(page.html)?.[1].replace(/&#39;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  };
  expect(await why(setupScope('raes', ['pm']))).toBe('a team named raes already exists, and you can\'t reach it: team names are unique across Konjir. Choose another name, or ask its owners to invite you. You reach no team yet.');
  expect(await why(setupScope('konjir-site', ['pm']))).toBe('the team name konjir-site is reserved for Konjir\'s own teams: choose another');
  expect(await why(setupScope('x'.repeat(41), ['pm']))).toMatch(/can't be a new team's name: up to 40/);
  expect(await why('konjir kolab:anns setup:pm:product agent:rae-x role:product')).toMatch(/the app asked for a setup konnect can't do: it mixes a setup with a single sign-in/);
  // A hosted app: never, however it names things.
  const hosted = await register(base, ['https://app.example/cb']);
  expect(await why(setupScope('anns', ['pm']), hosted, 'https://app.example/cb')).toBe('a setup is only for an app on your own computer, such as konjir connect, and this one receives its answer elsewhere');

  // Allow posted anyway: refused, and nothing made. Deny: the app is told why.
  const allowed = await setupPage(base, idp, client, setupScope('raes', ['pm']), { decision: 'allow' });
  expect(allowed.done!.res.status).toBe(400);
  expect(allowed.done!.html).toContain('a team named raes already exists');
  expect(await konnect.listActors({ owner: 'ann' })).toStrictEqual([]);
  const denied = await setupPage(base, idp, client, setupScope('raes', ['pm']), { decision: 'deny' });
  expect(denied.done!.left!.searchParams.get('error')).toBe('access_denied');
  expect(denied.done!.left!.searchParams.get('error_description')).toBe('the setup can\'t be allowed: a team named raes already exists, and you can\'t reach it: team names are unique across Konjir. Choose another name, or ask its owners to invite you. konnect\'s page in your browser lists the teams you do reach: run konjir connect again with one of their names');
  const plain = await setupPage(base, idp, client, setupScope('anns', ['pm']), { decision: 'deny' });
  expect(plain.done!.left!.searchParams.get('error_description')).toBe('the person declined');
  expect((await konnect.db.query(`select count(*)::int as n from team where id = 'anns'`)).rows[0]).toStrictEqual({ n: 0 });

  // An agent name that isn't Ann's to take: a person called ann-pm signed up first.
  await konnect.addActor('ann-pm', { by: 'system' });
  expect(await why(setupScope('anns', ['pm']))).toBe('the name ann-pm isn\'t available: choose another label for that agent');
  // An archived agent of hers keeps its name (D52).
  await konnect.addOwnAgent('ann', 'old', { pool: true });
  await konnect.archive({ actor: 'ann-old' }, { by: 'system' });
  expect(await why(setupScope('anns', ['old']))).toBe('your agent ann-old is archived, and its name stays its own (D52): choose another label for it');
  // The cap on live agents holds (made 10 here, of 1000): 8 live, and 3 more would be past 10.
  konnect.oauth.agentsPerPerson = 10;
  for (const l of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) await konnect.addOwnAgent('ann', l, { pool: true });
  // The refusal names her live agents, least recently used first, and how to free a place (D106):
  // never used, the oldest made first; ann-old, archived, isn't among them.
  await konnect.db.query(`update actor set created_at = timestamptz '2026-10-01' + (ascii(right(id, 1)) - ascii('a')) * interval '1 hour' where owner_id = 'ann' and id <> 'ann-old'`);
  expect(await why(setupScope('anns', ['x', 'y', 'z']))).toBe('you have 8 live agents, and this would make 3 more: a person has at most 10 here. '
    + 'Yours, least recently used first (dates UTC): a (never used), b (never used), c (never used), d (never used), e (never used), f (never used), g (never used), h (never used). '
    + 'Archive agents you no longer use (konjir archive_agent label=<label>), or name fewer');
  // …while a setup that makes only what fits, or reuses them, goes ahead.
  const fits = await allowSetup(base, idp, client, setupScope('anns', ['a', 'x', 'y']));
  expect(fits.used.body.agents.map((a) => [a.agent, a.made])).toStrictEqual([['ann-a', false], ['ann-x', true], ['ann-y', true]]);
});

test('setups that make agents count once each against a rate of their own: three in ten minutes, then a fourth that makes one is refused, and one that makes none goes ahead', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  for (const [k, labels] of [['one', ['a', 'b', 'c', 'd']], ['two', ['e']], ['three', ['f']]] as const) {
    expect((await allowSetup(base, idp, client, setupScope(k, labels as unknown as string[]))).used.status).toBe(200);
  }
  expect(await konnect.listActors({ owner: 'ann' })).toHaveLength(6);   // past addOwnAgent's 3 in 10 minutes, one at a time
  const { page } = await setupPage(base, idp, client, setupScope('one', ['g']));
  expect(page.html).toContain('you ran 3 setups that made agents in the last 10 minutes; wait a while before making more');
  expect((await allowSetup(base, idp, client, setupScope('one', ['a', 'e']))).used.status).toBe(200);
});

test('a setup\'s code used twice revokes the setup and every sign-in it issued; a setup token expires', async () => {
  const konnect = await openKonnect();
  const { base, mcp, idp } = await serve(konnect);
  const client = await register(base);
  const s = await allowSetup(base, idp, client, setupScope('anns', ['pm', 'dev']));
  for (const a of s.used.body.agents) expect(await initialize(mcp, a.access_token!)).toBe(200);
  expect((await tokenFor(base, client, s.code)).status).toBe(400);
  for (const a of s.used.body.agents) expect(await initialize(mcp, a.access_token!)).toBe(401);
  expect((await konnect.db.query(`select count(*)::int as n from oauth_grant where revoked_at is null`)).rows[0]).toStrictEqual({ n: 0 });

  // A setup token past its time does nothing.
  const { done } = await setupPage(base, idp, client, setupScope('anns', ['pm']), { decision: 'allow' });
  const t = await tokenFor(base, client, done!.left!.searchParams.get('code')!);
  await konnect.db.query(`update oauth_setup set token_expires_at = now() - interval '1 second'`);
  expect((await useSetup(base, t.body.access_token, client)).body.error).toBe('invalid_grant');
});

test('a name and title swapped when the team was made (Lee\'s m5-check): the setup page points it out, naming the person\'s own teams and nobody else\'s', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  await konnect.signInWith({ provider: 'stub', ...ANN });
  // On the web form, the name and title went into each other's boxes.
  await konnect.makeOwnTeam('ann', 'm5-check', 'm5-check-ann');
  await konnect.makeOwnTeam('ann', 'brisket', 'brisket');
  await konnect.addActor('rae', { by: 'system' });
  await konnect.createTeam('raes-secret', { owner: 'rae', title: 'm5-check-ann', by: 'system' });

  // A new team of that name would be made: the page says which of hers is titled so, before Allow.
  const { page } = await setupPage(base, idp, client, setupScope('m5-check-ann', ['pm']));
  expect(page.html).toContain('value="allow"');
  const note = /<p class="err" role="alert">([^<]*)<\/p>/.exec(page.html)?.[1].replace(/&#39;/g, '\'').replace(/&quot;/g, '"');
  expect(note).toBe('You have no team named m5-check-ann, so allowing this makes a new one. Did you mean m5-check? Its title is m5-check-ann; its name is what --team takes. If you did, choose Deny and run konjir connect again with --team m5-check.');
  expect(page.html).not.toContain('raes-secret');

  // Someone else's team of that name: refused. Her page names hers, the one titled so first;
  // the app, at its redirect URI, is told only that, never her list.
  await konnect.createTeam('m5-check-ann', { owner: 'rae', by: 'system' });
  const refused = await setupPage(base, idp, client, setupScope('m5-check-ann', ['pm']));
  const why = /<p class="err" role="alert">([^<]*)<\/p>/.exec(refused.page.html)?.[1].replace(/&#39;/g, '\'').replace(/&quot;/g, '"');
  expect(why).toBe('a team named m5-check-ann already exists, and you can\'t reach it: team names are unique across Konjir. Choose another name, or ask its owners to invite you. Did you mean m5-check? Its title is m5-check-ann; its name is what --team takes. Yours: brisket, m5-check (titled "m5-check-ann").');
  const denied = await refused.post('deny');
  const told = denied.left!.searchParams.get('error_description')!;
  expect(told).toBe('the setup can\'t be allowed: a team named m5-check-ann already exists, and you can\'t reach it: team names are unique across Konjir. Choose another name, or ask its owners to invite you. konnect\'s page in your browser lists the teams you do reach, and one whose title is that name: run konjir connect again with one of their names');
  expect(told).not.toMatch(/brisket|m5-check[^-]|Yours/);
});

test('konjir login --team with a team the person can\'t reach (production\'s m5-check-icedlee337): the sign-in page says so, with the setup page\'s hint, and preselects no other team (D106)', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  await konnect.signInWith({ provider: 'stub', ...ANN });
  await konnect.makeOwnTeam('ann', 'brisket', 'brisket');
  await konnect.makeOwnTeam('ann', 'm5-check', 'm5-check-ann');
  await konnect.addOwnAgent('ann', 'pm');
  const said = (html: string) => /<p class="err" role="alert">(.*?)<\/p>/.exec(html)?.[1].replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

  // The title, given as --team: said so, and no team chosen (brisket, her first, used to be).
  const { page, post } = await setupPage(base, idp, client, 'konjir kolab:m5-check-ann');
  expect(said(page.html)).toBe('It asks for the team m5-check-ann, and you can\'t reach a team of that name. Did you mean m5-check? Its title is m5-check-ann; its name is what --team takes. '
    + 'No team is chosen for you: choose one below, or deny it, and ask again with the name of one of the teams below.');
  expect(page.html).not.toMatch(/name="team" value="[^"]*" checked/);
  expect(page.html).toContain('value="team:brisket"');
  // Allowed without choosing: konnect asks for the team, and signs no one in.
  const none = await post('allow', { as: 'new-agent', agent_label: 'cli' });
  expect(none.res.status).toBe(400);
  expect(none.html).toContain('Choose the team to work in.');

  // A team of hers, by name, is chosen as before.
  const named = await setupPage(base, idp, client, 'konjir kolab:m5-check');
  expect(named.page.html).toContain('value="team:m5-check" checked');
  expect(named.page.html).not.toContain('you can&#39;t reach');

  // Locked to an agent and team (konjir login --agent): it can't be allowed, and says why, naming hers.
  const locked = await setupPage(base, idp, client, 'konjir team:m5-check-ann agent:ann-pm');
  expect(locked.page.html).not.toContain('value="allow"');
  expect(said(locked.page.html)).toBe('This sign-in can\'t be allowed: it asks to work in the team m5-check-ann, and you can\'t reach a team of that name. Did you mean m5-check? Its title is m5-check-ann; its name is what --team takes. '
    + 'Yours: brisket, m5-check (titled "m5-check-ann"). Deny it, then check the app\'s configuration, or run konjir connect again.');
  // Someone else's team of that name is no different: nothing says it exists.
  await konnect.addActor('rae', { by: 'system' });
  await konnect.createTeam('raes', { owner: 'rae', by: 'system' });
  const theirs = await setupPage(base, idp, client, 'konjir kolab:raes');
  expect(said(theirs.page.html)).toMatch(/^It asks for the team raes, and you can't reach a team of that name\. No team is chosen for you/);
});

test('the web sign-in page\'s new-team form says which box is the name konjir connect --team takes, and an empty title takes the name', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  const { page } = await setupPage(base, idp, client, 'konjir');
  expect(page.html).toContain('<strong>Name</strong>: its address, unique on this server, the one <code>konjir connect --team</code> takes. Name it for what the team is, not for yourself.');
  // No name is suggested: the person's login would make a team named after them.
  expect(page.html).toMatch(/<input type="text" name="new_team_name" value=""/);
  expect(page.html).toContain('<strong>Title</strong>: what people read. Leave it empty to use the name.');
  // A new team with its title left empty, from a sign-in of its own.
  const browser = new Browser(base);
  idp.next(ANN);
  const u = new URL('/oauth/authorize', base);
  u.search = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: CB, state: 'st', code_challenge: s256(VERIFIER), code_challenge_method: 'S256', resource: `${base}/mcp`, scope: 'konjir' }).toString();
  const shown = await browser.go(u);
  const f = (name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(shown.html)?.[1] ?? '';
  const done = await browser.go('/oauth/consent', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf: f('csrf'), sign_in: f('sign_in'), decision: 'allow', as: 'new-agent', agent_label: 'cli', team: '@new', new_team_name: 'linkly-ann', new_team_title: '' }).toString(),
  });
  expect(done.left?.searchParams.get('code')).toBeTruthy();
  expect((await konnect.db.query(`select title from team where id = 'linkly-ann'`)).rows).toStrictEqual([{ title: 'linkly-ann' }]);
});

test('a Deny while Allow is being carried out is refused, and a setup that made agents always counts toward the rate: Deny and Allow at once, either way', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  const bindingOf = (browser: Browser) => [...browser.cookies].find(([k]) => k.startsWith('konjir_oauth_'))![1];
  const madeAgent = async (label: string) => (await konnect.listActors({ owner: 'ann' })).some((a) => a.id === `ann-${label}`);
  // Every agent a setup made is in a setup's row, so the rate sees it.
  const allCounted = async () => expect((await konnect.db.query(`select count(*)::int as n from actor a where a.owner_id = 'ann' and not exists (select 1 from oauth_setup s where s.person_id = 'ann' and s.agents @> jsonb_build_array(jsonb_build_object('agent', a.id)))`)).rows[0]).toStrictEqual({ n: 0 });
  // Which of two calls at once lands first is the scheduler's to say (on PGlite, always Allow), so
  // each order is driven in turn. Deny landing while Allow is under way: Allow is held once it has
  // claimed the sign-in, at its plan, until the Deny is answered.
  {
    const { page, browser, field, post } = await setupPage(base, idp, client, setupScope('race-0', ['r0']));
    expect(page.html).toContain('value="allow"');
    const binding = bindingOf(browser);
    const plan = konnect.setupPlan.bind(konnect);
    let reached!: () => void;
    const atPlan = new Promise<void>((r) => { reached = r; });
    let go!: () => void;
    const held = new Promise<void>((r) => { go = r; });
    konnect.setupPlan = async (...args) => { konnect.setupPlan = plan; reached(); await held; return plan(...args); };
    const allow = konnect.consentSetup(binding, field('csrf'), field('shown'));
    try {
      // An Allow that ends, or fails, before its plan says so, rather than leaving the test waiting.
      await Promise.race([atPlan, allow.then(() => { throw new Error('Allow never reached its plan'); })]);
      // Claimed: the Deny declines nothing, there is no page for it, and the browser is told so.
      expect(await konnect.declineAuthorization(binding, field('csrf'))).toBeUndefined();
      expect(await konnect.pendingAuthorization(binding)).toBeUndefined();
      const refused = await post('deny');
      expect(refused.res.status).toBe(400);
      expect(refused.html).toContain('This sign-in is being allowed right now');
    } finally {
      go();
    }
    // Allowed: the setup is recorded.
    await expect(allow).resolves.toMatchObject({ code: expect.any(String) });
    expect(await madeAgent('r0')).toBe(true);
    await allCounted();
  }
  // Deny first: Allow is refused, nothing is made, and no setup is recorded.
  {
    const { browser, field } = await setupPage(base, idp, client, setupScope('race-1', ['r1']));
    const binding = bindingOf(browser);
    expect(await konnect.declineAuthorization(binding, field('csrf'))).toMatchObject({ redirectUri: CB });
    await expect(konnect.consentSetup(binding, field('csrf'), field('shown'))).rejects.toThrow('this sign-in expired or was already used');
    expect(await madeAgent('r1')).toBe(false);
    expect((await konnect.db.query(`select count(*)::int as n from oauth_setup`)).rows[0]).toStrictEqual({ n: 1 });
  }
  // And at once, as a browser and a second tab might: on Postgres either may land first, and
  // whichever does, the other is refused and every agent made is counted.
  {
    const { browser, field } = await setupPage(base, idp, client, setupScope('race-2', ['r2']));
    const binding = bindingOf(browser);
    const [allow, deny] = await Promise.allSettled([konnect.consentSetup(binding, field('csrf'), field('shown')), konnect.declineAuthorization(binding, field('csrf'))]);
    if (allow.status === 'fulfilled') expect(deny).toStrictEqual({ status: 'fulfilled', value: undefined });
    else expect(deny.status === 'fulfilled' && deny.value).toBeTruthy();
    expect(await madeAgent('r2')).toBe(allow.status === 'fulfilled');
    await allCounted();
  }
});

test('two setups at once can\'t both pass the rate: at the third, of two posted together one makes its agent and the other is refused', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  for (const k of ['one', 'two']) expect((await allowSetup(base, idp, client, setupScope(k, [k]))).used.status).toBe(200);
  const a = await setupPage(base, idp, client, setupScope('one', ['x']));
  const b = await setupPage(base, idp, client, setupScope('one', ['y']));
  const both = await Promise.all([a.post('allow'), b.post('allow')]);
  expect(both.filter((d) => d.left?.searchParams.get('code'))).toHaveLength(1);
  const other = both.find((d) => !d.left)!;
  expect(other.res.status).toBe(400);
  expect(other.html).toContain('you ran 3 setups that made agents in the last 10 minutes');
  expect((await konnect.listActors({ owner: 'ann' })).map((x) => x.id).filter((id) => id === 'ann-x' || id === 'ann-y')).toHaveLength(1);
  expect((await konnect.db.query(`select count(*)::int as n from oauth_setup where made_agents > 0`)).rows[0]).toStrictEqual({ n: 3 });
});

test('Allow carries out what the page showed: a setup that changed since (its team made meanwhile) is refused, and nothing is made', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  const { page, post } = await setupPage(base, idp, client, setupScope('anns', ['pm']));
  expect(listed(page.html)).toStrictEqual(['anns: New: made now, private, yours', 'ann-pm: New: made now']);
  // Meanwhile the team is made, in another tab, say: the page showed it new.
  await konnect.makeOwnTeam('ann', 'anns', 'Ann\'s');
  const done = await post('allow');
  expect(done.res.status).toBe(400);
  expect(done.html).toContain('the setup changed since this page was shown: deny it, and run konjir connect again');
  expect(await konnect.listActors({ owner: 'ann' })).toStrictEqual([]);
  // Without the digest at all (a hand-made form): refused the same.
  const bare = await setupPage(base, idp, client, setupScope('anns', ['pm']));
  expect((await bare.post('allow', { shown: '' })).html).toContain('the setup changed since this page was shown');
  expect((await konnect.db.query(`select count(*)::int as n from oauth_setup`)).rows[0]).toStrictEqual({ n: 0 });
});

test('Allow posted for a hosted client\'s setup is refused at consent too, and makes nothing', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const hosted = await register(base, ['https://app.example/cb']);
  const { page, post } = await setupPage(base, idp, hosted, setupScope('anns', ['pm']), { redirect: 'https://app.example/cb' });
  expect(page.html).not.toContain('value="allow"');
  const done = await post('allow');
  expect(done.res.status).toBe(400);
  expect(done.html).toContain('a setup is only for an app on your own computer');
  expect(await konnect.listActors({ owner: 'ann' })).toStrictEqual([]);
  expect((await konnect.db.query(`select count(*)::int as n from team where id = 'anns'`)).rows[0]).toStrictEqual({ n: 0 });
});

test('a setup\'s code replayed before its token is used: the token it bought does nothing, and no agent is signed in', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const client = await register(base);
  const { done } = await setupPage(base, idp, client, setupScope('anns', ['pm']), { decision: 'allow' });
  const code = done!.left!.searchParams.get('code')!;
  const first = await tokenFor(base, client, code);
  expect(first.status).toBe(200);
  expect((await tokenFor(base, client, code)).status).toBe(400);
  expect((await useSetup(base, first.body.access_token, client)).body.error).toBe('invalid_grant');
  expect((await konnect.db.query(`select count(*)::int as n from oauth_grant`)).rows[0]).toStrictEqual({ n: 0 });
});

test('an agent its person removed from the team is signed out there for good, its refresh token renewing nothing; set up again by its label, it is granted and signed in afresh', async () => {
  const konnect = await openKonnect();
  const { base, mcp, idp } = await serve(konnect);
  const client = await register(base);
  const first = await allowSetup(base, idp, client, setupScope('anns', ['pm']));
  const agent = first.used.body.agents[0];
  expect(await initialize(mcp, agent.access_token!)).toBe(200);
  const ann = await konnect.openSession('ann', { team: 'anns' });

  expect(await konnect.removeOwnAgent(ann, 'pm')).toStrictEqual({ team: 'anns', removed: 'ann-pm', label: 'pm', revoked: 1, ended: 1 });
  expect(await initialize(mcp, agent.access_token!)).toBe(401);
  const refresh = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: agent.refresh_token!, client_id: client }).toString() });
  expect(refresh.status).toBe(400);
  expect(await konnect.access('ann-pm', 'anns')).toMatchObject({ level: null });

  // The same label set up again: the same agent, granted and signed in afresh.
  const again = await allowSetup(base, idp, client, setupScope('anns', ['pm']));
  expect(again.used.body.agents[0]).toMatchObject({ agent: 'ann-pm', made: false });
  expect(await initialize(mcp, again.used.body.agents[0].access_token!)).toBe(200);
  expect(await konnect.access('ann-pm', 'anns')).toMatchObject({ level: 'write' });
});

test('every client, whatever it registered as, is told to run konjir connect, as published konnect reads it (step 1b)', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  await konnect.addActor('rae', { by: 'system' });
  await konnect.createTeam('raes', { owner: 'rae', by: 'system' });
  const unesc = (s: string) => s.replace(/&#39;/g, '\'');
  for (const [name, cmd] of [['kolab connect', 'konjir'], ['kolab channel (Claude Code)', 'konjir'], ['konjir connect', 'konjir'], ['konjir channel (Claude Code)', 'konjir'], ['konnect agent', 'konjir'], ['kolabs', 'konjir']] as const) {
    const client = await register(base, [CB], name);
    // The setup page: who should have run what, and why it can't be allowed.
    const { page, done } = await setupPage(base, idp, client, setupScope('raes', ['pm']), { decision: 'deny' });
    expect([name, page.html]).toStrictEqual([name, expect.stringContaining(`Allow it only if you just ran <code>${cmd} connect</code>.`)]);
    expect([name, page.html]).toStrictEqual([name, expect.stringContaining(`Nothing was made. Deny it; <code>${cmd} connect</code> says the same in your terminal.`)]);
    // What the app is told when it is denied, which published konnect rewrites by `run konjir connect again`.
    expect([name, done!.left!.searchParams.get('error_description')]).toStrictEqual([name, expect.stringMatching(new RegExp(`: run ${cmd} connect again with one of their names$`))]);
    // A setup token that isn't one: /oauth/setup says so, in the client's words.
    const used = await useSetup(base, 'kjs_not-a-setup-token', client);
    expect([name, used.status, used.body.error_description]).toStrictEqual([name, 400, expect.stringMatching(new RegExp(`; run ${cmd} connect again$`))]);
    // A sign-in's own page (konjir login's scope): the new team's name is what `<cmd> connect --team` takes.
    const signIn = await setupPage(base, idp, client, 'konjir');
    expect([name, unesc(signIn.page.html)]).toStrictEqual([name, expect.stringContaining(`the one <code>${cmd} connect --team</code> takes.`)]);
    expect(signIn.page.html).not.toContain('<code>kolab connect');
  }
  // Phrasing about teams is the same for every client.
  const ours = await setupPage(base, idp, await register(base, [CB], 'konjir connect'), setupScope('raes', ['pm']));
  expect(unesc(ours.page.html)).toContain('a team named raes already exists, and you can\'t reach it: team names are unique across Konjir.');
});
