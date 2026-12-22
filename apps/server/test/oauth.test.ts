// konnect as an OAuth 2.1 authorization server (D55), over HTTP, with a stub identity provider in
// place of GitHub: discovery, registration, PKCE, redirect URIs, state and CSRF, consent, tokens,
// expiry, refresh and revocation, and the web interface signing in through it.
import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect, people, rejection, setup } from '@konjir/engine/testing';
import { StubIdentity, isPinnedNpmSpec, startServer } from '../src/server.js';

const CB = 'http://127.0.0.1:9/cb';
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');

async function serve(konnect: Konnect, opts: { identity?: StubIdentity | null; handIssuedTokens?: boolean; webTokenSignIn?: boolean } = {}) {
  const identity = opts.identity === null ? undefined : opts.identity ?? new StubIdentity();
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity, handIssuedTokens: opts.handIssuedTokens, webTokenSignIn: opts.webTokenSignIn });
  closeAtEnd(server);
  return { base: new URL(server.url).origin, mcp: server.url, idp: identity as StubIdentity };
}

/** A browser: a cookie jar (paths aside), following redirects within konnect, stopping at one that leaves it. */
class Browser {
  readonly cookies = new Map<string, string>();
  /** Each cookie's Set-Cookie as last sent, attributes and all. */
  readonly setCookie = new Map<string, string>();
  /** The sign-in each consent form shown names, by its token: the form sends it back. */
  readonly signIns = new Map<string, string>();
  constructor(readonly base: string) {}
  private keep(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const kv = c.split(';')[0];
      const name = kv.slice(0, kv.indexOf('=')).trim();
      const value = kv.slice(kv.indexOf('=') + 1).trim();
      if (!value || /max-age=0/i.test(c)) this.cookies.delete(name); else this.cookies.set(name, value);
      this.setCookie.set(name, c);
    }
  }
  async fetch(url: string | URL, init: RequestInit = {}) {
    const headers = { ...(init.headers as Record<string, string> | undefined), cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    const res = await fetch(new URL(url, this.base), { ...init, headers, redirect: 'manual' });
    this.keep(res);
    if (res.headers.get('content-type')?.startsWith('text/html')) {
      const html = await res.clone().text();
      const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1];
      const signIn = /name="sign_in" value="([^"]+)"/.exec(html)?.[1];
      if (csrf && signIn) this.signIns.set(csrf, signIn);
    }
    return res;
  }
  async go(url: string | URL, init?: RequestInit): Promise<{ res: Response; at: URL; left?: URL }> {
    let at = new URL(url, this.base);
    let res = await this.fetch(at, init);
    for (let i = 0; i < 10 && res.status >= 300 && res.status < 400; i++) {
      const next = new URL(res.headers.get('location')!, at);
      if (next.origin !== new URL(this.base).origin) return { res, at, left: next };
      at = next;
      res = await this.fetch(next);
    }
    return { res, at };
  }
  /** A consent form as the page sends it: with the sign-in it names. */
  form(form: Record<string, string>) { return { sign_in: this.signIns.get(form.csrf) ?? '', ...form }; }
  /** Submits the consent page's form, as the page would: from konnect's origin, urlencoded. */
  consent(form: Record<string, string>) {
    return this.go('/oauth/consent', {
      method: 'POST', headers: { origin: this.base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(this.form(form)).toString(),
    });
  }
}

/** konjir_whoami as a browser's page asks it, with the session cookie (mcp-cookie.ts): its status, and who it says. */
async function whoami(browser: Browser) {
  const res = await browser.fetch('/mcp', {
    method: 'POST',
    headers: { origin: browser.base, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'konjir_whoami' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_whoami', arguments: {}, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }),
  });
  const text = await res.text();
  if (res.status !== 200) return { status: res.status, me: undefined };
  const body = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result: { structuredContent: Record<string, unknown> } };
  return { status: res.status, me: body.result.structuredContent };
}

const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? '';

async function register(base: string, redirectUris = [CB]) {
  const r = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Test harness', redirect_uris: redirectUris, grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' }) });
  return { status: r.status, body: await r.json() as { client_id: string; error?: string; error_description?: string } };
}

function authorizeUrl(base: string, client: string, p: { verifier?: string; state?: string; redirect?: string; scope?: string; method?: string; challenge?: string | null; extra?: Record<string, string> } = {}) {
  const u = new URL('/oauth/authorize', base);
  const q: Record<string, string> = {
    response_type: 'code', client_id: client, redirect_uri: p.redirect ?? CB, state: p.state ?? 'client-state',
    code_challenge_method: p.method ?? 'S256', resource: `${base}/mcp`,
  };
  if (p.challenge !== null) q.code_challenge = p.challenge ?? s256(p.verifier ?? 'v'.repeat(43));
  if (p.scope) q.scope = p.scope;
  Object.assign(q, p.extra ?? {});
  u.search = new URLSearchParams(q).toString();
  return u;
}

const token = (base: string, form: Record<string, string>) => fetch(`${base}/oauth/token`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(),
}).then(async (r) => ({ status: r.status, cache: r.headers.get('cache-control'), body: await r.json() as Record<string, string> }));

const initialize = (mcp: string, bearer?: string) => fetch(mcp, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } }),
});

/** Signs `who` in at the stub and returns the consent page, its token and the browser. */
async function toConsent(base: string, idp: StubIdentity, client: string, who: { subject: string; login: string; name?: string }, p: Parameters<typeof authorizeUrl>[2] = {}) {
  const browser = new Browser(base);
  idp.next(who);
  const { res } = await browser.go(authorizeUrl(base, client, p));
  const html = await res.text();
  return { browser, html, status: res.status, csrf: csrfOf(html) };
}

test('discovery: /mcp challenges with its protected-resource metadata, which names konnect as its authorization server', async () => {
  const { konnect } = await setup();
  const { base, mcp } = await serve(konnect);
  const r = await initialize(mcp);
  expect(r.status).toBe(401);
  expect(r.headers.get('www-authenticate')).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  expect(prm).toStrictEqual({ resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ['header'], resource_name: 'konnect' });
  const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  expect(as).toMatchObject({
    issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`, code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    grant_types_supported: ['authorization_code', 'refresh_token'], authorization_response_iss_parameter_supported: true,
  });
  // Without an identity provider there is no OAuth to discover.
  const none = await serve(await openKonnect(), { identity: null });
  expect((await fetch(`${none.base}/.well-known/oauth-authorization-server`)).status).toBe(404);
});

test('a person signs up with the identity provider, consents, and their client gets short-lived tokens that refresh, reach /mcp, and revoke', async () => {
  const { konnect } = await setup();
  const { base, mcp, idp } = await serve(konnect);
  const reg = await register(base);
  expect(reg.status).toBe(201);
  expect(reg.body).toMatchObject({ client_id: expect.stringMatching(/^kjcl_/), token_endpoint_auth_method: 'none', redirect_uris: [CB] });
  const client = reg.body.client_id;
  const verifier = randomBytes(32).toString('base64url');

  const c = await toConsent(base, idp, client, { subject: '501', login: 'Zed', name: 'Zed Z' }, { verifier, scope: 'konjir role:engineer' });
  expect(c.status).toBe(200);
  expect(c.html).toContain('Welcome: you are <code>zed</code> here');
  expect(c.html).toContain('Test harness');
  expect(c.html).not.toContain('name="role"');   // the role an older client's scope names is ignored
  expect(c.csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const done = await c.browser.consent({ csrf: c.csrf, decision: 'allow', as: 'new-agent', agent_label: 'harness', team: '@new', new_team_name: 'zeds', new_team_title: 'Zed\'s' });
  expect(done.left?.origin + done.left!.pathname).toBe(CB);
  expect(done.left!.searchParams.get('state')).toBe('client-state');
  expect(done.left!.searchParams.get('iss')).toBe(base);   // RFC 9207
  const code = done.left!.searchParams.get('code')!;
  expect(code).toMatch(/^kjc_/);

  const t = await token(base, { grant_type: 'authorization_code', client_id: client, code, redirect_uri: CB, code_verifier: verifier, resource: `${base}/mcp` });
  expect(t.status).toBe(200);
  expect(t.cache).toBe('no-store');
  expect(t.body).toMatchObject({ token_type: 'Bearer', expires_in: 900, scope: 'konjir team:zeds kolab:zeds agent:zed-harness' });
  expect(await konnect.sessionInfo(t.body.access_token)).toMatchObject({ actor: 'zed-harness', kind: 'agent', owner: 'zed', team: 'zeds' });
  expect((await initialize(mcp, t.body.access_token)).status).toBe(200);

  // Expired: /mcp refuses it, and a refresh brings a new one.
  await konnect.db.query(`update session set expires_at = now() - interval '1 second' where actor_id = 'zed-harness' and ended_at is null`);
  expect((await initialize(mcp, t.body.access_token)).status).toBe(401);
  const r = await token(base, { grant_type: 'refresh_token', client_id: client, refresh_token: t.body.refresh_token });
  expect(r.status).toBe(200);
  expect(r.body.refresh_token).not.toBe(t.body.refresh_token);
  expect((await initialize(mcp, r.body.access_token)).status).toBe(200);
  expect((await initialize(mcp, t.body.access_token)).status).toBe(401);

  // Revoked: the session ends.
  const rv = await fetch(`${base}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: r.body.refresh_token, client_id: client }).toString() });
  expect(rv.status).toBe(200);
  expect((await initialize(mcp, r.body.access_token)).status).toBe(401);
  expect((await token(base, { grant_type: 'refresh_token', client_id: client, refresh_token: r.body.refresh_token })).body.error).toBe('invalid_grant');
  // No secret konnect issued is stored.
  const dump = JSON.stringify((await konnect.db.query(`select * from session`)).rows) + JSON.stringify((await konnect.db.query(`select * from oauth_code`)).rows)
    + JSON.stringify((await konnect.db.query(`select * from oauth_refresh_token`)).rows) + JSON.stringify((await konnect.db.query(`select * from oauth_request`)).rows);
  for (const secret of [code, t.body.access_token, t.body.refresh_token, r.body.access_token, r.body.refresh_token, c.csrf]) expect(dump).not.toContain(secret);
});

test('the scope preselects the agent and team on the consent page, only among the person\'s own choices; an agent not theirs is ignored, and the form is still the authority (D59); `as:self` is ignored from every client (D60)', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  const { actor: zed } = await konnect.signInWith({ provider: 'stub', subject: '601', login: 'zed' });
  await konnect.grant('test', zed, 'write');
  await konnect.addOwnAgent(zed, 'pm');
  await konnect.addOwnAgent(zed, 'dev');
  await konnect.addOwnAgent('bob', 'eng');
  await konnect.addOwnAgent(zed, 'gone');
  await konnect.archive({ actor: 'zed-gone' });
  const shown = async (scope: string) => (await toConsent(base, idp, client, { subject: '601', login: 'zed' }, { scope }));
  const checked = (html: string) => [...html.matchAll(/value="([^"]+)" checked/g)].map((m) => m[1]);

  // Its agent and team, as an older client names them (`kolab:`, no role): both arrive chosen, among the rest. (`team:` and an agent lock the page: below.)
  const c = await shown('konjir kolab:test agent:zed-dev');
  expect(checked(c.html)).toStrictEqual(['agent:zed-dev', 'team:test']);
  expect(c.html).toContain('value="agent:zed-pm"');
  expect(c.html).toContain('value="self"');
  const done = await c.browser.consent({ csrf: c.csrf, decision: 'allow', as: 'agent:zed-dev', team: 'team:test' });
  expect(done.left?.searchParams.get('code')).toMatch(/^kjc_/);

  // `as:self` preselects nothing, from any client (D60): not from an app on the person's own machine
  // (every redirect URI loopback, as the konnect CLI's), nor a hosted one. A new agent is the default
  // for a client new to the person; the person chooses Yourself by hand.
  for (const uris of [[CB], ['https://app.example.com/cb'], [CB, 'https://app.example.com/cb']]) {
    const other = (await register(base, uris)).body.client_id;
    const h = await toConsent(base, idp, other, { subject: '601', login: 'zed' }, { scope: 'konjir as:self role:product', redirect: uris.at(-1) });
    expect(checked(h.html)).toStrictEqual(['new-agent', 'team:test']);
    expect(h.html).not.toContain('asks to act as you');
  }
  // An agent that isn't the person's (another's, an archived one of theirs, or none at all) is ignored:
  // never named on the page, and the page's own default stands.
  for (const other of ['bob-eng', 'zed-gone', 'zed-nobody']) {
    const o = await shown(`konjir kolab:test agent:${other}`);
    expect(o.html).not.toContain(other);
    expect(checked(o.html)).toStrictEqual(['new-agent', 'team:test']);
    // Submitting it anyway is refused: the consent page checks whose agent it is, as before.
    const refused = await o.browser.consent({ csrf: o.csrf, decision: 'allow', as: `agent:${other}`, team: 'team:test' });
    expect([refused.res.status, refused.left]).toStrictEqual([400, undefined]);
    expect(await refused.res.text()).toContain(`no agent ${other} of yours`);
  }
  // A consent form with no `as` from an MCP client defaults to a new agent of theirs, never to the person.
  await konnect.db.query(`update actor set created_at = now() - interval '1 hour' where owner_id = $1`, [zed]);   // past the 3-in-10-minutes rate
  const bare = await shown('konjir kolab:test');
  const made = await bare.browser.consent({ csrf: bare.csrf, decision: 'allow', team: 'team:test', agent_label: 'bare' });
  expect(made.left?.searchParams.get('code')).toMatch(/^kjc_/);
  expect(await konnect.actor('zed-bare')).toMatchObject({ kind: 'agent', owner: zed });
  // A team the person can't reach: the page says so, and preselects no other team in its place (D106).
  const elsewhere = await shown('konjir kolab:elsewhere agent:zed-pm');
  expect(checked(elsewhere.html)).toStrictEqual(['agent:zed-pm']);
  expect(elsewhere.html).toContain('It asks for the team elsewhere, and you can&#39;t reach a team of that name. No team is chosen for you');
  // A word that can't be a team's name is never repeated on the page.
  const odd = await shown('konjir kolab:Call-+1-555-0100');
  expect(odd.html).not.toContain('555');
  expect(odd.html).toContain('It asks for a team you can&#39;t reach. No team is chosen for you');
  // Yourself, chosen by hand, is still the person's to choose.
  const byHand = await shown('konjir as:self kolab:test');
  expect(checked(byHand.html)).not.toContain('self');
  const mine = await byHand.browser.consent({ csrf: byHand.csrf, decision: 'allow', as: 'self', team: 'team:test' });
  expect(mine.left?.searchParams.get('code')).toMatch(/^kjc_/);
});

test('a scope naming the agent and team locks the consent page to them, as one naming the role too did: no other agent, no new agent, no Yourself, and the server refuses any other choice; "agent N of M" is display only (D97)', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  const { actor: zed } = await konnect.signInWith({ provider: 'stub', subject: '621', login: 'zed' });
  await konnect.grant('test', zed, 'write');
  await konnect.addOwnAgent(zed, 'writer');
  await konnect.addOwnAgent(zed, 'reviewer');
  await konnect.addOwnAgent('bob', 'eng');
  const LOCK = 'konjir team:test agent:zed-writer';
  // How konnect's CLI before 0.13.0 locks it: the role is ignored, and locks it as the team did.
  const OLDER_LOCK = 'konjir kolab:test role:engineer agent:zed-writer';
  const shown = async (scope: string, extra?: Record<string, string>, verifier?: string) =>
    toConsent(base, idp, client, { subject: '621', login: 'zed' }, { scope, extra, verifier });
  const title = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1];
  const heading = (html: string) => /<h1>([^]*?)<\/h1>/.exec(html)?.[1];

  // The page offers that agent and team alone, as fixed fields: nothing on it can choose anyone else.
  const c = await shown(LOCK, { step: '2', steps: '4' });
  expect(c.status).toBe(200);
  expect(title(c.html)).toBe('Sign in as zed-writer (agent 2 of 4) · konnect');
  expect(heading(c.html)).toBe('Sign in as <code>zed-writer</code> <span class="muted">(agent 2 of 4)</span>');
  expect(c.html).toContain('<strong>Agent 2 of 4.</strong>');
  expect(c.html).not.toContain('type="radio"');
  expect(c.html).not.toContain('type="text"');
  for (const absent of ['zed-reviewer', 'value="new-agent"', 'value="self"', 'agent_label', 'Yourself', '@new', 'Work as</legend>']) expect([absent, c.html.includes(absent)]).toStrictEqual([absent, false]);
  expect([...c.html.matchAll(/<input type="hidden" name="(as|team|role)" value="([^"]+)">/g)].map((m) => `${m[1]}=${m[2]}`)).toStrictEqual(['as=agent:zed-writer', 'team=team:test']);
  expect(c.html).toContain('<button class="primary" type="submit" name="decision" value="allow">Allow as zed-writer</button>');

  // The server holds to it: any other agent, a new agent, Yourself or another team is refused,
  // the page shown again, nothing made, and the sign-in still good for the agent it names.
  for (const other of <Record<string, string>[]>[
    { as: 'agent:zed-reviewer' }, { as: 'self' }, { as: 'new-agent', agent_label: 'sneak' }, { as: 'agent:bob-eng' },
    { team: '@new', new_team_name: 'zeds', new_team_title: 'Zed' },
  ]) {
    const refused = await c.browser.consent({ csrf: c.csrf, decision: 'allow', as: 'agent:zed-writer', team: 'team:test', ...other });
    expect([JSON.stringify(other), refused.res.status, refused.left]).toStrictEqual([JSON.stringify(other), 400, undefined]);
    const html = await refused.res.text();
    expect(html).toContain('this sign-in is for zed-writer only, in team test: allow that, or deny it');
    expect(html).not.toContain('type="radio"');
  }
  expect((await konnect.listActors({ owner: zed })).map((a) => a.id).sort()).toStrictEqual(['zed-reviewer', 'zed-writer']);
  expect((await konnect.db.query(`select count(*)::int as n from team where id = 'zeds'`)).rows[0]).toStrictEqual({ n: 0 });
  // The same page, with no `as` at all, isn't taken for a new agent either.
  const bare = await c.browser.consent({ csrf: c.csrf, decision: 'allow', team: 'team:test' });
  expect([bare.res.status, bare.left]).toStrictEqual([400, undefined]);

  // Allowed as the page says: the agent named, and the "N of M" granted nothing beyond the scope konnect gives any grant.
  const verifier = randomBytes(32).toString('base64url');
  const v = await shown(LOCK, { step: '1', steps: '2' }, verifier);
  const done = await v.browser.consent({ csrf: v.csrf, decision: 'allow', as: 'agent:zed-writer', team: 'team:test' });
  const t = await token(base, { grant_type: 'authorization_code', client_id: client, code: done.left!.searchParams.get('code')!, redirect_uri: CB, code_verifier: verifier, resource: `${base}/mcp` });
  expect([t.status, t.body.scope]).toStrictEqual([200, 'konjir team:test kolab:test agent:zed-writer']);
  expect(await konnect.sessionInfo(t.body.access_token)).toMatchObject({ actor: 'zed-writer', kind: 'agent', owner: zed, team: 'test' });

  // "N of M" only when both are whole numbers 1 to 99, N no more than M; otherwise the page just names the agent.
  for (const [step, steps] of [['5', '4'], ['0', '4'], ['1', '100'], ['x', '2'], ['1.5', '2'], [' 1', '2'], ['01', '2']]) {
    const page = await shown(LOCK, { step, steps });
    expect([step, steps, title(page.html)]).toStrictEqual([step, steps, 'Sign in as zed-writer · konnect']);
    expect(page.html).not.toContain(' of ');
  }
  // Only from an app on the person's own machine (every redirect URI http on 127.0.0.1 or [::1]):
  // a hosted client, or one with any redirect URI elsewhere, is never shown as one step of a setup.
  for (const uris of [['https://app.example.com/cb'], [CB, 'https://app.example.com/cb'], ['http://localhost:9/cb'], ['http://[::1]:9/cb']]) {
    const hosted = (await register(base, uris)).body.client_id;
    const page = await toConsent(base, idp, hosted, { subject: '621', login: 'zed' }, { scope: LOCK, redirect: uris.at(-1), extra: { step: '2', steps: '2' } });
    const loopback = uris.every((u) => /^http:\/\/(127\.0\.0\.1|\[::1\]):/.test(u));
    expect([uris, title(page.html)]).toStrictEqual([uris, loopback ? 'Sign in as zed-writer (agent 2 of 2) · konnect' : 'Sign in as zed-writer · konnect']);
    if (!loopback) {
      expect(page.html).not.toContain('Agent 2 of 2');
      expect(page.html).not.toContain('one after another');
      expect(page.html).toContain('Allow as zed-writer');   // still locked: only "N of M" is dropped
    }
  }
  expect((await konnect.db.query(`select count(*)::int as n from oauth_request where step is not null and client_id <> $1`, [client])).rows[0]).toStrictEqual({ n: 1 });   // the [::1] one alone

  // One of one says nothing of it, and the numbers never reach the scope konnect keeps.
  expect(title((await shown(LOCK, { step: '1', steps: '1' })).html)).toBe('Sign in as zed-writer · konnect');
  expect((await konnect.db.query(`select distinct scope from oauth_request where scope is not null`)).rows).toStrictEqual([{ scope: LOCK }]);

  // An older client's lock: the same page, a `role` field it posts ignored, and the same grant.
  const older = await shown(OLDER_LOCK, {}, verifier);
  expect(older.html).toContain('<button class="primary" type="submit" name="decision" value="allow">Allow as zed-writer</button>');
  const olderDone = await older.browser.consent({ csrf: older.csrf, decision: 'allow', as: 'agent:zed-writer', team: 'team:test', role: 'engineer' });
  const o = await token(base, { grant_type: 'authorization_code', client_id: client, code: olderDone.left!.searchParams.get('code')!, redirect_uri: CB, code_verifier: verifier, resource: `${base}/mcp` });
  expect([o.status, o.body.scope]).toStrictEqual([200, 'konjir team:test kolab:test agent:zed-writer']);

  // Without `agent:` (or without its team: `kolab:` locks only beside the role, as older clients sent
  // it), the page is as it was: every agent of theirs, a new agent and Yourself, the scope only
  // preselecting (D59); "N of M" isn't shown there. (`team:` alone is a person's own sign-in.)
  for (const scope of ['konjir kolab:test role:engineer', 'konjir kolab:test agent:zed-writer', 'konjir role:engineer agent:zed-writer', '']) {
    const open = await shown(scope, { step: '1', steps: '2' });
    expect([scope, title(open.html)]).toStrictEqual([scope, 'Sign in · konnect']);
    for (const offered of ['value="agent:zed-writer"', 'value="agent:zed-reviewer"', 'value="new-agent"', 'value="self"', 'value="@new"']) expect([scope, offered, open.html.includes(offered)]).toStrictEqual([scope, offered, true]);
    expect(open.html).not.toContain('of 2');
  }

  // An agent that isn't a live agent of theirs: never named. A team they can't reach: said so, with
  // the teams they do reach (D106), never offered. Nothing to allow but Deny.
  for (const [scope, why, hidden] of [
    ['konjir team:test agent:bob-eng', 'it asks to work as an agent that isn\'t a live agent of yours', 'bob-eng'],
    ['konjir kolab:test role:product agent:zed-nobody', 'it asks to work as an agent that isn\'t a live agent of yours', 'zed-nobody'],
    ['konjir kolab:elsewhere role:product agent:zed-writer', 'it asks to work in the team elsewhere, and you can&#39;t reach a team of that name. Yours: test', 'kolab:elsewhere'],
  ] as const) {
    const o = await shown(scope, { step: '3', steps: '4' });
    expect([scope, title(o.html)]).toStrictEqual([scope, 'Sign-in can&#39;t be allowed (agent 3 of 4) · konnect']);
    expect(o.html).toContain(`This sign-in can't be allowed: ${why}.`);
    expect(o.html).not.toContain(hidden);
    expect(o.html).not.toContain('value="allow"');
    expect(o.html).not.toContain('type="radio"');
    const refused = await o.browser.consent({ csrf: o.csrf, decision: 'allow', as: 'new-agent', agent_label: 'fallback', team: 'team:test' });
    expect([refused.res.status, refused.left]).toStrictEqual([400, undefined]);
    // Deny still tells the app.
    const denied = await o.browser.consent({ csrf: o.csrf, decision: 'deny' });
    expect(denied.left?.searchParams.get('error')).toBe('access_denied');
  }

  // A label names the person's agent <person>-<label>, as konjir login --agent takes it (API26):
  // the page is locked to zed-writer, and konnect holds the sign-in to it.
  const labelled = await shown('konjir team:test agent:writer');
  expect(title(labelled.html)).toBe('Sign in as zed-writer · konnect');
  const sneaked = await labelled.browser.consent({ csrf: labelled.csrf, decision: 'allow', as: 'agent:zed-reviewer', team: 'team:test' });
  expect([sneaked.res.status, sneaked.left]).toStrictEqual([400, undefined]);
  expect(await sneaked.res.text()).toContain('this sign-in is for zed-writer only, in team test');
  const byLabel = await labelled.browser.consent({ csrf: labelled.csrf, decision: 'allow', as: 'agent:zed-writer', team: 'team:test' });
  expect(byLabel.res.status).toBe(303);
  expect(byLabel.left?.searchParams.get('code')).toMatch(/^kjc_/);
  // Without the team, it only preselects. A label of someone else's agent names nothing of theirs.
  expect((await shown('konjir agent:reviewer')).html).toContain('value="agent:zed-reviewer" checked');
  expect((await shown('konjir agent:eng')).html).not.toContain('value="agent:bob-eng"');
  expect((await konnect.listActors({ owner: zed })).map((a) => a.id).sort()).toStrictEqual(['zed-reviewer', 'zed-writer']);
});

test('namedAgent: the person\'s agent of that name, else their <person>-<name>, else the name as it was (API26)', async () => {
  const { namedAgent } = await import('@konjir/engine');
  expect(namedAgent('zed-writer', 'zed', ['zed-writer'])).toBe('zed-writer');
  expect(namedAgent('writer', 'zed', ['zed-writer'])).toBe('zed-writer');
  // An agent whose own name is the label wins over <person>-<label>.
  expect(namedAgent('writer', 'zed', ['writer', 'zed-writer'])).toBe('writer');
  expect(namedAgent('nobody', 'zed', ['zed-writer'])).toBe('nobody');
});

test('the consent page tells a Konjir admin, on the Yourself option, that the app can run every admin verb as them; it tells no one else, and adds no step (D111)', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  const zed = { subject: '602', login: 'zed' };
  const { actor } = await konnect.signInWith({ provider: 'stub', ...zed });
  await konnect.grant('test', actor, 'write');
  const yourself = (html: string) => /<label class="opt"><input type="radio" name="as" value="self".*?<\/label>/.exec(html)?.[0] ?? '';

  const before = await toConsent(base, idp, client, zed);
  expect(yourself(before.html)).toContain('Yourself');
  expect(before.html).not.toContain('Konjir admin');

  await konnect.makeAdmin(actor);
  const after = await toConsent(base, idp, client, zed);
  expect(yourself(after.html)).toContain('You are a Konjir admin: this app can run every admin verb as you.');
  // Information only: the same form, with the same fields and buttons.
  const controls = (html: string) => [...html.matchAll(/<(?:input|button|select)\b[^>]*\bname="([^"]+)"/g)].map((m) => m[1]);
  expect(controls(after.html)).toStrictEqual(controls(before.html));

  // Removed, it says nothing again.
  await konnect.removeAdmin(actor);
  expect((await toConsent(base, idp, client, zed)).html).not.toContain('Konjir admin');
});

test('an agent signed in now is marked on the consent page, since choosing it ends that session; a client new to the person preselects a new agent, one signing in again its own agent unless the person revoked it or it is signed in through another client, and the scope still names one (ENF4, D59)', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const { actor: zed } = await konnect.signInWith({ provider: 'stub', subject: '611', login: 'zed' });
  await konnect.grant('test', zed, 'write');
  await konnect.addOwnAgent(zed, 'agent');
  await konnect.addOwnAgent(zed, 'spare');
  const checked = (html: string) => [...html.matchAll(/value="([^"]+)" checked/g)].map((m) => m[1]);
  const option = (html: string, agent: string) => new RegExp(`value="agent:${agent}"[^]*?</label>`).exec(html)?.[0] ?? '';
  const ENDS = 'Signed in elsewhere now: choosing it here ends that session.';

  // OpenCode signs zed-agent in: a grant, and a session that is open now.
  const opencode = (await register(base)).body.client_id;
  const verifier = randomBytes(32).toString('base64url');
  const first = await toConsent(base, idp, opencode, { subject: '611', login: 'zed' }, { verifier, scope: 'konjir kolab:test' });
  expect(first.html).not.toContain(ENDS);
  expect(checked(first.html)).toStrictEqual(['new-agent', 'team:test']);   // never an agent of theirs the client didn't name
  const done = await first.browser.consent({ csrf: first.csrf, decision: 'allow', as: 'agent:zed-agent', team: 'team:test' });
  const t = await token(base, { grant_type: 'authorization_code', client_id: opencode, code: done.left!.searchParams.get('code')!, redirect_uri: CB, code_verifier: verifier, resource: `${base}/mcp` });
  expect(t.status).toBe(200);

  // A CLI, registering for the first time: a new agent is chosen, and zed-agent says choosing it ends its session.
  const cli = (await register(base)).body.client_id;
  const c = await toConsent(base, idp, cli, { subject: '611', login: 'zed' }, { scope: 'konjir kolab:test' });
  expect(checked(c.html)).toStrictEqual(['new-agent', 'team:test']);
  expect(option(c.html, 'zed-agent')).toContain(ENDS);
  expect(option(c.html, 'zed-spare')).not.toContain(ENDS);
  // OpenCode signing in again gets the agent it was granted before: its own session, which it renews.
  const again = await toConsent(base, idp, opencode, { subject: '611', login: 'zed' }, { scope: 'konjir kolab:test' });
  expect(checked(again.html)).toStrictEqual(['agent:zed-agent', 'team:test']);
  // The scope naming it still preselects it (D59), marked all the same; chosen, it signs zed-agent in through the CLI.
  const cliVerifier = randomBytes(32).toString('base64url');
  const named = await toConsent(base, idp, cli, { subject: '611', login: 'zed' }, { verifier: cliVerifier, scope: 'konjir kolab:test agent:zed-agent' });
  expect(checked(named.html)).toStrictEqual(['agent:zed-agent', 'team:test']);
  expect(option(named.html, 'zed-agent')).toContain(ENDS);
  const moved = await named.browser.consent({ csrf: named.csrf, decision: 'allow', as: 'agent:zed-agent', team: 'team:test' });
  const ct = await token(base, { grant_type: 'authorization_code', client_id: cli, code: moved.left!.searchParams.get('code')!, redirect_uri: CB, code_verifier: cliVerifier, resource: `${base}/mcp` });
  expect(ct.status).toBe(200);
  // Now zed-agent is signed in through the CLI: OpenCode, signing in again, gets a new agent, not the one it would take back.
  const taken = await toConsent(base, idp, opencode, { subject: '611', login: 'zed' }, { scope: 'konjir kolab:test' });
  expect(checked(taken.html)).toStrictEqual(['new-agent', 'team:test']);
  expect(option(taken.html, 'zed-agent')).toContain(ENDS);
  // The CLI's grant revoked by the person: its session is over, nothing is marked, and the CLI's next sign-in doesn't take zed-agent back.
  const rv = await fetch(`${base}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: ct.body.refresh_token, client_id: cli }).toString() });
  expect(rv.status).toBe(200);
  const after = await toConsent(base, idp, cli, { subject: '611', login: 'zed' }, { scope: 'konjir kolab:test' });
  expect(after.html).not.toContain(ENDS);
  expect(checked(after.html)).toStrictEqual(['new-agent', 'team:test']);
  // OpenCode's grant still stands, and zed-agent is signed in nowhere now: OpenCode gets it back.
  expect(checked((await toConsent(base, idp, opencode, { subject: '611', login: 'zed' }, { scope: 'konjir kolab:test' })).html)).toStrictEqual(['agent:zed-agent', 'team:test']);
});

test('PKCE is required, S256 only, and the verifier must match; a refused request is a page, never a redirect', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  for (const p of [{ challenge: null }, { method: 'plain' }, { challenge: 'short' }]) {
    const { res, left } = await new Browser(base).go(authorizeUrl(base, client, p));
    expect([res.status, left, (await res.text()).includes('PKCE is required')]).toStrictEqual([400, undefined, true]);
  }
  const bad = authorizeUrl(base, client);
  bad.searchParams.set('response_type', 'token');
  expect([(await new Browser(base).go(bad)).res.status, (await new Browser(base).go(bad)).left]).toStrictEqual([400, undefined]);
  await konnect.grant('test', 'alice', 'write');
  const verifier = randomBytes(32).toString('base64url');
  const c = await toConsent(base, idp, client, { subject: '502', login: 'yan' }, { verifier });
  await konnect.grant('test', 'yan', 'write');
  const { left } = await c.browser.consent({ csrf: c.csrf, decision: 'allow', as: 'self', team: 'team:test' });
  const code = left!.searchParams.get('code')!;
  const wrong = await token(base, { grant_type: 'authorization_code', client_id: client, code, redirect_uri: CB, code_verifier: randomBytes(32).toString('base64url') });
  expect([wrong.status, wrong.body.error]).toStrictEqual([400, 'invalid_grant']);
  const right = await token(base, { grant_type: 'authorization_code', client_id: client, code, redirect_uri: CB, code_verifier: verifier });
  expect(right.status).toBe(200);
  // A code used twice revokes what it opened.
  const twice = await token(base, { grant_type: 'authorization_code', client_id: client, code, redirect_uri: CB, code_verifier: verifier });
  expect(twice.body.error).toBe('invalid_grant');
  expect(await konnect.sessionOpen(right.body.access_token)).toBe(false);
});

test('redirect URIs: registered ones only, exactly, so nothing is sent to an address the client did not register', async () => {
  const { konnect } = await setup();
  const { base } = await serve(konnect);
  for (const bad of [['http://evil.example/cb'], ['javascript:alert(1)'], [], ['https://a.example/cb#frag'], ['com.example.app:/cb'], ['http://u@localhost/cb']]) {
    expect(await register(base, bad)).toMatchObject({ status: 400, body: { error: 'invalid_redirect_uri' } });
  }
  // A trailing dot on the host is refused, and the refusal says so.
  expect(await register(base, ['https://example.com./cb'])).toMatchObject({ status: 400, body: { error: 'invalid_redirect_uri', error_description: expect.stringMatching(/its host ends in a dot, which konnect doesn't allow .*without the trailing dot/) } });
  expect((await register(base, ['https://a_b.example/cb'])).body.error_description).not.toMatch(/dot/);
  expect((await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [CB], token_endpoint_auth_method: 'client_secret_basic' }) })).status).toBe(400);
  const client = (await register(base, ['https://app.example/cb', 'http://localhost:5000/cb'])).body.client_id;
  for (const redirect of ['https://app.example/cb/../evil', 'https://app.example/cb2', 'https://evil.example/cb', 'http://127.0.0.1:5000/cb', 'http://localhost:5000/cb#x', 'http://u:p@localhost:5000/cb']) {
    const { res, left } = await new Browser(base).go(authorizeUrl(base, client, { redirect }));
    expect([redirect, res.status, left]).toStrictEqual([redirect, 400, undefined]);   // a page, never a redirect
  }
  const unknown = await new Browser(base).go(authorizeUrl(base, 'kjcl_nobody0000000000000000', {}));
  expect([unknown.res.status, unknown.left]).toStrictEqual([400, undefined]);
  // A loopback redirect may change its port (RFC 8252 §7.3): it goes on to sign in.
  const loop = await new Browser(base).go(authorizeUrl(base, client, { redirect: 'http://localhost:61234/cb' }));
  expect(loop.left?.toString() ?? loop.at.pathname).toMatch(/oauth\/callback\/stub|access_denied/);
  // A resource other than this server's MCP endpoint is refused, on a page.
  const u = authorizeUrl(base, client, { redirect: 'https://app.example/cb' });
  u.searchParams.set('resource', 'https://other.example/mcp');
  const target = await new Browser(base).go(u);
  expect([target.res.status, target.left, (await target.res.text()).includes('issues tokens for')]).toStrictEqual([400, undefined, true]);
});

test('konnect\'s development build signs in at its private-use scheme, <scheme>:/oauth (RFC 8252 §7.1), on a server that allows it: authorize, consent, the 303 to the app with the code, and the code exchanged once, with PKCE; a look-alike is refused at registration and at authorization', async () => {
  const { konnect } = await setup();
  const { base, mcp, idp } = await serve(konnect);
  const APP = 'com.konjir.konnect.dev:/oauth';
  // The production build's scheme is none: production signs in through the app's https link.
  for (const bad of ['com.konjir.konnect:/oauth', 'com.konjir.konnect.evil:/oauth', 'com.konjir.konnectx:/oauth', 'COM.KONJIR.KONNECT.DEV:/oauth', 'com.konjir.konnect.dev://evil.com/oauth', 'com.konjir.konnect.dev:///oauth',
    'com.konjir.konnect.dev:/oauth#x', 'com.konjir.konnect.dev:/oauth?x=1']) {
    expect([bad, await register(base, [bad])]).toMatchObject([bad, { status: 400, body: { error: 'invalid_redirect_uri' } }]);
  }
  const reg = await register(base, [APP, 'com.konjir.konnect.preview:/oauth']);
  expect(reg).toMatchObject({ status: 201, body: { redirect_uris: [APP, 'com.konjir.konnect.preview:/oauth'] } });
  const client = reg.body.client_id;
  // At authorization only a registered one, exactly: a look-alike gets a page, never a redirect.
  for (const redirect of ['com.konjir.konnect.evil:/oauth', 'com.konjir.konnect:/oauth', 'com.konjir.konnect.dev:/oauth?x=1', 'com.konjir.konnect.dev://oauth', 'com.konjir.konnect.dev:/oauth/']) {
    const { res, left } = await new Browser(base).go(authorizeUrl(base, client, { redirect }));
    expect([redirect, res.status, left]).toStrictEqual([redirect, 400, undefined]);
  }

  await konnect.grant('test', 'alice', 'write');
  idp.next({ subject: '530', login: 'pia' });
  const browser = new Browser(base);
  const verifier = randomBytes(32).toString('base64url');
  const { res } = await browser.go(authorizeUrl(base, client, { verifier, redirect: APP }));
  expect(res.status).toBe(200);
  // The page shows the app's redirect whole, and its form may lead to the app's scheme, and no other:
  // a browser holds the 303 that follows the form to form-action.
  expect(res.headers.get('content-security-policy')).toContain(`form-action 'self' com.konjir.konnect.dev:;`);
  const html = await res.text();
  expect(html).toContain(`gets its answer at <code>${APP}</code>`);
  await konnect.grant('test', 'pia', 'write');
  const done = await browser.consent({ csrf: csrfOf(html), decision: 'allow', as: 'new-agent', agent_label: 'phone', team: 'team:test' });
  expect(done.res.status).toBe(303);
  expect(done.left!.toString()).toMatch(/^com\.konjir\.konnect\.dev:\/oauth\?code=kjc_[A-Za-z0-9_-]+&state=client-state&iss=/);
  expect(done.left!.searchParams.get('iss')).toBe(base);
  const code = done.left!.searchParams.get('code')!;

  // Exchanged only at the redirect URI it was issued for, with its verifier.
  const at = (redirect_uri: string, code_verifier: string) => token(base, { grant_type: 'authorization_code', client_id: client, code, redirect_uri, code_verifier, resource: `${base}/mcp` });
  expect((await at('com.konjir.konnect.preview:/oauth', verifier)).body.error).toBe('invalid_grant');
  expect((await at(APP, randomBytes(32).toString('base64url'))).body.error).toBe('invalid_grant');
  const t = await at(APP, verifier);
  expect(t.status).toBe(200);
  expect(t.body).toMatchObject({ token_type: 'Bearer', scope: 'konjir team:test kolab:test agent:pia-phone' });
  expect(await konnect.sessionInfo(t.body.access_token)).toMatchObject({ actor: 'pia-phone', kind: 'agent', owner: 'pia' });
  expect((await initialize(mcp, t.body.access_token)).status).toBe(200);
  // Replayed, the code is refused, and the grant it opened revoked.
  expect((await at(APP, verifier)).body.error).toBe('invalid_grant');
  expect(await konnect.sessionOpen(t.body.access_token)).toBe(false);
});

test('state and CSRF: the provider\'s answer counts only in the browser that asked, with its state; consent only from konnect\'s page, with its token', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  // The provider sends its answer to another browser (no binding cookie): refused.
  const victim = new Browser(base);
  idp.next({ subject: '503', login: 'xia' });
  const first = await victim.fetch(authorizeUrl(base, client));
  const callback = first.headers.get('location')!;
  const attacker = new Browser(base);
  expect((await attacker.go(callback)).res.status).toBe(400);
  // The right browser, with a tampered state: refused.
  const tampered = new URL(callback);
  tampered.searchParams.set('state', randomBytes(32).toString('base64url'));
  expect((await victim.go(tampered)).res.status).toBe(400);
  // The consent form: from another origin, or with no origin, or the wrong token, refused.
  const c = await toConsent(base, idp, client, { subject: '504', login: 'wu' });
  const form = { csrf: c.csrf, decision: 'allow', as: 'self', team: '@new', new_team_name: 'wus', new_team_title: 'Wu' };
  const post = (headers: Record<string, string>, body = form) => c.browser.fetch('/oauth/consent', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(c.browser.form(body)).toString() });
  expect((await post({ origin: 'http://evil.example' })).status).toBe(403);
  expect((await post({})).status).toBe(403);
  expect((await post({ origin: base }, { ...form, csrf: randomBytes(32).toString('base64url') })).status).toBe(400);
  expect((await new Browser(base).fetch('/oauth/consent', { method: 'POST', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(c.browser.form(form)).toString() })).status).toBe(400);
  // The real one works once.
  expect((await c.browser.consent(form)).left?.searchParams.get('code')).toMatch(/^kjc_/);
  expect((await post({ origin: base })).status).toBe(400);
  // Denying tells the client so.
  const d = await toConsent(base, idp, client, { subject: '505', login: 'vic' });
  expect((await d.browser.consent({ csrf: d.csrf, decision: 'deny' })).left?.searchParams.get('error')).toBe('access_denied');
  // Cancelling at the provider does too.
  const e = new Browser(base);
  idp.as = undefined;
  expect((await e.go(authorizeUrl(base, client))).left?.searchParams.get('error')).toBe('access_denied');
  // The pages can't be framed and load nothing from elsewhere.
  const page = await toConsent(base, idp, client, { subject: '506', login: 'ula' });
  void page;
  const h = await new Browser(base).fetch(authorizeUrl(base, 'kjcl_nobody0000000000000000'));
  expect(h.headers.get('x-frame-options')).toBe('DENY');
  expect(h.headers.get('content-security-policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
  // A referrer for konnect alone: never no-referrer, under which a browser sends the consent form's
  // POST with Origin: null, which the consent refuses (apps/web/e2e/sign-in.spec.ts, in Chromium).
  expect(h.headers.get('referrer-policy')).toBe('same-origin');
  idp.next({ subject: '507', login: 'tia' });
  const shown = await new Browser(base).go(authorizeUrl(base, client));
  expect([shown.res.status, shown.at.pathname, shown.res.headers.get('referrer-policy')]).toStrictEqual([200, '/oauth/callback/stub', 'same-origin']);
  // Origin: null, what no-referrer made browsers send, stays refused, as does a missing origin.
  const nul = await toConsent(base, idp, client, { subject: '508', login: 'uma' });
  for (const origin of ['null', undefined]) {
    const r = await nul.browser.go('/oauth/consent', {
      method: 'POST', headers: { ...(origin ? { origin } : {}), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(nul.browser.form({ csrf: nul.csrf, decision: 'allow', team: '@new', new_team_name: 'uma' })).toString(),
    });
    expect([r.res.status, await r.res.text()]).toStrictEqual([403, expect.stringContaining('confirmed from konnect')]);
  }
});

test('sign-up names: a login taken by a live or archived account, or reserved, signs up as a variant; an archived person can\'t sign in', async () => {
  const konnect = await openKonnect();
  await people(konnect, ['alice', 'bob']);
  await konnect.archive({ actor: 'bob' });
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  expect((await toConsent(base, idp, client, { subject: '601', login: 'ALICE' })).html).toContain('you are <code>alice_2</code> here, new to konnect');
  expect((await toConsent(base, idp, client, { subject: '602', login: 'bob' })).html).toContain('<code>bob_2</code>');
  expect((await toConsent(base, idp, client, { subject: '603', login: 'kolab' })).html).toContain('<code>gh_kolab</code>');
  await konnect.archive({ actor: 'alice_2' });
  const archived = await toConsent(base, idp, client, { subject: '601', login: 'ALICE' });
  expect([archived.status, archived.html.includes('alice_2 is archived')]).toStrictEqual([403, true]);
});

test('the web interface signs a person in with the identity provider, refreshes their token as it expires, and signs out for good', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const browser = new Browser(base);
  // Token sign-in is off once there is an identity provider.
  const hand = await konnect.openSession('carol');
  expect((await browser.fetch('/api/session', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ token: hand }) })).status).toBe(403);

  idp.next({ subject: '701', login: 'tess' });
  const consent = await browser.go('/api/session/oauth/start');
  const html = await consent.res.text();
  expect(html).not.toContain('name="as"');   // the web interface is for people: no agents
  const done = await browser.consent({ csrf: csrfOf(html), decision: 'allow', team: '@new', new_team_name: 'tess', new_team_title: 'Tess' });
  expect([done.at.pathname, done.at.search]).toStrictEqual(['/', '']);   // back on the page, with no sign-in error (no web build here, so it says so)
  // Beside the tokens, the browser keeps a secret naming it, so signing in here again replaces only this browser's session (D103).
  expect([...browser.cookies.keys()].sort()).toStrictEqual(['konjir_browser', 'konjir_refresh', 'konjir_session']);
  expect(browser.cookies.get('konjir_browser')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  // The access token's cookie goes when the browser closes; the refresh token's lasts as long as the grant (30 days), so the sign-in outlives a reboot.
  expect(browser.setCookie.get('konjir_session')).not.toMatch(/max-age/i);
  expect(browser.setCookie.get('konjir_refresh')).toContain(`Max-Age=${30 * 86_400}`);
  const me = () => whoami(browser);
  expect((await me()).me).toMatchObject({ actor: 'tess', team: 'tess' });

  // The access token expires: the next call refreshes it, and both cookies change.
  const before = browser.cookies.get('konjir_session');
  await konnect.db.query(`update session set expires_at = now() - interval '1 second' where actor_id = 'tess' and ended_at is null`);
  const calls = await Promise.all([me(), me(), me()]);   // at once: one refresh, shared
  expect(calls.map((r) => r.status)).toStrictEqual([200, 200, 200]);
  expect(browser.cookies.get('konjir_session')).not.toBe(before);
  expect((await me()).status).toBe(200);

  // Signing out ends the session and revokes the refresh token.
  const refresh = decodeURIComponent(browser.cookies.get('konjir_refresh')!);
  expect((await browser.fetch('/api/session', { method: 'DELETE', headers: { origin: base } })).status).toBe(204);
  expect([...browser.cookies.keys()]).toStrictEqual(['konjir_browser']);   // the browser is still the same machine
  expect(await konnect.refreshGrant({ refreshToken: refresh, clientId: 'konjir-web' }).catch((e: { code: string }) => e.code)).toBe('invalid_grant');

  // A state that isn't this browser's is refused, and so is the web client at the token endpoint.
  const stray = await new Browser(base).go('/api/session/oauth/callback?code=kjc_x&state=nope');
  expect(stray.at.search).toMatch(/signin_error=/);
  expect((await token(base, { grant_type: 'authorization_code', client_id: 'konjir-web', code: 'kjc_x', redirect_uri: `${base}/api/session/oauth/callback`, code_verifier: 'v'.repeat(43) })).status).toBe(401);
});

/** Ann owns `anns` and Ben `bens`; each invites the stub account `who` names, which may not have signed in yet. */
async function invitingTeams(konnect: Awaited<ReturnType<typeof openKonnect>>, who: { subject: string; login: string }) {
  const invites: Record<string, string> = {};
  const sessions: Record<string, string> = {};
  for (const [owner, subject, team] of [['ann', '811', 'anns'], ['ben', '812', 'bens']] as const) {
    const { actor } = await konnect.signInWith({ provider: 'stub', subject, login: owner });
    await konnect.makeOwnTeam(actor, team, team);
    const session = await konnect.openSession(actor, { team });
    const { invited: [inv] } = await konnect.inviteAccounts(session, [who.login], { provider: 'stub', find: async () => ({ ...who, person: true }) });
    invites[team] = inv!.id;
    sessions[team] = session;
  }
  return { invites, sessions };
}

/** The consent page's buttons, each name=value, and the radio chosen, if any. */
const buttonsOf = (html: string) => [...html.matchAll(/<button[^>]*name="([^"]+)" value="([^"]+)"/g)].map((m) => `${m[1]}=${m[2]}`);
const chosenTeam = (html: string) => /<input type="radio" name="team" value="([^"]*)" checked>/.exec(html)?.[1];

test('konnect\'s web sign-in offers the invitations waiting for the account: someone new is chosen no team, declines one, accepts another, and the session opens in it', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const tom = { subject: '813', login: 'tom' };
  const { invites, sessions } = await invitingTeams(konnect, tom);
  const browser = new Browser(base);
  idp.next(tom);
  const html = await (await browser.go('/api/session/oauth/start')).res.text();
  expect(html).toContain('Welcome: you are <code>tom</code> here, new to konnect.');
  // Each invitation, as choose:kolab's page shows it: by its team and the inviter's own login, Accept primary, Decline secondary.
  expect(html).toContain('Invitations for <code>tom</code>');
  expect(html).toContain("Any team's owner on konnect can invite any Stub account. Accept only one you expected, from someone you know.");
  expect(html).toContain('konnect <code>anns</code><small>From Stub user <code>ann</code>, with Read.');
  expect(buttonsOf(html)).toStrictEqual([`pick=accept:${invites.anns}`, `pick=decline:${invites.anns}`, `pick=accept:${invites.bens}`, `pick=decline:${invites.bens}`, 'decision=allow', 'decision=deny']);
  expect(html.match(/class="primary"/g)).toHaveLength(3);   // Each Accept, and Allow, in the main form
  expect(html).toContain(`<button class="primary" type="submit" name="pick" value="accept:${invites.anns}">`);
  // Above the main form, in a form of its own, so Enter in the new team's name never accepts one;
  // and no team chosen, nor a team of their own made, unless they choose it.
  expect(html.indexOf('Invitations for')).toBeLessThan(html.indexOf('name="team"'));
  expect(chosenTeam(html)).toBeUndefined();
  expect(html).toContain('You are a member of no team yet, and no team is chosen for you.');
  const csrf = csrfOf(html);
  const none = await browser.consent({ csrf, decision: 'allow' });
  expect(none.res.status).toBe(400);
  expect(await none.res.text()).toContain('Choose the team to work in.');
  // A page served while invite links lasted posts @invite: no team is chosen by it.
  expect((await browser.consent({ csrf, decision: 'allow', team: '@invite' })).res.status).toBe(400);

  const declined = await browser.consent({ csrf, pick: `decline:${invites.bens}` });
  const after = await declined.res.text();
  expect([declined.res.status, after.includes('You declined the invitation to bens.')]).toStrictEqual([200, true]);
  expect(buttonsOf(after)).toStrictEqual([`pick=accept:${invites.anns}`, `pick=decline:${invites.anns}`, 'decision=allow', 'decision=deny']);
  // Declined is declined: it can't be accepted after.
  const gone = await browser.consent({ csrf, pick: `accept:${invites.bens}` });
  expect([gone.res.status, (await gone.res.text()).includes('that invitation isn&#39;t one waiting for you')]).toStrictEqual([400, true]);

  const done = await browser.consent({ csrf, pick: `accept:${invites.anns}` });
  // Back on konnect's page, in the team just joined.
  expect([done.at.pathname, done.at.search]).toStrictEqual(['/anns', '']);
  expect((await whoami(browser)).me).toMatchObject({ actor: 'tom', team: 'anns' });
  expect(await konnect.access('tom', 'anns')).toStrictEqual({ level: 'read' });
  expect(await konnect.reachable('tom')).toStrictEqual(['anns']);   // no team of their own was made
  expect((await konnect.db.query(`select id, accepted_by, declined_by from team_invitation order by team_id`)).rows)
    .toStrictEqual([{ id: invites.anns, accepted_by: 'tom', declined_by: null }, { id: invites.bens, accepted_by: null, declined_by: 'tom' }]);
  // A member at Read: listed among the team's members, and messaged.
  const ann = sessions.anns!;
  expect((await konnect.membersPage(ann)).items.map((m) => m.actor)).toStrictEqual(['ann', 'tom']);
  await konnect.sendMessage(ann, 'tom', 'welcome');
});

test('konnect\'s web sign-in with an invitation waiting for a member of a team: theirs stays chosen, the invitation below it; one whose first sign-in made a team accepts later; an app\'s sign-in offers none', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const uma = { subject: '814', login: 'uma' };
  // Uma's first sign-in, with no invitation yet, makes a team of her own.
  const first = new Browser(base);
  idp.next(uma);
  const html1 = await (await first.go('/api/session/oauth/start')).res.text();
  expect([chosenTeam(html1), html1.includes('Invitations for')]).toStrictEqual(['@new', false]);
  await first.consent({ csrf: csrfOf(html1), decision: 'allow', team: '@new', new_team_name: 'uma' });
  expect((await whoami(first)).me).toMatchObject({ actor: 'uma', team: 'uma' });

  const { invites } = await invitingTeams(konnect, uma);
  const browser = new Browser(base);
  idp.next(uma);
  const html = await (await browser.go('/api/session/oauth/start')).res.text();
  expect(chosenTeam(html)).toBe('team:uma');
  expect(html).not.toContain('no team is chosen for you');
  expect(html.indexOf('name="team"')).toBeLessThan(html.indexOf('Invitations for'));
  expect(buttonsOf(html)).toStrictEqual(['decision=allow', 'decision=deny', `pick=accept:${invites.anns}`, `pick=decline:${invites.anns}`, `pick=accept:${invites.bens}`, `pick=decline:${invites.bens}`]);
  const done = await browser.consent({ csrf: csrfOf(html), pick: `accept:${invites.bens}` });
  expect(done.at.pathname).toBe('/bens');
  expect((await whoami(browser)).me).toMatchObject({ actor: 'uma', team: 'bens' });
  expect(await konnect.access('uma', 'bens')).toStrictEqual({ level: 'read' });

  // A sign-in that began on another page of konnect's goes back there, in the team joined.
  const back = new Browser(base);
  idp.next(uma);
  const html2 = await (await back.go(`/api/session/oauth/start?return=${encodeURIComponent(`${base}/uma/dms`)}`)).res.text();
  const there = await back.consent({ csrf: csrfOf(html2), pick: `accept:${invites.anns}` });
  expect(there.at.pathname).toBe('/uma/dms');
  expect((await whoami(back)).me).toMatchObject({ actor: 'uma', team: 'anns' });

  // An app's sign-in (an agent's, say) is offered no invitation.
  const client = (await register(base)).body.client_id;
  const app = await toConsent(base, idp, client, uma);
  expect(app.html).not.toContain('Invitations for');
});

test('a web sign-in replaces the session its browser still holds when it is the same person\'s, and leaves another person\'s alone (D103)', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const webIn = async (browser: Browser, who: { subject: string; login: string }, teamField: Record<string, string>) => {
    idp.next(who);
    const html = await (await browser.go('/api/session/oauth/start')).res.text();
    await browser.consent({ csrf: csrfOf(html), decision: 'allow', ...teamField });
  };
  const open = async (actor: string) => (await konnect.db.query<{ id: string }>(`select id from session where actor_id = $1 and ended_at is null order by id`, [actor])).rows.map((r) => r.id);
  const uma = { subject: '711', login: 'uma' };
  const a = new Browser(base);
  await webIn(a, uma, { team: '@new', new_team_name: 'uma', new_team_title: 'Uma' });
  const [first] = await open('uma');
  // A session from before browsers had a machine of their own (0040 gave it client:konjir-web), in a browser whose secret is gone.
  await konnect.db.query(`update session set machine_key = 'client:konjir-web' where id = $1`, [first]);
  a.cookies.delete('konjir_browser');
  await webIn(a, uma, { team: 'team:uma' });
  const [second] = await open('uma');
  expect(second).not.toBe(first);
  expect(await open('uma')).toStrictEqual([second]);   // the old one ended: no session lingers
  expect((await konnect.db.query(`select ended_by from session where id = $1`, [first])).rows).toStrictEqual([{ ended_by: 'uma' }]);

  // Another person's cookies in a browser Uma signs in with (a shared computer) are ignored, not ended.
  const v = new Browser(base);
  await webIn(v, { subject: '712', login: 'vic' }, { team: '@new', new_team_name: 'vic', new_team_title: 'Vic' });
  const vics = await open('vic');
  const shared = new Browser(base);
  for (const k of ['konjir_session', 'konjir_refresh']) shared.cookies.set(k, v.cookies.get(k)!);
  await webIn(shared, uma, { team: 'team:uma' });
  expect(await open('vic')).toStrictEqual(vics);
  expect((await open('uma')).length).toBe(2);   // this browser's, and browser a's, another machine
  expect((await whoami(v)).status).toBe(200);
});

test('hand-issued tokens can be turned off; the admin token works either way', async () => {
  const { konnect, aliceSession } = await setup();
  const { mcp } = await serve(konnect, { handIssuedTokens: false });
  expect((await initialize(mcp, aliceSession)).status).toBe(401);
  expect((await initialize(mcp, 'admin-token')).status).toBe(200);
  const on = await serve(konnect);
  expect((await initialize(on.mcp, aliceSession)).status).toBe(200);
});

test('GitHub: konnect asks for no scope, sends PKCE and its state, reads who signed in by their id, and doesn\'t revoke the token, so GitHub doesn\'t ask the person to authorize konnect again at every sign-in', async () => {
  const { GitHubIdentity } = await import('../src/oauth/identity.js');
  const calls: { url: string; method: string; body?: string; auth?: string }[] = [];
  const fake: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? String(init.body) : undefined, auth: (init?.headers as Record<string, string> | undefined)?.authorization });
    if (url.endsWith('/login/oauth/access_token')) return Response.json({ access_token: 'gho_secret', token_type: 'bearer', scope: '' });
    if (url.endsWith('/user')) return Response.json({ id: 12345, login: 'Octo', name: 'Octo Cat' });
    return new Response(null, { status: 204 });
  };
  const gh = new GitHubIdentity({ clientId: 'Iv1.abc', clientSecret: 'shh', fetch: fake });
  const u = new URL(gh.authorizationUrl({ redirectUri: 'https://team.example/oauth/callback/github', state: 'st', codeChallenge: 'ch' }));
  expect([u.origin + u.pathname, u.searchParams.get('client_id'), u.searchParams.get('state'), u.searchParams.get('code_challenge'), u.searchParams.get('code_challenge_method'), u.searchParams.get('scope')])
    .toStrictEqual(['https://github.com/login/oauth/authorize', 'Iv1.abc', 'st', 'ch', 'S256', null]);
  expect(await gh.identify({ code: 'c0de', redirectUri: 'https://team.example/oauth/callback/github', codeVerifier: 'ver' })).toStrictEqual({ subject: '12345', login: 'Octo', name: 'Octo Cat' });
  await new Promise((r) => setTimeout(r, 10));
  expect(new URLSearchParams(calls[0].body)).toMatchObject(new URLSearchParams({ client_id: 'Iv1.abc', client_secret: 'shh', code: 'c0de', redirect_uri: 'https://team.example/oauth/callback/github', code_verifier: 'ver' }));
  expect(calls[1]).toMatchObject({ url: 'https://api.github.com/user', auth: 'Bearer gho_secret' });
  // Revoking the person's only token of the OAuth app would remove its authorization, so GitHub
  // would show its authorize screen at every sign-in: nothing else is called, and nothing is sent anywhere.
  expect(calls.length).toBe(2);
  // The authorize request is the same at every sign-in but for its state and PKCE: no scope and no prompt to force the screen.
  expect([...u.searchParams.keys()].sort()).toStrictEqual(['allow_signup', 'client_id', 'code_challenge', 'code_challenge_method', 'redirect_uri', 'state']);
  // A refusal says so without the response's body.
  const refusing = new GitHubIdentity({ clientId: 'x', clientSecret: 'y', fetch: async () => Response.json({ error: 'bad_verification_code' }) });
  await expect(refusing.identify({ code: 'no', redirectUri: 'r', codeVerifier: 'v' })).rejects.toThrow(/didn't accept the sign-in \(bad_verification_code\)/);
});

test('limits are per address and per client, counted only once the client checks out; revocation needs the token\'s own client', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  // Ten registrations an hour from one address.
  const regs = [];
  for (let i = 0; i < 11; i++) regs.push((await register(base)).status);
  expect(regs).toStrictEqual([...Array(10).fill(201), 429]);
  // Requests naming no client, or an unknown one, use up nothing.
  for (let i = 0; i < 40; i++) expect((await new Browser(base).fetch('/oauth/authorize?client_id=kjcl_nobody0000000000000000')).status).toBe(400);
  const client = (await konnect.registerClient({ redirectUris: [CB] })).id;
  const statuses = [];
  for (let i = 0; i < 31; i++) { idp.as = { subject: '900', login: 'lim' }; statuses.push((await new Browser(base).fetch(authorizeUrl(base, client))).status); }
  expect(statuses.slice(0, 30).every((st) => st === 302)).toBe(true);
  expect(statuses[30]).toBe(429);

  // Revocation: without the token's own client, refused; with another client, nothing happens.
  const other = (await konnect.registerClient({ redirectUris: [CB] })).id;
  const { actor } = await konnect.signInWith({ provider: 'stub', subject: '901', login: 'rev' });
  await konnect.grant('test', actor, 'read');
  const verifier = randomBytes(32).toString('base64url');
  const { binding, state } = await konnect.beginAuthorization({ provider: 'stub', clientId: client, redirectUri: CB, codeChallenge: s256(verifier) });
  const { csrf } = await konnect.identifyAuthorization(binding, state, actor);
  const { code } = await konnect.consent(binding, csrf, { as: { kind: 'self' }, team: 'test' });
  const t = await konnect.exchangeCode({ code, clientId: client, redirectUri: CB, codeVerifier: verifier });
  const revoke = (form: Record<string, string>) => fetch(`${base}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  expect((await revoke({ token: t.refreshToken })).status).toBe(401);
  expect((await revoke({ token: t.refreshToken, client_id: 'konjir-web' })).status).toBe(401);
  expect((await revoke({ token: t.refreshToken, client_id: other })).status).toBe(200);
  expect(await konnect.sessionOpen(t.accessToken)).toBe(true);
  expect((await revoke({ token: t.refreshToken, client_id: client })).status).toBe(200);
  expect(await konnect.sessionOpen(t.accessToken)).toBe(false);
});

test('behind the TLS proxy the sign-in cookies are __Host-: Secure, Path=/, no Domain', async () => {
  const { request } = await import('node:http');
  const { createServer } = await import('node:http');
  const konnect = await openKonnect();
  const port = await new Promise<number>((resolve) => { const t = createServer().listen(0, '127.0.0.1', () => { const p = (t.address() as { port: number }).port; t.close(() => resolve(p)); }); });
  const idp = new StubIdentity();
  closeAtEnd(await startServer({ adminToken: 'admin-token', konnect, port, webRoot: null, publicHost: 'team.example.com', identity: idp }));
  const client = (await konnect.registerClient({ redirectUris: [CB] })).id;
  const get = (path: string) => new Promise<string[]>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers: { host: 'team.example.com' } }, (x) => { x.resume(); resolve(x.headers['set-cookie'] ?? []); }).on('error', reject).end();
  });
  const u = new URL(authorizeUrl('https://team.example.com', client));
  expect((await get(u.pathname + u.search))[0]).toMatch(/^__Host-konjir_oauth_[A-Za-z0-9_-]{11}=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=1200$/);
  expect((await get('/api/session/oauth/start'))[0]).toMatch(/^__Host-konjir_web_oauth=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=900$/);
});

test('sign-in limits are per address, an IPv6 /64 as one, with no per-client bucket: the web client can\'t be locked out by a few addresses', async () => {
  const { addressKey } = await import('../src/oauth/oauth.controller.js');
  expect(addressKey('203.0.113.7')).toBe('203.0.113.7');
  expect(addressKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
  expect(addressKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
  expect(addressKey('2001:0db8:0001:0002:ffff:1:2:3')).toBe('2001:db8:1:2::/64');
  expect(addressKey('[2001:db8::5]')).toBe('2001:db8:0:0::/64');
  expect(addressKey('fe80::1%en0')).toBe('fe80:0:0:0::/64');

  const { request, createServer } = await import('node:http');
  const konnect = await openKonnect();
  const port = await new Promise<number>((resolve) => { const t = createServer().listen(0, '127.0.0.1', () => { const p = (t.address() as { port: number }).port; t.close(() => resolve(p)); }); });
  const idp = new StubIdentity();
  idp.as = { subject: '950', login: 'many' };
  closeAtEnd(await startServer({ adminToken: 'admin-token', konnect, port, webRoot: null, publicHost: 'team.example.com', identity: idp }));
  const web = new URL('https://team.example.com/oauth/authorize');
  web.search = new URLSearchParams({ response_type: 'code', client_id: 'konjir-web', redirect_uri: 'https://team.example.com/api/session/oauth/callback', state: 's', code_challenge: s256('v'.repeat(43)), code_challenge_method: 'S256' }).toString();
  const from = (ip: string, path = web.pathname + web.search) => new Promise<number>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers: { host: 'team.example.com', 'x-forwarded-for': ip } }, (x) => { x.resume(); resolve(x.statusCode!); }).on('error', reject).end();
  });
  // Two addresses spend their own budgets; a third still signs in.
  for (const ip of ['198.51.100.1', '198.51.100.2']) {
    const got = [];
    for (let i = 0; i < 31; i++) got.push(await from(ip));
    expect([ip, got.slice(0, 30).every((st) => st === 302), got[30]]).toStrictEqual([ip, true, 429]);
  }
  expect(await from('198.51.100.3')).toBe(302);
  // One /64 is one address, however many it holds.
  for (let i = 0; i < 30; i++) expect(await from(`2001:db8:7:7::${(i + 1).toString(16)}`)).toBe(302);
  expect(await from('2001:db8:7:7:ffff::1')).toBe(429);
  expect(await from('2001:db8:7:8::1')).toBe(302);
  // A refused request (an unknown client) spends nothing.
  for (let i = 0; i < 40; i++) expect(await from('198.51.100.9', '/oauth/authorize?client_id=kjcl_nobody0000000000000000')).toBe(400);
  expect(await from('198.51.100.9')).toBe(302);
});

test('a request with no address to count by is refused, and sign-in has no total for many addresses to use up', async () => {
  const { Limit, clientAddress } = await import('../src/oauth/oauth.controller.js');
  const req = (remoteAddress: string | undefined, xff?: string) => ({ socket: { remoteAddress }, headers: xff ? { 'x-forwarded-for': xff } : {} }) as never;
  expect(clientAddress(req(undefined), {})).toBeUndefined();
  expect(clientAddress(req('127.0.0.1'), { publicHost: 'k.example' })).toBe('ip:127.0.0.1');
  expect(clientAddress(req('127.0.0.1', '203.0.113.1, 198.51.100.4'), { publicHost: 'k.example' })).toBe('ip:198.51.100.4');
  expect(clientAddress(req('203.0.113.9', '198.51.100.4'), { publicHost: 'k.example' })).toBe('ip:203.0.113.9');   // not through the proxy: XFF ignored
  const limit = new Limit(30, Infinity, 60_000);
  expect(limit.take(undefined)).toBe(false);
  // 200 addresses, each at its own limit, and the 201st still gets in.
  for (let a = 0; a < 200; a++) for (let i = 0; i < 30; i++) expect(limit.take(`ip:10.0.${a >> 8}.${a & 255}`)).toBe(true);
  expect(limit.take('ip:10.9.9.9')).toBe(true);
  expect(limit.take('ip:10.0.0.0')).toBe(false);
});

test('the consent page\'s form-action names the client\'s redirect URI, so a browser lets the 303 there through, Allow and Deny alike', async () => {
  const { formActionSource } = await import('../src/oauth/pages.js');
  expect(formActionSource('http://127.0.0.1:19876/mcp/oauth/callback')).toBe('http://127.0.0.1:19876');
  expect(formActionSource('https://app.example.com/cb?x=1')).toBe('https://app.example.com');
  expect(formActionSource('http://[::1]:7000/cb')).toBe('http:');   // a CSP source can't name an IPv6 host: the scheme alone
  expect(formActionSource('https://[2001:db8::1]/cb')).toBe('https:');   // any IPv6 literal, not only loopback
  expect(formActionSource('com.example.app:/cb')).toBeUndefined();   // never registered (validRedirectUri)
  // konnect's own app's https link, as any https redirect; its development builds': the scheme alone, which matches no other scheme.
  expect(formActionSource('https://www.konjir.com/konnect/app/oauth')).toBe('https://www.konjir.com');
  expect(formActionSource('com.konjir.konnect:/oauth')).toBeUndefined();
  expect(formActionSource('com.konjir.konnect.dev:/oauth')).toBe('com.konjir.konnect.dev:');
  expect(formActionSource('com.konjir.konnect.preview:/oauth')).toBe('com.konjir.konnect.preview:');
  for (const bad of ['com.konjir.konnect.evil:/oauth', 'com.konjir.konnectx:/oauth', 'COM.KONJIR.KONNECT:/oauth', 'com.konjir.konnect://evil.com/oauth', 'com.konjir.konnect:/oauth?x=1']) {
    expect([bad, formActionSource(bad)]).toStrictEqual([bad, undefined]);
  }
  expect(formActionSource('https://a_b.example/cb')).toBeUndefined();   // nor this: registration refuses it
  expect(formActionSource('not a uri')).toBeUndefined();
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base, ['http://127.0.0.1/cb'])).body.client_id;
  idp.next({ subject: '520', login: 'oda' });
  const browser = new Browser(base);
  // A loopback redirect may name any port (RFC 8252): the page names the one this sign-in uses.
  const { res } = await browser.go(authorizeUrl(base, client, { redirect: 'http://127.0.0.1:19876/cb' }));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-security-policy')).toContain(`form-action 'self' http://127.0.0.1:19876;`);
  // Pages that aren't a consent page lead nowhere else.
  expect((await browser.fetch(authorizeUrl(base, 'kjcl_nobody0000000000000000'))).headers.get('content-security-policy')).toContain(`form-action 'self';`);
});

test('one binding cookie per sign-in: two in one browser, interleaved, both go through; each later failure says plainly why', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  const browser = new Browser(base);
  const bindings = () => [...browser.cookies.keys()].filter((k) => k.startsWith('konjir_oauth_'));
  const open = async (subject: string, login: string, state: string) => {
    idp.next({ subject, login });
    const { res } = await browser.go(authorizeUrl(base, client, { state }));
    return { csrf: csrfOf(await res.text()), status: res.status };
  };
  const one = await open('530', 'pia', 'one');
  const two = await open('531', 'quinn', 'two');
  expect([one.status, two.status, bindings().length]).toStrictEqual([200, 200, 2]);
  const form = (csrf: string, name: string) => ({ csrf, decision: 'allow', as: 'new-agent', agent_label: 'cli', team: '@new', new_team_name: name });
  // The earlier one first: the later one's cookie is untouched, and only its own is cleared.
  expect((await browser.consent(form(one.csrf, 'pias'))).left?.searchParams.get('state')).toBe('one');
  expect(bindings()).toHaveLength(1);
  expect((await browser.consent(form(two.csrf, 'quinns'))).left?.searchParams.get('state')).toBe('two');
  expect(bindings()).toHaveLength(0);

  const said = async (r: { res: Response }) => [r.res.status, /class="err">([^<]*)/.exec(await r.res.text())?.[1]];
  // Submitted again once it went through: already used.
  expect(await said(await browser.consent(form(one.csrf, 'pias')))).toStrictEqual([400, expect.stringMatching(/^This sign-in was already used/)]);
  // From another browser, while it is open: not that browser's.
  const three = await open('532', 'ros', 'three');
  const other = new Browser(base);
  const post = (b: Browser) => b.go('/oauth/consent', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(browser.form(form(three.csrf, 'ross'))).toString(),
  });
  expect(await said(await post(other))).toStrictEqual([400, expect.stringMatching(/^This sign-in didn&#39;t start in this browser/)]);
  // Past its 20 minutes: expired, whether the browser still sends its cookie or has dropped it.
  await konnect.db.query(`update oauth_request set expires_at = now() - interval '1 second'`);
  const expired = 'This sign-in expired: it lasts 20 minutes from when the app opened it. Start again from the app you were connecting.';
  expect(await said(await post(browser))).toStrictEqual([400, expired]);
  expect(await said(await post(other))).toStrictEqual([400, expired]);
  // A form that names no sign-in, and a provider's answer that names none, are refused.
  expect((await browser.consent({ ...form('x'.repeat(43), 'x'), sign_in: '' })).res.status).toBe(400);
  expect((await browser.go('/oauth/callback/stub?state=nodot&code=c')).res.status).toBe(400);
});

test('at most 10 sign-ins open in one browser: a new one always goes ahead, the oldest let go to make room, and that one says so', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  const browser = new Browser(base);
  const bindings = () => [...browser.cookies.keys()].filter((k) => k.startsWith('konjir_oauth_'));
  // The person's own sign-in reaches its consent page first.
  idp.next({ subject: '540', login: 'sal' });
  const mine = csrfOf(await (await browser.go(authorizeUrl(base, client, { state: 'mine' }))).res.text());
  // Then another site sends the browser to /oauth/authorize, again and again: each stops before the
  // provider answers, its cookie set and its sign-in left open.
  for (let i = 1; i <= 10; i++) {
    idp.next({ subject: `54${i}`, login: `open${i}` });
    expect((await browser.fetch(authorizeUrl(base, client))).status).toBe(302);
    expect(bindings()).toHaveLength(Math.min(i + 1, 10));
  }
  // Never more than 10, and never a refusal: the oldest, the person's own, was let go.
  const late = await browser.consent({ csrf: mine, decision: 'allow', as: 'new-agent', agent_label: 'cli', team: '@new', new_team_name: 'sals' });
  expect([late.res.status, /class="err">([^<]*)/.exec(await late.res.text())?.[1]]).toStrictEqual([400, expect.stringMatching(/^This sign-in didn&#39;t start in this browser, or the browser let it go: it holds 10 sign-ins at most/)]);
  // Starting again works, and makes room the same way.
  idp.next({ subject: '540', login: 'sal' });
  const again = await browser.go(authorizeUrl(base, client, { state: 'again' }));
  expect(again.res.status).toBe(200);
  expect(bindings()).toHaveLength(10);
  const done = await browser.consent({ csrf: csrfOf(await again.res.text()), decision: 'allow', as: 'new-agent', agent_label: 'cli', team: '@new', new_team_name: 'sals' });
  expect(done.left?.searchParams.get('state')).toBe('again');
});

test('a sign-in that is over lets its cookie go: cancelled at the provider, expired, or used', async () => {
  const { konnect } = await setup();
  const { base, idp } = await serve(konnect);
  const client = (await register(base)).body.client_id;
  const browser = new Browser(base);
  const bindings = () => [...browser.cookies.keys()].filter((k) => k.startsWith('konjir_oauth_'));
  // Cancelled at the provider: back to the app, and the cookie cleared.
  idp.as = undefined;
  expect((await browser.go(authorizeUrl(base, client))).left?.searchParams.get('error')).toBe('access_denied');
  expect(bindings()).toStrictEqual([]);
  // Expired, at the consent form: the page says so, and the cookie is cleared.
  idp.next({ subject: '550', login: 'tam' });
  const page = await browser.go(authorizeUrl(base, client));
  const csrf = csrfOf(await page.res.text());
  expect(bindings()).toHaveLength(1);
  await konnect.db.query(`update oauth_request set expires_at = now() - interval '1 second'`);
  const late = await browser.consent({ csrf, decision: 'allow', team: '@new', new_team_name: 'tams' });
  expect(await late.res.text()).toContain('This sign-in expired');
  expect(bindings()).toStrictEqual([]);
  // What an expired sign-in keeps is a tombstone: its keys and times, nothing the client sent.
  idp.next({ subject: '551', login: 'uli' });
  await browser.go(authorizeUrl(base, client, { state: 'x'.repeat(900), scope: 'konjir kolab:somewhere' }));
  await konnect.db.query(`update oauth_request set expires_at = now() - interval '1 second'`);
  idp.next({ subject: '552', login: 'val' });
  await browser.fetch(authorizeUrl(base, client));
  const kept = (await konnect.db.query<{ redirect_uri: string; client_state: string | null; scope: string | null; resource: string | null; invite_key: string | null }>(
    `select redirect_uri, client_state, scope, resource, invite_key from oauth_request where expires_at < now()`)).rows;
  expect(kept).toStrictEqual([{ redirect_uri: '', client_state: null, scope: null, resource: null, invite_key: null }, { redirect_uri: '', client_state: null, scope: null, resource: null, invite_key: null }]);
  // Gone 2 hours after it expired.
  await konnect.db.query(`update oauth_request set expires_at = now() - interval '3 hours' where expires_at < now()`);
  await browser.fetch(authorizeUrl(base, client));
  expect((await konnect.db.query(`select 1 from oauth_request where expires_at < now()`)).rows).toStrictEqual([]);
  // The sweep reaches only those not yet made tombstones, by index (migration 0021), never walking the tombstones.
  expect((await konnect.db.query(`select indexdef from pg_indexes where indexname = 'oauth_request_untombstoned'`)).rows).toStrictEqual([
    { indexdef: expect.stringMatching(/CREATE INDEX oauth_request_untombstoned ON (public\.)?oauth_request USING btree \(expires_at\) WHERE/) },
  ]);
  const plan = await konnect.db.transaction(async (tx) => {
    await tx.exec(`set local enable_seqscan = off`);
    return (await tx.query<{ 'QUERY PLAN': string }>(`explain update oauth_request set client_state = null, scope = null, resource = null, invite_key = null, redirect_uri = ''
    where expires_at < now() and (redirect_uri <> '' or client_state is not null or scope is not null or resource is not null or invite_key is not null)`)).rows.map((r) => r['QUERY PLAN']).join('\n');
  });
  expect(plan).toMatch(/oauth_request_untombstoned/);
  // The consent token's lookup is by index (migration 0020).
  expect((await konnect.db.query(`select indexdef from pg_indexes where indexname = 'oauth_request_csrf'`)).rows).toStrictEqual([
    { indexdef: expect.stringMatching(/CREATE UNIQUE INDEX oauth_request_csrf ON (public\.)?oauth_request USING btree \(csrf_key\) WHERE \(csrf_key IS NOT NULL\)/) },
  ]);
});

test('the provider\'s answers and consent forms are limited per address, 30 a minute each, counted before anything is looked up', async () => {
  const { konnect } = await setup();
  const { base } = await serve(konnect);
  const browser = new Browser(base);
  const callback = () => browser.fetch(`/oauth/callback/stub?state=${'a'.repeat(11)}.${'b'.repeat(43)}&code=c`);
  const consent = () => browser.fetch('/oauth/consent', { method: 'POST', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf: 'c'.repeat(43), sign_in: 'd'.repeat(11) }).toString() });
  for (let i = 0; i < 30; i++) expect([(await callback()).status, (await consent()).status]).toStrictEqual([400, 400]);
  const [c, f] = [await callback(), await consent()];
  expect([c.status, f.status]).toStrictEqual([429, 429]);
  expect(await f.text()).toContain('Too many sign-ins just now');
});

test('KONJIR_CLI_NPM_SPEC is only ever a package pinned to an exact version, never a bare name (W3.7)', async () => {
  for (const bad of ['konjir', 'konjir@latest', 'konjir@^1.2.3', 'konjir@1.2', 'konjir@1.2.3 && curl x', 'https://x/k.tgz', '@scope/konjir']) {
    expect([bad, isPinnedNpmSpec(bad)]).toStrictEqual([bad, false]);
  }
  expect(await rejection(startServer({ adminToken: 'admin-token', konnect: await openKonnect(), webRoot: null, cliNpmSpec: 'konjir' }))).toMatch(/KONJIR_CLI_NPM_SPEC is a package pinned to an exact version/);
  expect(isPinnedNpmSpec('@konjir/cli@0.6.0-rc.1')).toBe(true);
  for (const zeros of ['konjir@01.2.3', 'konjir@1.02.3', 'konjir@1.2.03']) expect([zeros, isPinnedNpmSpec(zeros)]).toStrictEqual([zeros, false]);
  expect(isPinnedNpmSpec('konjir@10.0.0')).toBe(true);
});

test('a web session says which browser it signed in from, by name and system only, never the User-Agent itself (D103)', async () => {
  const { browserPlace } = await import('../src/web/web.controller.js');
  const ua = {
    firefoxMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:131.0) Gecko/20100101 Firefox/131.0',
    chromeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
    safariIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  };
  expect(Object.values(ua).map((u) => browserPlace(u))).toStrictEqual(['Firefox on macOS', 'Chrome on Windows', 'Edge on Windows', 'Safari on iOS', 'Chrome on Android']);
  expect([browserPlace(undefined), browserPlace(''), browserPlace('curl/8.7.1'), browserPlace('<script>x</script> Linux')]).toStrictEqual([undefined, undefined, undefined, 'a browser on Linux']);
});

test('konnect\'s development builds\' schemes are redirect URIs only where KONJIR_APP_DEV_SCHEMES says on: production takes the app\'s https link alone', async () => {
  const { appDevSchemesFromEnv } = await import('../src/server.js');
  expect([appDevSchemesFromEnv({}), appDevSchemesFromEnv({ KONJIR_APP_DEV_SCHEMES: 'on' }), appDevSchemesFromEnv({ KONJIR_APP_DEV_SCHEMES: ' OFF ' }), appDevSchemesFromEnv({ KONJIR_APP_DEV_SCHEMES: '' })])
    .toStrictEqual([undefined, true, false, undefined]);
  expect(() => appDevSchemesFromEnv({ KONJIR_APP_DEV_SCHEMES: 'yes' })).toThrow('KONJIR_APP_DEV_SCHEMES is on or off');
  const konnect = await openKonnect({ appDevSchemes: false });
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const base = new URL(server.url).origin;
  expect(await register(base, ['https://www.konjir.com/konnect/app/oauth'])).toMatchObject({ status: 201 });
  for (const scheme of ['com.konjir.konnect.dev:/oauth', 'com.konjir.konnect.preview:/oauth', 'com.konjir.konnect:/oauth']) {
    expect([scheme, await register(base, [scheme])]).toMatchObject([scheme, { status: 400, body: { error: 'invalid_redirect_uri' } }]);
  }
  // Said so to the server, it allows them.
  const dev = await startServer({ adminToken: 'admin-token', konnect: await openKonnect({ appDevSchemes: false }), webRoot: null, identity: new StubIdentity(), appDevSchemes: true });
  closeAtEnd(dev);
  expect(await register(new URL(dev.url).origin, ['com.konjir.konnect.dev:/oauth'])).toMatchObject({ status: 201 });
});

test('the consent page lists 20 of a person\'s agents, the chosen one and those signed in now among them, and folds the rest away in the same choice (a person may have 1000)', async () => {
  const { AGENTS_SHOWN, consentPage } = await import('../src/oauth/pages.js');
  const agents = Array.from({ length: 30 }, (_, i) => `ann-a${String(i).padStart(2, '0')}`);
  const html = consentPage({
    signIn: 's', csrf: 'c', client: 'Claude Code', redirect: 'http://127.0.0.1:1/cb', web: false, person: 'ann', login: 'ann', provider: 'GitHub', created: false,
    teams: [], agents, signedIn: ['ann-a29'], pick: { as: 'agent:ann-a25' },
  });
  expect(AGENTS_SHOWN).toBe(20);
  const [open, folded] = html.split('<details>');
  const radios = (s: string) => [...s.matchAll(/value="agent:([^"]+)"/g)].map((m) => m[1]);
  expect(radios(open)).toStrictEqual([...agents.slice(0, 18), 'ann-a25', 'ann-a29']);
  expect(folded).toContain('<summary>10 more agents of yours</summary>');
  expect(radios(folded.split('</details>')[0])).toStrictEqual(agents.slice(18, 29).filter((a) => a !== 'ann-a25'));
  expect(html).toContain('value="agent:ann-a25" checked');
  // Twenty or fewer: nothing folded.
  expect(consentPage({ signIn: 's', csrf: 'c', client: 'x', redirect: 'http://127.0.0.1:1/cb', web: false, person: 'ann', login: 'ann', provider: 'GitHub', created: false, teams: [], agents: agents.slice(0, 20), pick: {} })).not.toContain('<details>');
});

test('an older app asking for Sign in with Apple, which konnect no longer offers, is told so, at the authorize URL and at Apple\'s callback; with several providers, the page offers each', async () => {
  const konnect = await openKonnect();
  const { base } = await serve(konnect);
  const { body: { client_id: client } } = await register(base);
  for (const url of [authorizeUrl(base, client, { extra: { provider: 'apple' } }), new URL(`/oauth/callback/apple?code=c&state=x.y`, base)]) {
    const { res } = await new Browser(base).go(url);
    expect([url.pathname, res.status, await res.text()]).toStrictEqual([url.pathname, 400, expect.stringContaining('Sign in with Apple is no longer offered: konnect signs people in with GitHub.')]);
  }
  // Any other provider's callback is no sign-in at all.
  expect((await new Browser(base).go(new URL('/oauth/callback/facebook?code=c&state=x.y', base))).res.status).toBe(404);

  // Two providers: a button each, a link to this same request naming it; a provider not here (Apple's) is the page again, never a sign-in.
  const one = new StubIdentity({ id: 'stub', label: 'GitHub' });
  const two = new StubIdentity({ id: 'other', label: 'Other' });
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: [one, two] });
  closeAtEnd(server);
  const b2 = new URL(server.url).origin;
  const { body: { client_id: c2 } } = await register(b2);
  const page = await (await new Browser(b2).go(authorizeUrl(b2, c2))).res.text();
  const links = [...page.matchAll(/<a class="idp" href="([^"]+)">Sign in with ([^<]+)<\/a>/g)].map((m) => [new URL(m[1].replace(/&amp;/g, '&'), b2).searchParams.get('provider'), m[2]]);
  expect(links).toStrictEqual([['stub', 'GitHub'], ['other', 'Other']]);
  expect((await (await new Browser(b2).go(authorizeUrl(b2, c2, { extra: { provider: 'apple' } }))).res.text())).toContain('Sign in with Apple is no longer offered');
});
