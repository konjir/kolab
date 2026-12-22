// A person's own sign-in that leaves the team to the page (Lee's instruction of 2026-11-16,
// konnect), over HTTP, with the stub identity provider in GitHub's place: `choose:kolab` lists the
// invitations waiting for the account and the person's teams, to accept, decline or sign in to;
// `team:<name>` makes a free team with no agent, signs a member in, or refuses someone else's with
// a free name. Both only for an app on the person's own computer, under the pages' strict policy and
// the consent form's origin and token checks. And GitHub's username lookup, against a fake GitHub.
import { createHash } from 'node:crypto';
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect, type TestKonnect } from '@konjir/engine/testing';
import { GitHubIdentity, StubIdentity, startServer } from '../src/server.js';

const CB = 'http://127.0.0.1:9/cb';
const VERIFIER = 'v'.repeat(43);
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');
const ANN = { subject: '11', login: 'ann' };
const BOB = { subject: '22', login: 'bob' };

async function serve(konnect: Konnect) {
  const idp = new StubIdentity();
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: idp });
  closeAtEnd(server);
  return { base: new URL(server.url).origin, idp };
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

/** `who` signs in at the stub, for `scope`, and arrives at its page; `post` sends the page's form with what a button adds. */
async function page(base: string, idp: StubIdentity, client: string, scope: string, who = BOB, redirect = CB) {
  const browser = new Browser(base);
  idp.next(who);
  const u = new URL('/oauth/authorize', base);
  u.search = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, state: 'st', code_challenge: s256(VERIFIER), code_challenge_method: 'S256', resource: `${base}/mcp`, scope }).toString();
  const first = await browser.go(u);
  const field = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(html)?.[1] ?? '';
  const post = (fields: Record<string, string>, opts: { origin?: string; html?: string } = {}) => browser.go('/oauth/consent', {
    method: 'POST', headers: { origin: opts.origin ?? base, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf: field(opts.html ?? first.html, 'csrf'), sign_in: field(opts.html ?? first.html, 'sign_in'), ...fields }).toString(),
  });
  return { ...first, post, browser };
}

const tokenFor = async (base: string, client: string, code: string) => {
  const r = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client, redirect_uri: CB, code_verifier: VERIFIER }).toString() });
  return { status: r.status, body: await r.json() as Record<string, string> };
};

/** The buttons a page offers: each name=value. */
const buttons = (html: string) => [...html.matchAll(/<button[^>]*name="([^"]+)" value="([^"]+)"/g)].map((m) => `${m[1]}=${m[2]}`);

/** Ann owns `anns` and invites bob's account; Bob owns `bobs`. */
async function world(konnect: TestKonnect) {
  const { actor: ann } = await konnect.signInWith({ provider: 'stub', ...ANN });
  await konnect.makeOwnTeam(ann, 'anns', 'Ann\'s');
  const { actor: bob } = await konnect.signInWith({ provider: 'stub', ...BOB });
  await konnect.makeOwnTeam(bob, 'bobs', 'Bob\'s');
  const session = await konnect.openSession(ann, { team: 'anns' });
  const { invited: [inv] } = await konnect.inviteAccounts(session, ['bob'], { provider: 'stub', find: async () => ({ subject: '22', login: 'bob', person: true }) });
  return { session, inv };
}

test('choose:kolab: the page lists the invitations waiting for the account and the person\'s teams; accepting joins and signs in there, as the person, and the token says which team', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const { inv } = await world(konnect);
  const client = await register(base);

  const p = await page(base, idp, client, 'konjir choose:kolab');
  expect(p.res.status).toBe(200);
  expect(/<title>([^<]*)<\/title>/.exec(p.html)?.[1]).toBe('Choose where to sign in · konnect');
  // The pages' strict policy: nothing loaded, no script, never framed; forms to konnect and the app's own redirect.
  const csp = p.res.headers.get('content-security-policy')!;
  expect(csp).toMatch(/^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/=]+'; form-action 'self' http:\/\/127\.0\.0\.1:9; frame-ancestors 'none'; base-uri 'none'$/);
  expect(p.html).not.toMatch(/<script/i);
  expect(p.html).toContain('<strong>konnect</strong> on this computer asks to work in konnect as you, <code>bob</code>');
  // The person's own teams come first; an invitation after, by the team's name and the inviter's own login, its title only as the owner's say-so.
  expect(p.html).toContain('konnect <code>anns</code><small>From Stub user <code>ann</code>, with Read. Its title, as its owner gives it: Ann&#39;s</small>');
  expect(p.html).toContain("Any team's owner on konnect can invite any Stub account. Accept only one you expected, from someone you know.");
  expect(buttons(p.html)).toStrictEqual(['pick=team:bobs', `pick=accept:${inv.id}`, `pick=decline:${inv.id}`, 'decision=deny']);
  expect(p.html.indexOf('Your teams')).toBeLessThan(p.html.indexOf('Invitations for'));
  // The positive actions are primary (Sign in to bobs, Accept); Decline and Deny aren't.
  expect([...p.html.matchAll(/<button class="primary"[^>]* value="([^"]*)"/g)].map((m) => m[1])).toStrictEqual(['team:bobs', `accept:${inv.id}`]);

  // A form from anywhere but konnect's own page is refused, as every consent is.
  expect((await p.post({ pick: `accept:${inv.id}` }, { origin: 'https://evil.example' })).res.status).toBe(403);
  // A team that isn't theirs is refused, and the page shown again with the reason.
  const wrong = await p.post({ pick: 'team:anns' });
  expect(wrong.res.status).toBe(400);
  expect(wrong.html).toContain('you aren&#39;t a member of a team anns');

  const done = await p.post({ pick: `accept:${inv.id}` });
  expect(done.left?.origin + done.left!.pathname).toBe(CB);
  expect(done.left!.searchParams.get('state')).toBe('st');
  const t = await tokenFor(base, client, done.left!.searchParams.get('code')!);
  expect(t.status).toBe(200);
  expect(t.body.scope).toBe('konjir team:anns kolab:anns');
  expect(await konnect.access('bob', 'anns')).toStrictEqual({ level: 'read' });
  expect((await konnect.sessionInfo(t.body.access_token)).actor).toBe('bob');
});

test('choose:kolab: declining shows the page again without it; with nothing to offer, the page says so and how to make a team; Deny tells the app the person declined', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const { inv } = await world(konnect);
  const client = await register(base);

  const p = await page(base, idp, client, 'konjir choose:kolab');
  const declined = await p.post({ pick: `decline:${inv.id}` });
  expect(declined.res.status).toBe(200);
  expect(declined.html).toContain('You declined the invitation to anns.');
  expect(buttons(declined.html)).toStrictEqual(['pick=team:bobs', 'decision=deny']);
  // The same form again: declined once is declined.
  const twice = await p.post({ pick: `decline:${inv.id}` });
  expect(twice.res.status).toBe(400);
  expect(twice.html).toMatch(/that invitation isn&#39;t one waiting for you/);
  const denied = await p.post({ decision: 'deny' });
  expect(denied.left!.searchParams.get('error')).toBe('access_denied');
  expect(denied.left!.searchParams.get('error_description')).toBe('the person declined');

  // Someone new, with no invitation and no team.
  const q = await page(base, idp, client, 'konjir choose:kolab', { subject: '55', login: 'dee' });
  expect(q.html).toContain('No invitation waits for <code>dee</code>, and you are a member of no team yet.');
  expect(q.html).toContain('run <code>konnect team create &lt;name&gt;</code>');
  expect(buttons(q.html)).toStrictEqual(['decision=deny']);
  // Where konnect is by invitation, only a Konjir admin is told how to make a team.
  konnect.selfRegistration.open = false;
  const invitedOnly = await page(base, idp, client, 'konjir choose:kolab', { subject: '55', login: 'dee' });
  expect(invitedOnly.html).not.toContain("konnect team create");
  expect(invitedOnly.html).toContain("Only a Konjir admin makes teams here.");
  konnect.selfRegistration.open = true;
  // Allow with nothing chosen is no choice.
  expect((await q.post({ decision: 'allow' })).res.status).toBe(400);
  // Closed, the app is told there was nothing to choose, so it can say what to do.
  const closed = await q.post({ decision: 'deny' });
  expect(closed.left!.searchParams.get('error_description')).toBe('nothing to sign in to: no invitation waits for this account, and it is a member of no team. Make a team, or ask a team\'s owner to invite this GitHub account');
});

test('team:<name>: a free name is made with no agent; a member is signed in; someone else\'s is refused with a free name, and the app is told so', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  await world(konnect);
  const client = await register(base);

  const make = await page(base, idp, client, 'konjir team:acme');
  expect(/<title>([^<]*)<\/title>/.exec(make.html)?.[1]).toBe('Make acme · konnect');
  expect(make.html).toContain('<h1>Make <code>acme</code></h1>');
  expect(make.html).toContain('New: made now, private, yours. No agent is made.');
  expect(buttons(make.html)).toStrictEqual(['decision=allow', 'decision=deny']);
  expect(make.html).not.toMatch(/type="(radio|text)"/);
  const made = await make.post({ decision: 'allow', shown: 'make' });
  const t = await tokenFor(base, client, made.left!.searchParams.get('code')!);
  expect(t.body.scope).toBe('konjir team:acme kolab:acme');
  expect(await konnect.teamRow('acme')).toMatchObject({ owner: 'bob', visibility: 'private' });
  expect(await konnect.listActors({ owner: 'bob' })).toStrictEqual([]);

  const member = await page(base, idp, client, 'konjir team:acme');
  expect(member.html).toContain('<h1>Sign in to <code>acme</code></h1>');
  expect(member.html).toContain('You are a member: you hold Admin');
  // What the page showed is what Allow does: a hand-made `shown` that differs is refused.
  expect((await member.post({ decision: 'allow', shown: 'make' })).html).toContain('team acme changed since this page was shown');
  const signed = await member.post({ decision: 'allow', shown: 'member' });
  expect((await tokenFor(base, client, signed.left!.searchParams.get('code')!)).body.scope).toBe('konjir team:acme kolab:acme');

  const theirs = await page(base, idp, client, 'konjir team:anns', { subject: '55', login: 'dee' });
  expect(theirs.html).toContain('<h1>This sign-in can\'t be allowed</h1>');
  expect(theirs.html).toContain('The name anns-dee is free.');
  expect(buttons(theirs.html)).toStrictEqual(['decision=deny']);
  // Allow from a hand-made form is refused all the same: it denies, saying why, and joins nothing.
  const forced = await theirs.post({ decision: 'allow', shown: 'member' });
  expect(forced.left!.searchParams.get('error')).toBe('access_denied');
  expect(forced.left!.searchParams.get('error_description')).toBe('the sign-in can\'t be allowed: the team name anns is taken, by a team you aren\'t a member of: names are unique across Konjir, and this sign-in never joins anyone else\'s team. The name anns-dee is free.');
  expect(await konnect.access('dee', 'anns')).toMatchObject({ level: null });
});

test('team:<name> with an intent: the page says plainly whether Allow creates or joins; join refuses a free name as no such team, create refuses a taken one with a free name, and the app is told so', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  await world(konnect);
  const client = await register(base);

  // Without an intent, the page says which will happen too.
  const plain = await page(base, idp, client, 'konjir team:acme');
  expect(plain.html).toContain('Allowing it creates a new team, <code>acme</code>, and joins no existing one.');
  expect(plain.html).not.toContain('asked only to');

  // join, free name: refused, nothing made, and no free name offered.
  const nothing = await page(base, idp, client, 'konjir team:acme intent:join');
  expect(nothing.html).toContain('<h1>This sign-in can\'t be allowed</h1>');
  expect(nothing.html).toContain('no team named acme exists, so there is nothing to join and nothing was made');
  expect(nothing.html).not.toMatch(/is free/);
  expect(buttons(nothing.html)).toStrictEqual(['decision=deny']);
  const forced = await nothing.post({ decision: 'allow', shown: 'make' });
  expect(forced.left!.searchParams.get('error_description')).toMatch(/^the sign-in can't be allowed: no team named acme exists/);
  expect(await konnect.teamRow('acme')).toBeUndefined();

  // join, a member: Allow joins, and says it creates nothing.
  const joining = await page(base, idp, client, 'konjir team:bobs intent:join');
  expect(joining.html).toContain('<h1>Sign in to <code>bobs</code></h1>');
  expect(joining.html).toContain('Allowing it joins <code>bobs</code>, a team you are already a member of, and creates nothing.');
  expect(joining.html).toContain('konnect asked only to join an existing team.');
  const joined = await joining.post({ decision: 'allow', shown: 'member' });
  expect((await tokenFor(base, client, joined.left!.searchParams.get('code')!)).body.scope).toBe('konjir team:bobs kolab:bobs');

  // create, the person's own team: refused with a free name, even though they are a member.
  const own = await page(base, idp, client, 'konjir team:bobs intent:create');
  expect(own.html).toContain('<h1>This sign-in can\'t be allowed</h1>');
  expect(own.html).toContain('The name bobs-bob is free.');
  const told = await own.post({ decision: 'deny' });
  expect(told.left!.searchParams.get('error_description')).toBe('the sign-in can\'t be allowed: the team name bobs is taken, by a team you are a member of: join it instead of creating it. This sign-in only creates a new team, and names are unique across Konjir. The name bobs-bob is free.');

  // create, a free name: Allow creates it, and says it joins nothing.
  const creating = await page(base, idp, client, 'konjir team:acme intent:create');
  expect(creating.html).toContain('<h1>Make <code>acme</code></h1>');
  expect(creating.html).toContain('Allowing it creates a new team, <code>acme</code>, and joins no existing one.');
  expect(creating.html).toContain('konnect asked only to create a new team.');
  const created = await creating.post({ decision: 'allow', shown: 'make' });
  expect(created.left!.searchParams.get('code')).toBeTruthy();
  expect(await konnect.teamRow('acme')).toMatchObject({ owner: 'bob', visibility: 'private' });

  // A bad intent is refused as a bad scope.
  const bad = await page(base, idp, client, 'konjir team:acme intent:admin');
  expect(bad.html).toContain('isn&#39;t intent:join or intent:create');
});

test('a sign-in that leaves the team to the page is only for an app on the person\'s own computer: a hosted app\'s page offers only Deny, and the app is told why', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  await world(konnect);
  const hosted = await register(base, ['https://app.example/cb']);
  for (const scope of ['konjir choose:kolab', 'konjir team:acme']) {
    const p = await page(base, idp, hosted, scope, BOB, 'https://app.example/cb');
    expect(p.html).toContain('only for an app on your own computer');
    expect(buttons(p.html)).toStrictEqual(['decision=deny']);
    const forced = await p.post({ pick: 'team:bobs', decision: 'allow', shown: 'make' });
    expect(forced.left!.searchParams.get('error_description')).toMatch(/^the sign-in can't be allowed: a sign-in that leaves its team to this page is only for an app on your own computer/);
  }
  expect(await konnect.teamRow('acme')).toBeUndefined();
  // A scope that names it badly is refused the same way, Deny alone.
  const client = await register(base);
  const bad = await page(base, idp, client, 'konjir team:acme kolab:bobs');
  expect(bad.html).toContain('the app asked for a sign-in konnect can&#39;t do: it mixes');
  expect(buttons(bad.html)).toStrictEqual(['decision=deny']);
  // A Konjir admin is told the app gets every admin verb.
  await konnect.makeAdmin('bob', { by: 'admin' });
  const admin = await page(base, idp, client, 'konjir team:bobs');
  expect(admin.html).toContain('You are a Konjir admin: this app can run every admin verb as you.');
});

test('konnect\'s own app, every redirect URI on its schemes, may sign the person in on these pages too; a client mixing its scheme with any other redirect gets only Deny', async () => {
  const konnect = await openKonnect();
  const { base, idp } = await serve(konnect);
  const { inv } = await world(konnect);
  const APP = 'https://www.konjir.com/konnect/app/oauth';
  const app = await register(base, [APP, 'com.konjir.konnect.dev:/oauth', 'com.konjir.konnect.preview:/oauth']);
  const exchange = async (code: string, redirect: string) => {
    const r = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: app, redirect_uri: redirect, code_verifier: VERIFIER }).toString() });
    return { status: r.status, body: await r.json() as Record<string, string> };
  };

  // choose:kolab: the page, on "this device", may lead to the app's scheme. For a person with a team
  // it is about who signed in alone (switch-team.test.ts), the invitation waiting taken in the app.
  const p = await page(base, idp, app, 'konjir choose:kolab', BOB, APP);
  expect(p.res.status).toBe(200);
  expect(p.res.headers.get('content-security-policy')).toContain(`form-action 'self' https://www.konjir.com;`);
  expect(p.html).toContain(`<strong>konnect</strong> on this device asks to work in konnect as you, <code>bob</code>, and gets its answer at <code>https://www.konjir.com</code>`);
  expect(buttons(p.html)).toStrictEqual(['pick=continue', 'pick=other-account']);
  expect(p.html).not.toContain(inv.id);
  const done = await p.post({ pick: 'continue' });
  expect(done.res.status).toBe(303);
  expect(done.left!.toString()).toMatch(/^https:\/\/www\.konjir\.com\/konnect\/app\/oauth\?code=kjc_[^&]+&state=st&iss=/);
  const code = done.left!.searchParams.get('code')!;
  const t = await exchange(code, APP);
  expect([t.status, t.body.scope]).toStrictEqual([200, 'konjir team:bobs kolab:bobs']);
  expect((await konnect.sessionInfo(t.body.access_token)).actor).toBe('bob');
  // Replayed, the code is refused, and the grant it opened revoked.
  expect((await exchange(code, APP)).body.error).toBe('invalid_grant');
  expect(await konnect.sessionOpen(t.body.access_token)).toBe(false);

  // team:<name> intent:create, from the preview build's scheme: made, and signed in.
  const PREVIEW = 'com.konjir.konnect.preview:/oauth';
  const make = await page(base, idp, app, 'konjir team:acme intent:create', BOB, PREVIEW);
  expect(make.res.headers.get('content-security-policy')).toContain(`form-action 'self' com.konjir.konnect.preview:;`);
  expect(buttons(make.html)).toStrictEqual(['decision=allow', 'decision=deny']);
  const made = await make.post({ decision: 'allow', shown: 'make' });
  expect(made.left!.protocol).toBe('com.konjir.konnect.preview:');
  expect((await exchange(made.left!.searchParams.get('code')!, PREVIEW)).body.scope).toBe('konjir team:acme kolab:acme');
  // team:<name> intent:join, from the dev build's.
  const DEV = 'com.konjir.konnect.dev:/oauth';
  const join = await page(base, idp, app, 'konjir team:acme intent:join', BOB, DEV);
  const joined = await join.post({ decision: 'allow', shown: 'member' });
  expect((await exchange(joined.left!.searchParams.get('code')!, DEV)).body.scope).toBe('konjir team:acme kolab:acme');

  // Its scheme beside anything else, https or loopback, is no app on the person's own device: only Deny, and Allow forced is refused.
  for (const [other, redirect] of [['https://app.example/cb', APP], ['https://app.example/cb', 'https://app.example/cb'], [CB, APP], [CB, CB]]) {
    const mixed = await register(base, [APP, other]);
    for (const scope of ['konjir choose:kolab', 'konjir team:mixed', 'konjir team:bobs intent:join', 'konjir team:mixed intent:create']) {
      const m = await page(base, idp, mixed, scope, BOB, redirect);
      expect([other, redirect, scope, buttons(m.html)]).toStrictEqual([other, redirect, scope, ['decision=deny']]);
      expect(m.html).toContain('only for an app on your own computer or phone, such as konnect');
      const forced = await m.post({ pick: 'team:bobs', decision: 'allow', shown: scope.includes('bobs') ? 'member' : 'make' });
      expect(forced.left!.searchParams.get('code')).toBeNull();
      expect(forced.left!.searchParams.get('error_description')).toMatch(/^the sign-in can't be allowed: a sign-in that leaves its team to this page is only for an app on your own computer or phone/);
    }
  }
  expect(await konnect.teamRow('mixed')).toBeUndefined();
});

test('GitHub\'s lookup asks GET /users/<login> as the OAuth app, for the account\'s numeric id and whether it is a person\'s; a 404 is no account, and nothing but a username reaches the path', async () => {
  const asked: { url: string; auth: string | null }[] = [];
  const fake = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, auth: new Headers(init?.headers).get('authorization') });
    if (url.endsWith('/users/bob')) return new Response(JSON.stringify({ id: 22, login: 'Bob', type: 'User' }), { status: 200 });
    if (url.endsWith('/users/acme')) return new Response(JSON.stringify({ id: 99, login: 'acme', type: 'Organization' }), { status: 200 });
    if (url.endsWith('/users/down')) return new Response('{}', { status: 503 });
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  const gh = new GitHubIdentity({ clientId: 'cid', clientSecret: 'secret', apiOrigin: 'https://api.github.test', fetch: fake as typeof fetch });
  expect(await gh.lookup('bob')).toStrictEqual({ subject: '22', login: 'Bob', person: true });
  expect(asked[0]).toStrictEqual({ url: 'https://api.github.test/users/bob', auth: `Basic ${Buffer.from('cid:secret').toString('base64')}` });
  expect(await gh.lookup('acme')).toStrictEqual({ subject: '99', login: 'acme', person: false });
  expect(await gh.lookup('ghost')).toBeUndefined();
  await expect(gh.lookup('down')).rejects.toThrow(/GitHub didn't say who down is \(503\)/);
  const before = asked.length;
  for (const bad of ['../orgs/x', 'a/b', 'bob?x=1', '-bob', 'a'.repeat(40)]) expect(await gh.lookup(bad)).toBeUndefined();
  expect(asked.length).toBe(before);
});
