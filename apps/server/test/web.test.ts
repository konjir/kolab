// The web interface's API and event stream (W3.1, API8): a person signs in with a session token,
// reads a spec with its questions and marks beside each element, answers, asks, settles marks,
// submits and reviews, all through the same engine calls as the agents' verbs, inside their kolab.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from '@jest/globals';
import type { Kolab } from '@konjir/engine';
import { agentsMay, closeAtEnd, els, people, registeredRepository, setup, TEST_KOLAB } from '@konjir/engine/testing';
import { cursorFor, REVIEW_EVIDENCE_SHOWN, scoped } from '@konjir/engine';
import type {
  KolabAccessView, PolicySet, PolicyView, WebActivityView, WebCase, WebCasesView, WebEvent, WebForeignKolab, WebInvitesView, WebMark, WebNodeView, WebOutcome, WebWorkView, WebOverview,
  WebQueriesView, WebQuery, WebReviewsView, WebRuling, WebVersionsView, WebWorkOutcome, WebWorkReview,
} from '@konjir/types';
import { startServer } from '../src/server.js';
import { ADMIN_DOER, nobodyCanReview, REFRESH_HEADER, THREADS_PER_ELEMENT } from '@konjir/types';

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

async function serve(kolab: Kolab, opts: { webRoot?: string | null } = {}) {
  const server = await startServer({ adminToken: 'admin-token', kolab, webRoot: opts.webRoot ?? null, webVersionsPollMs: 100 });
  closeAtEnd(server);
  return new URL(server.url).origin;
}

/** A page of Kolab's signed in as `token`: calls the API as the browser would, with its cookie and origin. */
async function signIn(base: string, token: string) {
  const res = await fetch(`${base}/api/session`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ token }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.getSetCookie()[0];
  expect(cookie).toMatch(/^konjir_session=.+; Path=\/; HttpOnly; SameSite=Strict$/);   // a session cookie: no Max-Age
  const jar = cookie.split(';')[0];
  const call = async <T = unknown>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
    const r = await fetch(`${base}/api/${path}`, {
      method, headers: { cookie: jar, origin: base, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : undefined) as T };
  };
  return { me: await res.json(), call, jar };
}

/** Alice's spec and Bob's binding, linked element by element, with a question on R1. */
async function specAndBinding() {
  const ctx = await setup();
  const { kolab, product, engineer } = ctx;
  await kolab.createNode(product, 'spec', 'Orders', 'orders');
  await kolab.commit(product, 'orders', { elements: els({ R1: 'Office staff can cancel an order.', R2: 'A cancelled order is refunded in full.' }) });
  await kolab.createNode(engineer, 'binding', 'Orders on Postgres', 'orders-pg');
  await kolab.commit(engineer, 'orders-pg', { elements: els({ b1: 'orders.status allows cancel from Open.', b2: 'Refunds go through the payments queue.' }) });
  for (const [b, r] of [['b1', 'R1'], ['b2', 'R2']]) {
    const v = await kolab.latestCommitted('orders-pg');
    await kolab.link(engineer, { kind: 'dependency', source: v!.id, sourceElement: b, target: (await kolab.latestCommitted('orders'))!.id, targetElement: r });
  }
  const q = await kolab.raiseQuery(engineer, 'kj:orders#R1', 'From which statuses?');
  return { ...ctx, q };
}

test('a person signs in with a session token; the admin token, a stranger, another host or origin are refused', async () => {
  const { kolab, product } = await setup();
  const base = await serve(kolab);
  const post = (body: unknown, headers: Record<string, string> = { origin: base }) => fetch(`${base}/api/session`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  expect((await post({ token: 'admin-token' })).status).toBe(401);
  expect((await post({ token: 'kjs_nope' })).status).toBe(401);
  expect((await post({ token: product }, { origin: 'http://evil.example' })).status).toBe(403);
  expect((await post({ token: product }, {})).status).toBe(403);   // no origin at all
  expect((await post({ token: product }, { origin: 'null' })).status).toBe(403);   // an opaque origin
  expect((await fetch(`${base}/api/me`)).status).toBe(401);

  const { me, call, jar } = await signIn(base, product);
  expect(me).toMatchObject({ actor: 'alice', kind: 'person', role: 'product', layer: 'functional', kolab: 'test' });
  expect((await call('me')).body).toStrictEqual(me);
  // The token is never in a response body, and a refusal masks any that an error carries.
  expect(JSON.stringify((await call('overview')).body)).not.toContain(product);

  // A request naming a host Kolab doesn't serve is refused, as /mcp refuses it (DNS rebinding).
  const port = new URL(base).port;
  const status = await new Promise<number>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/api/me', headers: { host: `evil.example:${port}`, cookie: jar } }, (r) => { r.resume(); resolve(r.statusCode!); })
      .on('error', reject).end();
  });
  expect(status).toBe(403);

  // An agent's session is refused: the web interface is for people.
  await people(kolab, 'alice-pm', { owner: 'alice', layers: ['functional'] });
  const agent = await kolab.openSession('alice-pm', 'product');
  expect((await post({ token: agent })).status).toBe(403);
  // …and signing out with one in the cookie clears the cookie but ends nothing.
  const agentOut = await fetch(`${base}/api/session`, { method: 'DELETE', headers: { origin: base, cookie: `konjir_session=${agent}` } });
  expect([agentOut.status, await kolab.sessionOpen(agent)]).toStrictEqual([204, true]);

  // Signing out ends the session itself, so the token is revoked everywhere, and clears the cookie.
  const out = await fetch(`${base}/api/session`, { method: 'DELETE', headers: { origin: base, cookie: jar } });
  expect(out.status).toBe(204);
  expect(out.headers.getSetCookie()[0]).toMatch(/^konjir_session=; .*Max-Age=0/);
  expect(await kolab.sessionOpen(product)).toBe(false);
  expect((await call('me')).status).toBe(401);
});

test('behind the TLS proxy the cookie is __Host- prefixed: Secure, Path=/, no Domain', async () => {
  const { kolab, product } = await setup();
  // The server names its public host in its URL, so give it a port of our own to reach it on.
  const port = await new Promise<number>((resolve) => { const t = createServer().listen(0, '127.0.0.1', () => { const p = (t.address() as AddressInfo).port; t.close(() => resolve(p)); }); });
  closeAtEnd(await startServer({ adminToken: 'admin-token', kolab, port, webRoot: null, publicHost: 'kolab.example.com' }));
  const res = await new Promise<{ status: number; cookie: string }>((resolve, reject) => {
    const body = JSON.stringify({ token: product });
    const r = request({ host: '127.0.0.1', port, path: '/api/session', method: 'POST',
      headers: { host: 'kolab.example.com', origin: 'https://kolab.example.com', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
    (x) => { x.resume(); resolve({ status: x.statusCode!, cookie: String(x.headers['set-cookie']?.[0]) }); });
    r.on('error', reject);
    r.end(body);
  });
  expect(res.status).toBe(200);
  expect(res.cookie).toMatch(/^__Host-konjir_session=.+; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
});

test("another kolab's card says what waits there for someone who writes a layer of it, and nothing to a reader (D49)", async () => {
  const { kolab, product } = await setup();
  await kolab.addActor('erin');
  await kolab.addActor('fay');
  await kolab.createKolab('other', { owner: 'erin', title: 'Other' });
  await kolab.createKolab('third', { owner: 'fay', title: 'Third' });
  for (const [k, who] of [['other', 'erin'], ['third', 'fay']]) {
    const erin = await kolab.openSession(who, 'product', { kolab: k });
    await kolab.createNode(erin, 'spec', 'Secret', `secret-${k}`);
    await kolab.commit(erin, `secret-${k}`, { elements: els({ S1: 'Only those who write know.' }) });
    await kolab.raiseQuery(erin, `kj:secret-${k}#S1`, 'Who reads it?');
  }
  // Granted once each spec is committed, so it isn't alice's to review.
  await kolab.grant('other', 'alice', 'write', { layers: ['functional'] });
  await kolab.grant('third', 'alice', 'read');
  const alice = await signIn(await serve(kolab), product);
  const kolabs = (await alice.call<WebOverview>('overview')).body.kolabs;
  expect(kolabs.map((k) => [k.id, k.waiting ?? null])).toStrictEqual([
    ['other', { reviews: 0, questions: 1, marks: 0, cases: 0 }], ['test', null], ['third', null]]);
});

test('whether a request carries a session is said without a 401, and without checking it', async () => {
  const { kolab, product } = await setup();
  const base = await serve(kolab);
  const present = async (cookie?: string) => (await fetch(`${base}/api/session/present`, { headers: { origin: base, ...(cookie ? { cookie } : {}) } })).json();
  expect(await present()).toStrictEqual({ present: false });
  const alice = await signIn(base, product);
  expect(await present(alice.jar)).toStrictEqual({ present: true });
  expect(await present('konjir_session=nonsense')).toStrictEqual({ present: true });
});

test('switching kolab or role ends the session and opens another, and a person makes a kolab of their own', async () => {
  const { kolab, product } = await setup();
  await kolab.createKolab('second', { owner: 'test-org' });
  await kolab.grant('second', 'alice', 'read');
  const base = await serve(kolab);
  const alice = await signIn(base, product);
  const kolabs = (await alice.call<WebOverview>('overview')).body.kolabs;
  expect(kolabs.map((k) => [k.id, k.current, k.access.level])).toStrictEqual([['second', false, 'read'], ['test', true, 'write']]);

  const moved = await alice.call<{ kolab: string; role: string }>('session/switch', { kolab: 'second', role: 'engineer' });
  expect([moved.status, moved.body.kolab, moved.body.role]).toStrictEqual([200, 'second', 'engineer']);
  expect(await kolab.sessionOpen(product)).toBe(false);   // the switch replaced it, on the same machine (D103)
  expect((await alice.call('me')).status).toBe(401);       // the old cookie is dead…
  expect((await alice.call('session/switch', { kolab: 'nowhere', role: 'product' })).status).toBe(401);
  const sessions = (await kolab.db.query<{ n: number }>(`select count(*)::int as n from session where actor_id = 'alice' and ended_at is null`)).rows[0].n;
  expect(sessions).toBe(1);                                 // …and exactly one is open, in second

  // A kolab the person can't reach is refused, and the session stays as it was (one transaction).
  const carol = await kolab.openSession('carol', 'product');
  const again = await signIn(base, carol);
  expect((await again.call('session/switch', { kolab: 'second', role: 'product' })).status).toBe(403);
  expect([await kolab.sessionOpen(carol), (await again.call<{ kolab: string }>('me')).body.kolab]).toStrictEqual([true, 'test']);
  // Carol only reads, so she can't make a kolab (D54 lets people with Write).
  expect((await again.call('session/kolab', { name: 'carols', title: 'Carol\'s' })).status).toBe(403);

  // Erin, who writes, makes one: private, hers, and her session moves into it.
  await people(kolab, 'erin');
  const erin = await signIn(base, await kolab.openSession('erin', 'product'));
  const made = await erin.call<{ kolab: string }>('session/kolab', { name: 'erins', title: 'Erin\'s' });
  expect([made.status, made.body.kolab]).toStrictEqual([201, 'erins']);
  expect((await kolab.listKolabs()).find((k) => k.id === 'erins')).toMatchObject({ owner: 'erin', visibility: 'private' });
  expect((await erin.call('session/kolab', { name: 'more', title: 'More' })).status).toBe(401);   // that session moved on
});

test('a spec reads with its questions and notes beside each element, and a changed spec shows what went stale and how', async () => {
  const { kolab, product, engineer, q } = await specAndBinding();
  const base = await serve(kolab);
  const alice = await signIn(base, product);

  const spec = (await alice.call<WebNodeView>('nodes/orders')).body;
  expect(spec.reading).toMatchObject({ seq: 1, state: 'committed', author: 'alice' });
  expect(spec.can_write).toBe(true);
  const r1 = spec.elements.find((e) => e.id === 'R1')!;
  expect(r1.queries.map((x) => [x.id, x.state, x.question, x.raised_by, x.layer])).toStrictEqual([[q, 'open', 'From which statuses?', 'bob', 'functional']]);
  expect(r1.relied_on_by.map((l) => [l.source.node, l.source.element])).toStrictEqual([['orders-pg', 'b1']]);

  const overview = (await alice.call<WebOverview>('overview')).body;
  expect(overview.counts).toStrictEqual({ stale: 0, waiting: 1, reviews: 0, open: 1, cases: 0 });
  expect(overview.nodes.map((n) => [n.name, n.layer, n.latest])).toStrictEqual([['orders-pg', 'technical', 1], ['orders', 'functional', 1]]);

  // Alice answers, and edits R1 through the page: alone on the functional layer, it commits unreviewed.
  expect((await alice.call(`queries/${q}/answer`, { answer: 'Open or Assigned.' })).status).toBe(200);
  const out = (await alice.call<WebOutcome>('nodes/orders/submit', { base: 1, changes: [{ kind: 'override', element: 'R1', text: 'Office staff can cancel an Open or Assigned order.' }] })).body;
  expect(out).toMatchObject({ ok: true, committed: true, seq: 2, unreviewed: true, abandoned: false });

  // b1 relied on R1, so it is stale, with the text it was written against and the text now.
  const bob = await signIn(base, engineer);
  const binding = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  const [mark] = binding.elements.find((e) => e.id === 'b1')!.marks;
  expect(mark).toMatchObject({
    reason: 'changed', node: 'orders-pg', element: 'b1',
    target: { node: 'orders', element: 'R1', pinned: 1, now: 2, before: 'Office staff can cancel an order.', after: 'Office staff can cancel an Open or Assigned order.' },
  });
  expect(binding.elements.find((e) => e.id === 'b1')!.relies_on[0].mark?.id).toBe(mark.id);
  expect(binding.elements.find((e) => e.id === 'b2')!.marks).toStrictEqual([]);
  // Reading the spec's older version compares it with nothing before it; the latest with v1.
  expect((await alice.call<WebNodeView>('nodes/orders')).body.compared_with?.seq).toBe(1);
  expect((await alice.call<WebNodeView>('nodes/orders?version=1')).body.compared_with).toBeNull();

  // Only the layer that owns it settles a mark (LNK6): Alice can't, Bob can.
  expect((await alice.call(`marks/${mark.id}/clear`, {})).status).toBe(403);
  expect((await bob.call(`marks/${mark.id}/clear`, {})).status).toBe(200);
  expect((await bob.call<{ marks: WebMark[] }>('marks')).body.marks).toStrictEqual([]);

  // Bob drops b2's link to R2 in a draft (konjir_draft's unlink); it commits without it.
  const b2 = binding.elements.find((e) => e.id === 'b2')!.relies_on[0];
  expect((await bob.call<WebOutcome>('nodes/orders-pg/submit', { base: 1, changes: [], unlink: [b2.edge] })).body).toMatchObject({ committed: true, seq: 2 });
  expect((await bob.call<WebNodeView>('nodes/orders-pg')).body.elements.find((e) => e.id === 'b2')!.relies_on).toStrictEqual([]);

  // Asking from the page routes to the layer that owns the answer; a note too.
  expect((await bob.call('queries', { node: 'orders', element: 'R2', kind: 'note', text: 'Assuming refunds include shipping.' })).status).toBe(201);
  const queries = (await alice.call<{ queries: WebQuery[] }>('queries')).body.queries;
  expect(queries.map((x) => [x.kind, x.state, x.address, x.layer])).toStrictEqual([
    ['note', 'open', 'kj:orders@2#R2', 'functional'], ['question', 'answered', 'kj:orders@1#R1', 'functional'],
  ]);
  const activity = (await alice.call<{ items: { actor: string; text: string }[] }>('activity')).body.items;
  expect(activity.map((a) => `${a.actor} ${a.text}`)).toEqual(expect.arrayContaining([
    expect.stringMatching(/^alice committed kj:orders@2/), 'bob left a note on kj:orders@2#R2',
    // Who made each node (W2.20).
    'alice made kj:orders · Orders', expect.stringMatching(/^bob made kj:orders-pg · /),
  ]));
});

test('a version goes through review in the page: in review, changes requested, resubmitted, approved', async () => {
  const { kolab, product } = await specAndBinding();
  await people(kolab, 'dave', { layers: ['functional'] });
  const reviewer = await kolab.openSession('dave', 'product');
  const base = await serve(kolab);
  const alice = await signIn(base, product);
  const dave = await signIn(base, reviewer);

  const submitted = (await alice.call<WebOutcome>('nodes/orders/submit', { base: 1, changes: [{ kind: 'add', element: 'R3', text: 'A cancellation is confirmed by email.' }] })).body;
  expect(submitted).toMatchObject({ ok: false, in_review: true, seq: 2, reviewers: ['dave'] });
  const seen = (await dave.call<WebNodeView>('nodes/orders')).body;
  expect(seen.in_review).toStrictEqual([expect.objectContaining({ seq: 2, author: 'alice', reviewers: ['dave'], for_me: true })]);
  expect((await alice.call<WebNodeView>('nodes/orders')).body.in_review[0].for_me).toBe(false);
  // The reviewer reads the version in review against the version it was built on.
  const reading = (await dave.call<WebNodeView>('nodes/orders?version=2')).body;
  expect([reading.reading?.state, reading.compared_with?.seq, reading.elements.map((e) => e.id)]).toStrictEqual(['in_review', 1, ['R1', 'R2', 'R3']]);
  expect((await alice.call('nodes/orders/versions/2/review', { verdict: 'approve' })).status).toBe(409);   // not your own
  expect((await dave.call('nodes/orders/versions/2/review', { verdict: 'request_changes' })).status).toBe(400);   // needs a note

  expect((await dave.call<WebOutcome>('nodes/orders/versions/2/review', { verdict: 'request_changes', note: 'Say which email.' })).body).toMatchObject({ ok: false, in_review: false });
  expect((await alice.call<WebNodeView>('nodes/orders')).body.drafts.map((d) => [d.seq, d.state])).toStrictEqual([[2, 'drafted']]);
  expect((await alice.call<WebOutcome>('nodes/orders/versions/2/resubmit', {})).body).toMatchObject({ in_review: true, seq: 2 });
  expect((await dave.call<WebOutcome>('nodes/orders/versions/2/review', { verdict: 'approve', note: 'Fine.' })).body).toMatchObject({ ok: true, committed: true, seq: 2 });
  expect((await alice.call<WebNodeView>('nodes/orders')).body.reading).toMatchObject({ seq: 2, state: 'committed' });

  // A draft that fails Kolab's checks is abandoned, and the page keeps the edits.
  const empty = (await alice.call<WebOutcome>('nodes/orders/submit', { base: 2, changes: [{ kind: 'override', element: 'R2', text: '   ' }] })).body;
  expect(empty).toMatchObject({ ok: false, in_review: false, abandoned: true });
  expect((await alice.call<WebNodeView>('nodes/orders')).body.drafts).toStrictEqual([]);
  expect((await alice.call('nodes/orders/submit', { base: 2, changes: [] })).status).toBe(400);

  // Edits made on an older version are refused as stale, never laid over the newer one (CAS7).
  const late = await alice.call<{ error: string; message: string }>('nodes/orders/submit', { base: 1, changes: [{ kind: 'override', element: 'R1', text: 'Written against v1.' }] });
  expect([late.status, late.body.error]).toStrictEqual([409, 'stale']);
  expect(late.body.message).toMatch(/your edits were made on version 1, and it is at version 2 now/);
  expect((await alice.call<WebNodeView>('nodes/orders')).body.drafts).toStrictEqual([]);
});

test('a draft that came back is edited in place: the page resubmits it edited, and the new version carries the links it dropped and declared', async () => {
  const { kolab, engineer, product } = await specAndBinding();
  await people(kolab, 'erin', { layers: ['technical'] });
  const base = await serve(kolab);
  const bob = await signIn(base, engineer);
  const erinSession = await kolab.openSession('erin', 'engineer');
  const erin = await signIn(base, erinSession);

  // Bob drafts v2 as an agent would: b2's link dropped, a new b3 linked to R1.
  const b2 = (await bob.call<WebNodeView>('nodes/orders-pg')).body.elements.find((e) => e.id === 'b2')!.relies_on[0];
  const v2 = await kolab.draft(engineer, 'orders-pg', { elements: els({ b1: 'orders.status allows cancel from Open.', b2: 'Refunds go through the payments queue.', b3: 'Cancelling sends an email.' }), unlink: [{ link: b2.edge }] });
  await kolab.link(engineer, { kind: 'dependency', source: v2, sourceElement: 'b3', target: (await kolab.latestCommitted('orders'))!.id, targetElement: 'R1' });
  expect((await kolab.submit(engineer, v2)).in_review).toBe(true);
  expect((await erin.call<WebOutcome>('nodes/orders-pg/versions/2/review', { verdict: 'request_changes', note: 'Say which email.' })).status).toBe(200);
  expect((await bob.call<WebNodeView>('nodes/orders-pg')).body.drafts).toStrictEqual([expect.objectContaining({ seq: 2, state: 'drafted', base: 1 })]);
  // Meanwhile the spec b3 links to commits again, R1 still there: the carried link is pinned to orders@2, as a fresh link would be.
  await kolab.commit(product, 'orders', { elements: els({ R1: 'Office staff can cancel an order.', R2: 'A cancelled order is refunded in full, shipping included.' }) });

  // The page sends its changes against v1, edited, in place of v2.
  const out = (await bob.call<WebOutcome>('nodes/orders-pg/submit', { base: 1, replaces: 2, changes: [{ kind: 'add', element: 'b3', text: 'Cancelling sends the customer a cancellation email.' }] })).body;
  expect(out).toMatchObject({ in_review: true, seq: 3, reviewers: ['erin'] });
  const now = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  expect([now.drafts, now.versions.map((v) => [v.seq, v.state])]).toStrictEqual([[], [[3, 'in_review'], [1, 'committed']]]);
  const v3 = await kolab.readNode(engineer, 'orders-pg', 3);
  expect(v3.elements.map((e) => [e.element_id, e.text])).toStrictEqual([
    ['b1', 'orders.status allows cancel from Open.'], ['b2', 'Refunds go through the payments queue.'], ['b3', 'Cancelling sends the customer a cancellation email.'],
  ]);
  expect(v3.removes).toStrictEqual([{ kind: 'dependency', source: 'kj:orders-pg@3#b2', target: 'kj:orders#R2' }]);
  const own = await kolab.db.query(`select e.source_element_id, e.target_element_id, t.seq as target_seq from edge e join version v on v.id = e.source_version_id
    join version t on t.id = e.target_version_id where v.node_id = 'orders-pg' and v.seq = 3`);
  expect(own.rows).toStrictEqual([{ source_element_id: 'b3', target_element_id: 'R1', target_seq: 2 }]);

  // Approved, it commits as v3 did: b3 linked, b2's link gone.
  expect((await erin.call<WebOutcome>('nodes/orders-pg/versions/3/review', { verdict: 'approve' })).body).toMatchObject({ committed: true, seq: 3 });
  const committed = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  expect(committed.elements.map((e) => [e.id, e.relies_on.map((l) => l.target.element)])).toStrictEqual([['b1', ['R1']], ['b2', []], ['b3', ['R1']]]);

  // Only a draft built on the live version is edited: one built on an older one would undo what committed since.
  const v4 = await kolab.draft(engineer, 'orders-pg', { elements: els({ b1: 'x' }) });
  const v5 = await kolab.draft(erinSession, 'orders-pg', { elements: els({ b1: 'orders.status allows cancel from Open or Assigned.' }) });
  expect((await kolab.submit(erinSession, v5)).in_review).toBe(true);
  expect((await bob.call<WebOutcome>(`nodes/orders-pg/versions/${(await kolab.version(v5)).seq}/review`, { verdict: 'approve' })).body).toMatchObject({ committed: true });
  const old = await bob.call<{ error: string }>('nodes/orders-pg/submit', { base: (await kolab.latestCommitted('orders-pg'))!.seq, replaces: (await kolab.version(v4)).seq, changes: [{ kind: 'override', element: 'b1', text: 'y' }] });
  expect([old.status, old.body.error]).toStrictEqual([409, 'stale']);
});

test('editing a draft that came back: a carried link whose target element is gone is refused by name; two resubmits at once leave one version in review', async () => {
  const { kolab, engineer, product } = await specAndBinding();
  await people(kolab, 'erin', { layers: ['technical'] });
  const base = await serve(kolab);
  const bob = await signIn(base, engineer);
  const erin = await signIn(base, await kolab.openSession('erin', 'engineer'));
  const returned = async (text: string) => {
    const v = await kolab.draft(engineer, 'orders-pg', { elements: els({ b1: 'orders.status allows cancel from Open.', b2: 'Refunds go through the payments queue.', b3: text }) });
    await kolab.link(engineer, { kind: 'dependency', source: v, sourceElement: 'b3', target: (await kolab.latestCommitted('orders'))!.id, targetElement: 'R2' });
    expect((await kolab.submit(engineer, v)).in_review).toBe(true);
    const seq = (await kolab.version(v)).seq;
    expect((await erin.call(`nodes/orders-pg/versions/${seq}/review`, { verdict: 'request_changes', note: 'Not yet.' })).status).toBe(200);
    return seq;
  };

  // Two resubmits of one returned draft at once (a double click, two tabs): one goes into review, the other is refused, and the draft is abandoned once.
  const v2 = await returned('Refunds are emailed.');
  const edit = { base: 1, replaces: v2, changes: [{ kind: 'add', element: 'b3', text: 'Refunds are emailed to the customer.' }] };
  const both = await Promise.all([bob.call<WebOutcome>('nodes/orders-pg/submit', edit), bob.call<WebOutcome>('nodes/orders-pg/submit', edit)]);
  expect(both.map((r) => r.status).sort()).toStrictEqual([200, 409]);
  const after = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  expect([after.drafts, after.in_review.map((r) => r.author)]).toStrictEqual([[], ['bob']]);
  // While it waits, replacing another returned draft is refused: one version of Bob's in review per node.
  const waiting = after.in_review[0].seq;
  const v5 = await kolab.draft(engineer, 'orders-pg', { elements: els({ b1: 'orders.status allows cancel from Open.', b2: 'Refunds go through the payments queue.' }) });
  await kolab.db.query(`update version set state = 'drafted' where id = $1`, [v5]);   // as if returned
  const second = await bob.call<{ error: string; message: string }>('nodes/orders-pg/submit', { base: 1, replaces: (await kolab.version(v5)).seq, changes: [{ kind: 'override', element: 'b2', text: 'Refunds go through the queue.' }] });
  expect([second.status, second.body.error]).toStrictEqual([409, 'conflict']);
  expect(second.body.message).toMatch(new RegExp(`orders-pg@${waiting} of yours is in review already`));
  expect((await bob.call(`nodes/orders-pg/versions/${waiting}/abandon`, {})).status).toBe(200);
  expect((await bob.call(`nodes/orders-pg/versions/${(await kolab.version(v5)).seq}/abandon`, {})).status).toBe(200);

  // A returned draft links b3 to R2; the spec then commits without R2: the link can't be carried, and the refusal names it.
  const v = await returned('Refunds are emailed again.');
  await kolab.commit(product, 'orders', { elements: els({ R1: 'Office staff can cancel an order.' }) });
  const gone = await bob.call<{ error: string; message: string }>('nodes/orders-pg/submit', { base: 1, replaces: v, changes: [{ kind: 'add', element: 'b3', text: 'Refunds are emailed, always.' }] });
  expect(gone.status).toBe(400);
  expect(gone.body.message).toMatch(new RegExp(`orders-pg@${v} links to kj:orders@1#R2, which version 2 no longer has`));
  expect((await bob.call<WebNodeView>('nodes/orders-pg')).body.drafts.map((d) => d.seq)).toStrictEqual([v]);   // nothing written, the draft kept
});

/**
 * Bob's orders-pg draft, through the web API, with Erin to review it: `returned` drafts and submits a
 * version, with a link from b3 if asked, and Erin returns it with changes requested.
 */
async function returnedDrafts() {
  const { kolab, engineer, product } = await specAndBinding();
  await people(kolab, 'erin', { layers: ['technical'] });
  const base = await serve(kolab);
  const bob = await signIn(base, engineer);
  const erin = await signIn(base, await kolab.openSession('erin', 'engineer'));
  const returned = async (link?: { target: string; element: string; selector?: { exact: string; prefix?: string; suffix?: string } }) => {
    const v = await kolab.draft(engineer, 'orders-pg', { elements: els({ b1: 'orders.status allows cancel from Open.', b2: 'Refunds go through the payments queue.', b3: 'Refunds are emailed.' }) });
    if (link) await kolab.link(engineer, { kind: 'dependency', source: v, sourceElement: 'b3', target: link.target, targetElement: link.element, selector: link.selector });
    expect((await kolab.submit(engineer, v)).in_review).toBe(true);
    const seq = (await kolab.version(v)).seq;
    expect((await erin.call(`nodes/orders-pg/versions/${seq}/review`, { verdict: 'request_changes', note: 'Not yet.' })).status).toBe(200);
    return seq;
  };
  const inReview = async () => (await bob.call<WebNodeView>('nodes/orders-pg')).body.in_review.map((r) => r.seq);
  return { kolab, product, bob, returned, inReview };
}

// Replacing a draft claims it only while it is a draft.

test('replacing a draft and a "resubmit as it is" racing it: whichever wins, only it succeeds, and exactly one version waits in review', async () => {
  const { bob, returned, inReview } = await returnedDrafts();
  // A resubmit told "in review" is never abandoned behind its back.
  for (let round = 0; round < 3; round++) {
    const v = await returned();
    const [as, replaced] = await Promise.all([
      bob.call<WebOutcome>(`nodes/orders-pg/versions/${v}/resubmit`, {}),
      bob.call<WebOutcome>('nodes/orders-pg/submit', { base: 1, replaces: v, changes: [{ kind: 'add', element: 'b3', text: 'Refunds are emailed to the customer.' }] }),
    ]);
    expect([as.status, replaced.status].filter((x) => x === 200)).toHaveLength(1);
    const waiting = await inReview();
    expect(waiting).toHaveLength(1);
    if (as.status === 200) expect(waiting).toStrictEqual([v]);
    else expect(waiting).toStrictEqual([replaced.body.seq]);
    expect((await bob.call(`nodes/orders-pg/versions/${waiting[0]}/abandon`, {})).status).toBe(200);
  }
});

test('a draft resubmitted as it is, then replaced: the replacement is refused, and the resubmitted version stays in review', async () => {
  const { bob, returned, inReview } = await returnedDrafts();
  const v = await returned();
  expect((await bob.call(`nodes/orders-pg/versions/${v}/resubmit`, {})).status).toBe(200);
  const late = await bob.call<{ error: string }>('nodes/orders-pg/submit', { base: 1, replaces: v, changes: [{ kind: 'add', element: 'b3', text: 'x' }] });
  expect([late.status, await inReview()]).toStrictEqual([409, [v]]);
  expect((await bob.call(`nodes/orders-pg/versions/${v}/abandon`, {})).status).toBe(200);
});

test('replacing a draft whose quote no longer stands where it pointed is refused before anything is written', async () => {
  const { kolab, product, bob, returned } = await returnedDrafts();
  const orders = (await kolab.latestCommitted('orders'))!;
  const quoted = await returned({ target: orders.id, element: 'R2', selector: { exact: 'refunded in full' } });
  await kolab.commit(product, 'orders', { elements: els({ R1: 'Office staff can cancel an order.', R2: 'A cancelled order is refunded, less shipping.' }) });
  const seqs = async () => (await bob.call<WebNodeView>('nodes/orders-pg')).body.versions.length;
  const before = await seqs();
  const quote = await bob.call<{ message: string }>('nodes/orders-pg/submit', { base: 1, replaces: quoted, changes: [{ kind: 'add', element: 'b3', text: 'y' }] });
  expect(quote.status).toBe(400);
  expect(quote.body.message).toMatch(new RegExp(`orders-pg@${quoted} quotes "refunded in full" in kj:orders@1#R2, which version 2 no longer says as quoted`));
  expect(await seqs()).toBe(before);
  // The refused replacement left the draft it would have replaced as it was.
  expect((await bob.call(`nodes/orders-pg/versions/${quoted}/abandon`, {})).status).toBe(200);
});

test('replacing a draft with a link into another kolab Bob read when he drafted, and reads no longer: refused, naming nothing of that kolab\'s work', async () => {
  const { kolab, bob, returned } = await returnedDrafts();
  await kolab.addActor('olga');
  await kolab.createKolab('other', { owner: 'olga' });
  const olga = await kolab.openSession('olga', 'product', { kolab: 'other' });
  await kolab.createNode(olga, 'prototype', 'Secret', 'secret');
  await kolab.commit(olga, 'secret', { elements: els({ S1: 'Only olga knows.' }) });
  await kolab.grant('other', 'bob', 'read');
  const foreign = await returned({ target: (await kolab.latestCommitted('secret'))!.id, element: 'S1' });
  await kolab.revoke('other', 'bob');
  await kolab.commit(olga, 'secret', { elements: els({ S2: 'Olga moved it.' }) });
  const hidden = await bob.call<{ message: string }>('nodes/orders-pg/submit', { base: 1, replaces: foreign, changes: [{ kind: 'add', element: 'b3', text: 'z' }] });
  expect(hidden.status).toBe(400);
  expect(hidden.body.message).toMatch(new RegExp(`orders-pg@${foreign}'s link from b3 points into work you no longer read`));
  expect(hidden.body.message).not.toMatch(/secret|S1|S2|other|version 2/);
});

test('a page reads and writes only its session\'s kolab', async () => {
  const { kolab, product, q } = await specAndBinding();
  await kolab.addActor('erin');
  await kolab.createKolab('other', { owner: 'erin' });
  const erin = await kolab.openSession('erin', 'product', { kolab: 'other' });
  await kolab.createNode(erin, 'spec', 'Secret', 'secret');
  await kolab.commit(erin, 'secret', { elements: els({ S1: 'Only erin knows.' }) });
  const base = await serve(kolab);
  const alice = await signIn(base, product);
  const theirs = await signIn(base, erin);

  expect((await alice.call('nodes/secret')).status).toBe(404);
  expect((await alice.call('nodes/other%2Fsecret')).status).toBe(403);
  expect((await theirs.call('nodes/orders')).status).toBe(404);
  expect((await theirs.call<{ queries: WebQuery[] }>('queries')).body.queries).toStrictEqual([]);
  expect((await theirs.call(`queries/${q}/answer`, { answer: 'mine now' })).status).toBe(404);   // another kolab's question reads as one that isn't there
  expect((await alice.call<WebOverview>('overview')).body.kolabs.map((k) => k.id)).toStrictEqual(['test']);
  expect((await theirs.call<WebOverview>('overview')).body.nodes.map((n) => n.name)).toStrictEqual(['secret']);
});

test('the event stream signals changes, commits and the end of the session', async () => {
  const { kolab, product, engineer } = await specAndBinding();
  const base = await serve(kolab);
  const { jar } = await signIn(base, product);
  const res = await fetch(`${base}/api/events`, { headers: { cookie: jar } });
  expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async (): Promise<WebEvent | 'closed'> => {
    for (;;) {
      const at = buffer.indexOf('\n\n');
      if (at >= 0) {
        const frame = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const data = frame.split('\n').find((l) => l.startsWith('data: '));
        if (data) return JSON.parse(data.slice(6));
        continue;
      }
      const { value, done } = await reader.read();
      if (done) return 'closed';
      buffer += decoder.decode(value, { stream: true });
    }
  };
  /** The next event that isn't a `changed` of another kind: a write may signal more than one thing, and a poll may see a commit in two steps. */
  const nextBut = async (skip: (e: WebEvent) => boolean) => { for (;;) { const e = await next(); if (e === 'closed' || !skip(e)) return e; } };
  expect(await next()).toStrictEqual({ type: 'ready' });
  // A session holds a few streams at once, not a flood.
  const more = await Promise.all(Array.from({ length: 6 }, () => fetch(`${base}/api/events`, { headers: { cookie: jar } })));
  expect(more.map((r) => r.status).sort()).toStrictEqual([200, 200, 200, 200, 200, 429]);
  for (const r of more) await r.body?.cancel();
  await kolab.raiseQuery(engineer, 'kj:orders#R2', 'Partial refunds?');
  expect(await next()).toStrictEqual({ type: 'changed', what: 'layer', layer: 'functional' });
  // A case file opened on a spec element signals its layer, so every page of the kolab re-reads it.
  await kolab.openCase(engineer, 'kj:orders#R2', { question: 'Partial refunds?', claim: 'Partial refunds are needed.', evidence: ['kj:orders#R2'], seeks: 'change_intent' });
  expect(await next()).toStrictEqual({ type: 'changed', what: 'layer', layer: 'functional' });
  await kolab.commit(engineer, 'orders-pg', { deltas: [{ kind: 'override', element: 'b2', text: 'Refunds go through the payments queue, retried.' }] });
  expect(await nextBut((e) => e.type === 'changed' && e.what === 'layer')).toStrictEqual({ type: 'changed', what: 'versions' });
  await kolab.endSession(product);
  expect(await nextBut((e) => e.type === 'changed')).toStrictEqual({ type: 'ended' });
  expect(await next()).toBe('closed');
});

test('the server serves the built pages at the root, with their security headers, and never over its own routes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'konjir-web-'));
  roots.push(root);
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>Kolab</title>');
  writeFileSync(join(root, 'assets', 'app-abc123.js'), 'console.log(1)');
  writeFileSync(join(root, 'assets', 'face-abc123.woff2'), 'wOF2');
  const { kolab } = await setup();
  const base = await serve(kolab, { webRoot: root });

  const page = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
  expect([page.status, await page.text()]).toStrictEqual([200, '<!doctype html><title>Kolab</title>']);
  // Everything is Kolab's own: fonts are files it serves (font-src 'self', no data:), which the
  // web build keeps so (apps/web/vite.config.ts fails a build that inlines one).
  expect(page.headers.get('content-security-policy')).toBe([
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
    "img-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
  ].join('; '));
  expect(page.headers.get('x-frame-options')).toBe('DENY');
  // A referrer for Kolab alone: never no-referrer, under which a browser may send the page's own
  // changes with Origin: null, which /api refuses (apps/web/e2e/sign-in.spec.ts, in Chromium).
  expect(page.headers.get('referrer-policy')).toBe('same-origin');
  const deep = await fetch(`${base}/questions`, { headers: { accept: 'text/html' } });
  expect(await deep.text()).toContain('<title>Kolab</title>');
  const asset = await fetch(`${base}/assets/app-abc123.js`);
  expect([asset.status, asset.headers.get('cache-control')]).toStrictEqual([200, 'public, max-age=31536000, immutable']);
  const font = await fetch(`${base}/assets/face-abc123.woff2`);
  expect([font.status, font.headers.get('content-type'), font.headers.get('content-security-policy')]).toStrictEqual([200, 'font/woff2', page.headers.get('content-security-policy')]);
  expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
  const api = await fetch(`${base}/api/nowhere`, { headers: { accept: 'text/html' } });
  expect([api.status, await api.text()]).toStrictEqual([404, expect.not.stringContaining('<title>')]);
  expect(await (await fetch(`${base}/healthz`)).text()).toBe('ok');

  const { kolab: other } = await setup();
  const unbuilt = await serve(other, { webRoot: null });
  const none = await fetch(`${unbuilt}/`, { headers: { accept: 'text/html' } });
  expect([none.status, await none.text()]).toStrictEqual([503, expect.stringContaining("npx nx run @konjir/browser-konnect:build")]);
});

test('case files and rulings in the page: open, take the other side, rule, precedent beside the element, and who may not', async () => {
  const { kolab, product, engineer } = await specAndBinding();
  await people(kolab, 'dana', { layers: ['functional'] });
  await people(kolab, 'alice-pm', { owner: 'alice', layers: ['functional'] });
  const base = await serve(kolab);
  const alice = await signIn(base, product);
  const bob = await signIn(base, engineer);
  const carol = await signIn(base, await kolab.openSession('carol', 'product'));
  const dana = await signIn(base, await kolab.openSession('dana', 'product'));

  // Bob, an engineer, finds R1 can't be met as written: he opens a case file on it (CASE5).
  const opened = await bob.call<WebCase>('cases', {
    node: 'orders', seq: 1, element: 'R1', question: 'May office staff cancel a shipped order?',
    claim: 'Shipped orders can\'t be recalled from the carrier.', evidence: ['kj:orders-pg#b1', 'carrier API: no recall endpoint'], seeks: 'change_intent',
  });
  expect(opened.status).toBe(201);
  const c = opened.body;
  expect(c).toMatchObject({ on: 'kj:orders@1#R1', node: 'orders', seq: 1, element: 'R1', layer: 'functional', state: 'open', opened_by: 'bob' });
  expect(c.positions.map((p) => [p.actor, p.seeks])).toStrictEqual([['bob', 'change_intent']]);
  expect(Object.keys(c.positions[0]).sort()).toStrictEqual(['actor', 'claim', 'evidence', 'position', 'seeks', 'taken_at', 'verdict']);   // no kind or owner: the page needs only `you`
  expect(c.you).toStrictEqual({ party: true, can_argue: false, can_rule: false });
  // Evidence that doesn't resolve, a quote, or no evidence at all are refused.
  expect((await bob.call('cases', { node: 'orders', element: 'R1', question: 'q', claim: 'c', evidence: ['kj:orders#R99'], seeks: 'keep_intent' })).status).toBe(400);
  expect((await bob.call('cases', { node: 'orders', element: 'R1', question: 'q', claim: 'c', evidence: 'kj:orders#R1', seeks: 'keep_intent' })).status).toBe(400);
  expect((await bob.call('cases', { node: 'orders', element: 'R1', question: 'q', claim: 'c', evidence: ['x'], seeks: 'maybe' })).status).toBe(400);

  // Alice sees it beside R1, and may take the other side; Bob, who holds a side, may not take both.
  const r1 = (await alice.call<WebNodeView>('nodes/orders')).body.elements.find((e) => e.id === 'R1')!;
  expect(r1.cases.map((x) => [x.case, x.you])).toStrictEqual([[c.case, { party: false, can_argue: true, can_rule: false }]]);
  expect((await bob.call(`cases/${c.case}/positions`, { claim: 'and also', evidence: ['kj:orders#R1'] })).status).toBe(409);

  // D49: a reader who holds only Read in the kolab sees no case files and can't open or argue one.
  expect((await carol.call<WebCasesView>('cases')).body).toStrictEqual({ cases: [], belongs: false, next: null });
  expect((await carol.call(`cases/${c.case}`)).status).toBe(404);
  expect((await carol.call('cases', { node: 'orders', element: 'R1', question: 'q', claim: 'c', evidence: ['kj:orders#R1'], seeks: 'keep_intent' })).status).toBe(403);
  expect((await carol.call(`cases/${c.case}/positions`, { claim: 'c', evidence: ['kj:orders#R1'] })).status).toBe(403);
  expect((await carol.call<WebNodeView>('nodes/orders')).body.elements[0]).toMatchObject({ id: 'R1', cases: [], rulings: [] });
  // An agent's session is refused at the door, whatever the route.
  const agent = await kolab.openSession('alice-pm', 'product');
  const asAgent = await fetch(`${base}/api/cases/${c.case}/rule`, {
    method: 'POST', headers: { origin: base, cookie: `konjir_session=${agent}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x', verdicts: {} }),
  });
  expect(asAgent.status).toBe(403);
  // A case file holding one side isn't ruled on yet.
  expect((await dana.call(`cases/${c.case}/rule`, { text: 'x', verdicts: { [c.positions[0].position]: 'sustained' } })).status).toBe(409);

  // Alice takes the other side: it seeks the opposite, keeping the intent.
  const argued = await alice.call<WebCase>(`cases/${c.case}/positions`, { claim: 'Staff cancel before shipping; after, it is a return.', evidence: ['kj:orders#R2'] });
  expect(argued.status).toBe(201);
  expect(argued.body.positions.map((p) => [p.actor, p.seeks])).toStrictEqual([['bob', 'change_intent'], ['alice', 'keep_intent']]);
  const [bobs, alices] = argued.body.positions.map((p) => p.position);

  // Who rules (D51): a person with Write on the functional layer who isn't a party. Alice is one.
  expect((await alice.call(`cases/${c.case}/rule`, { text: 'x', verdicts: { [bobs]: 'overruled', [alices]: 'sustained' } })).status).toBe(403);
  expect((await bob.call(`cases/${c.case}/rule`, { text: 'x', verdicts: { [bobs]: 'sustained', [alices]: 'overruled' } })).status).toBe(403);
  expect((await carol.call(`cases/${c.case}/rule`, { text: 'x', verdicts: { [bobs]: 'sustained', [alices]: 'overruled' } })).status).toBe(404);
  const forDana = (await dana.call<WebCase>(`cases/${c.case}`)).body;
  expect(forDana.you).toStrictEqual({ party: false, can_argue: false, can_rule: true });
  // Exactly one position is sustained.
  expect((await dana.call(`cases/${c.case}/rule`, { text: 'x', verdicts: { [bobs]: 'sustained', [alices]: 'sustained' } })).status).toBe(409);
  expect((await dana.call(`cases/${c.case}/rule`, { text: 'x', verdicts: { [bobs]: 'maybe' } })).status).toBe(400);
  const ruled = await dana.call<WebRuling>(`cases/${c.case}/rule`, {
    text: 'Office staff cancel an order until it ships; a shipped order is returned instead.', verdicts: { [bobs]: 'sustained', [alices]: 'overruled' },
  });
  expect(ruled.status).toBe(201);
  expect(ruled.body).toMatchObject({ case: c.case, on: 'kj:orders@1#R1', element: 'R1', effect: 'change_intent', ruled_by: 'dana' });
  expect((await dana.call(`cases/${c.case}/rule`, { text: 'again', verdicts: { [bobs]: 'sustained', [alices]: 'overruled' } })).status).toBe(409);

  // The ruling is precedent beside R1, and, changing the intent, marks R1 with a question that no one clears by hand.
  const after = (await alice.call<WebNodeView>('nodes/orders')).body.elements.find((e) => e.id === 'R1')!;
  expect(after.rulings.map((r) => [r.ruling, r.text])).toStrictEqual([[ruled.body.ruling, ruled.body.text]]);
  expect(after.cases).toStrictEqual([]);
  const mark = after.marks.find((m) => m.reason === 'ruled')!;
  expect(mark).toBeDefined();
  expect(after.queries.some((q) => q.mark === mark.id && q.mark_reason === 'ruled')).toBe(true);
  expect((await alice.call(`marks/${mark.id}/clear`, {})).status).toBe(409);
  const listed = (await bob.call<WebCasesView>('cases?state=all')).body;
  expect(listed.cases.map((x) => [x.state, x.positions.map((p) => p.verdict)])).toStrictEqual([['ruled', ['sustained', 'overruled']]]);
  expect((await bob.call<WebCasesView>('cases?state=open')).body.cases).toStrictEqual([]);
  expect((await bob.call<WebCasesView>('cases?mine=true')).body.cases.map((x) => x.case)).toStrictEqual([c.case]);
  expect((await bob.call('cases?state=whatever')).status).toBe(400);
  expect((await carol.call<{ rulings: WebRuling[] }>('rulings')).body.rulings).toStrictEqual([]);
  // A ruling is read by its own name too; a name no ruling could have is refused.
  expect((await carol.call<{ rulings: WebRuling[] }>('rulings?ref=D999')).body.rulings).toStrictEqual([]);
  expect((await carol.call('rulings?ref=no%20such')).status).toBe(400);
  expect((await alice.call<WebActivityView>('activity')).body.items.map((i) => i.text)).toEqual(expect.arrayContaining([
    'opened a case file on kj:orders@1#R1', 'took the other side of the case file on kj:orders@1#R1', 'ruled on kj:orders@1#R1: the intent changes',
  ]));

  // A later version amending R1 settles the mark and its question (D51).
  const sent = await alice.call<WebOutcome>('nodes/orders/submit', { base: 1, changes: [{ kind: 'override', element: 'R1', text: ruled.body.text }] });
  expect(sent.body.in_review).toBe(true);
  expect((await dana.call<WebOutcome>(`nodes/orders/versions/${sent.body.seq}/review`, { verdict: 'approve' })).body.committed).toBe(true);
  const settled = (await alice.call<WebNodeView>('nodes/orders')).body.elements.find((e) => e.id === 'R1')!;
  expect(settled.marks.filter((m) => m.reason === 'ruled')).toStrictEqual([]);
  expect(settled.rulings).toHaveLength(1);   // precedent stays, from any version

  // A direct ruling (CASE3): on an element of the person's own layer, from its role; it supersedes an open case file there.
  const second = (await alice.call<WebCase>('cases', { node: 'orders-pg', element: 'b2', question: 'Queue or inline?', claim: 'Inline is simpler.', evidence: ['kj:orders-pg#b2'], seeks: 'change_intent' })).body;
  expect((await alice.call('rulings', { node: 'orders-pg', element: 'b2', text: 'x', effect: 'keep_intent' })).status).toBe(403);   // product doesn't rule the technical layer
  expect((await carol.call('rulings', { node: 'orders', element: 'R2', text: 'x', effect: 'keep_intent' })).status).toBe(403);
  expect((await bob.call('rulings', { node: 'orders-pg', element: 'b2', text: 'x' })).status).toBe(400);   // say what it does
  const direct = await bob.call<WebRuling>('rulings', { node: 'orders-pg', element: 'b2', text: 'Refunds stay on the queue.', effect: 'keep_intent', replaces: 'nothing' });
  expect(direct.status).toBe(201);
  expect(direct.body).toMatchObject({ case: null, on: 'kj:orders-pg@1#b2', effect: 'keep_intent', replaces: 'nothing', ruled_by: 'bob' });
  expect((await bob.call<WebCase>(`cases/${second.case}`)).body).toMatchObject({ state: 'superseded', superseded_by: direct.body.ruling, ruling: { ruling: direct.body.ruling } });
  const b2 = (await bob.call<WebNodeView>('nodes/orders-pg')).body.elements.find((e) => e.id === 'b2')!;
  expect([b2.rulings.map((r) => r.ruling), b2.marks]).toStrictEqual([[direct.body.ruling], []]);   // keeping the intent marks nothing
  // On the node as a whole, too.
  const whole = await bob.call<WebRuling>('rulings', { node: 'orders-pg', text: 'Every binding element names its table.', effect: 'keep_intent' });
  expect((await bob.call<WebNodeView>('nodes/orders-pg')).body.rulings.map((r) => r.ruling)).toStrictEqual([whole.body.ruling]);
  expect((await bob.call<{ rulings: WebRuling[] }>('rulings')).body.rulings.map((r) => r.ruling)).toStrictEqual([whole.body.ruling, direct.body.ruling, ruled.body.ruling]);
  expect((await bob.call<WebOverview>('overview')).body.counts.cases).toBe(0);
});

test('another kolab\'s committed work reads in place, read only, and nothing else of it; a kolab one can\'t read is refused as if it weren\'t there', async () => {
  const { kolab, product, engineer } = await specAndBinding();
  await kolab.addActor('erin');
  await kolab.createKolab('other', { owner: 'erin', title: 'Other' });
  await kolab.grant('other', 'alice', 'read');
  const erin = await kolab.openSession('erin', 'product', { kolab: 'other' });
  await kolab.createNode(erin, 'spec', 'Secret', 'secret');
  await kolab.commit(erin, 'secret', { elements: els({ S1: 'Only those who read other know.' }) });
  await kolab.commit(erin, 'secret', { elements: els({ S1: 'Readers of other know this.' }) });
  await kolab.raiseQuery(erin, 'kj:secret#S1', 'Who reads it?');
  await kolab.draft(erin, 'secret', { elements: els({ S1: 'A draft only erin sees.' }) });
  await kolab.rule(erin, { address: 'kj:secret#S1', text: 'A ruling private to other.', effect: 'change_intent' });
  // A node with only a draft reads exactly as one that isn't there.
  await kolab.createNode(erin, 'prototype', 'Acquire Foo Inc', 'acquisition-plan');
  await kolab.draft(erin, 'acquisition-plan', { elements: els({ A1: 'Buy Foo.' }) });
  const base = await serve(kolab);
  const alice = await signIn(base, product);
  const bob = await signIn(base, engineer);

  const list = await alice.call<WebForeignKolab>('kolabs/other/nodes');
  expect(list.body).toStrictEqual({
    kolab: { id: 'other', title: 'Other', owner: 'erin', visibility: 'private', access: { level: 'read', layers: [] } },
    nodes: [{ name: 'secret', kind: 'spec', layer: 'functional', title: 'Secret', latest: 2, drafts: 0, in_review: 0 }],
    next: null,
  });
  const read = (await alice.call<WebNodeView>('kolabs/other/nodes/secret')).body;
  expect(read).toMatchObject({ kolab: 'other', foreign: true, can_write: false, in_review: [], drafts: [], rulings: [] });
  // Newest first, a page at a time (W2.21).
  expect(read.versions.map((v) => [v.seq, v.state])).toStrictEqual([[2, 'committed'], [1, 'committed']]);
  expect(read.elements.map((e) => [e.id, e.text, e.address, e.marks, e.rulings, e.cases, e.relies_on])).toStrictEqual([
    ['S1', 'Readers of other know this.', 'kj:other/secret@2#S1', [], [], [], []],
  ]);
  // Its questions, in the full form, but none a mark raised, such as the ruling's (D49: marks and rulings stay private).
  expect(read.elements[0].queries.map((q) => [q.question, q.address, q.mark])).toStrictEqual([['Who reads it?', 'kj:other/secret@2#S1', null]]);
  expect(read.compared_with).toStrictEqual({ seq: 1, elements: [{ id: 'S1', text: 'Only those who read other know.' }] });
  expect((await alice.call<WebNodeView>('kolabs/other/nodes/secret?version=1')).body.elements[0].text).toBe('Only those who read other know.');
  // The draft reads exactly as a version that doesn't exist.
  const draft = await alice.call<{ message: string }>('kolabs/other/nodes/secret?version=3');
  const none = await alice.call<{ message: string }>('kolabs/other/nodes/secret?version=9');
  expect([draft.status, none.status]).toStrictEqual([404, 404]);
  expect(draft.body.message.replace('3', 'N')).toBe(none.body.message.replace('9', 'N'));
  expect(JSON.stringify([list.body, read])).not.toMatch(/draft only erin|private to other/);

  // Bob holds nothing in other: the kolab and its node are refused exactly as ones that aren't there.
  const refusals = await Promise.all([
    bob.call('kolabs/other/nodes/secret'), bob.call('kolabs/nowhere/nodes/secret'), alice.call('kolabs/other/nodes/missing'),
    bob.call('kolabs/other/nodes'), bob.call('kolabs/nowhere/nodes'), alice.call('kolabs/other/nodes/acquisition-plan'),
  ]);
  expect(refusals.map((r) => [r.status, r.body])).toStrictEqual([
    [404, { error: 'not_found', message: 'no node secret in kolab other' }],
    [404, { error: 'not_found', message: 'no node secret in kolab nowhere' }],
    [404, { error: 'not_found', message: 'no node missing in kolab other' }],
    [404, { error: 'not_found', message: 'no kolab other you can read' }],
    [404, { error: 'not_found', message: 'no kolab nowhere you can read' }],
    [404, { error: 'not_found', message: 'no node acquisition-plan in kolab other' }],
  ]);
  expect(JSON.stringify(list.body)).not.toMatch(/Acquire Foo|acquisition-plan/);
  // Version numbers are the node's own, committed or not: a reader outside sees v1 and v2 here, and would see a gap where drafts were.
  // Malformed requests are refused as such, never a 500.
  for (const [path, body] of [
    ['cases?node=a&node=b', undefined], ['rulings?node=a&node=b', undefined], ['kolabs/test/nodes/orders?version=1&version=2', undefined],
    ['cases', { node: 'orders', element: 'R1~q(})', question: 'q', claim: 'c', evidence: ['x'], seeks: 'keep_intent' }],
    ['cases', { node: 'orders', element: 'R1', question: 1, claim: 'c', evidence: ['x'], seeks: 'keep_intent' }],
    ['rulings', { node: 'orders', element: 'R1', text: 'x', effect: 'keep_intent', replaces: 1 }],
    ['rulings', { node: 'orders', element: 'R1 x', text: 'x', effect: 'keep_intent' }],
    ['rulings', { node: 'orders', text: 7, effect: 'keep_intent' }],
    ['cases/whatever/rule', { text: 'x', verdicts: { p: 'sustained' }, replaces: ['a'] }],
    ['cases/whatever/positions', { claim: 5, evidence: ['x'] }],
  ] as const) {
    expect([path, (await alice.call(path, body)).status]).toStrictEqual([path, 400]);
  }
  // In the session's own kolab, the full form is the node's own page.
  expect((await alice.call<WebNodeView>('kolabs/test/nodes/orders')).body).toMatchObject({ kolab: 'test', foreign: false });
  // Nothing is written there from here.
  expect((await alice.call('queries', { node: 'other/secret', element: 'S1', kind: 'question', text: 'Why?' })).status).toBe(400);
  expect((await alice.call('cases', { node: 'other/secret', element: 'S1', question: 'q', claim: 'c', evidence: ['kj:orders#R1'], seeks: 'keep_intent' })).status).toBe(400);
  expect((await alice.call('nodes/other%2Fsecret/submit', { base: 2, changes: [{ kind: 'override', element: 'S1', text: 'mine' }] })).status).toBe(403);
});

test("reviews: what the person's agents reviewed, newest first, a page at a time; nobody else's", async () => {
  const { kolab, product } = await specAndBinding();
  await people(kolab, 'dave', { layers: ['functional'] });
  await people(kolab, 'dave-agent', { owner: 'dave', layers: ['functional'] });
  await agentsMay(kolab);
  const agent = await kolab.openSession('dave-agent', 'product');
  const daveSession = await kolab.openSession('dave', 'product');
  const base = await serve(kolab);
  const [alice, dave] = [await signIn(base, product), await signIn(base, daveSession)];

  const v2 = (await alice.call<WebOutcome>('nodes/orders/submit', { base: 1, changes: [{ kind: 'add', element: 'R3', text: 'A cancellation is confirmed by email.' }] })).body;
  expect(v2).toMatchObject({ in_review: true, seq: 2 });
  const id2 = (await kolab.db.query<{ id: string }>(`select v.id from version v join node n on n.id = v.node_id where n.kolab_id = $1 and n.name = 'orders' and v.seq = 2`, [TEST_KOLAB])).rows[0].id;
  await kolab.recordReview(agent, id2, { verdict: 'request_changes', note: 'Say which email.' });
  await alice.call('nodes/orders/versions/2/resubmit', {});
  await kolab.recordReview(agent, id2, { verdict: 'approve' });

  const list = (await dave.call<WebReviewsView>('reviews')).body;
  expect(list.by_agents.map((v) => [v.subject, v.reviewer, v.state, v.note])).toStrictEqual([
    ['kj:orders@2', 'dave-agent', 'approved', null], ['kj:orders@2', 'dave-agent', 'changes_requested', 'Say which email.']]);
  const first = (await dave.call<WebReviewsView>('reviews?limit=1')).body;
  expect(first.by_agents.map((v) => v.state)).toStrictEqual(['approved']);
  expect((await dave.call<WebReviewsView>(`reviews?limit=1&cursor=${encodeURIComponent(first.next!)}`)).body.by_agents.map((v) => v.state)).toStrictEqual(['changes_requested']);
  expect((await alice.call<WebReviewsView>('reviews')).body.by_agents).toStrictEqual([]);
});

test("reviews: an agent's verdict on a work package is listed too, opening the package", async () => {
  const { kolab, engineer } = await specAndBinding();
  const b = (await kolab.latestCommitted('orders-pg'))!.id;
  const v2 = await kolab.draft(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' },
    { id: 'W1', text: 'Build the cancel endpoint.', work: {} }], links: [{ kind: 'dependency', sourceElement: 'W1', target: b, targetElement: 'b1' }] });
  expect((await kolab.submit(engineer, v2)).ok).toBe(true);
  await registeredRepository(kolab, { binding: 'orders-pg' });
  await people(kolab, 'eve', { layers: ['technical'] });
  await people(kolab, 'eve-agent', { owner: 'eve', layers: ['technical'] });
  await agentsMay(kolab);
  const agent = await kolab.openSession('eve-agent', 'engineer');
  const eve = await signIn(await serve(kolab), await kolab.openSession('eve', 'engineer'));
  await kolab.pullWork(engineer);
  await kolab.submitWork(engineer, 'kj:orders-pg#W1', { evidence: [{ kind: 'commit', sha: 'a'.repeat(40), title: 'Cancel an order' }] });
  await kolab.reviewWork(agent, 'kj:orders-pg#W1', { verdict: 'approve', note: 'Checked.' });
  expect((await eve.call<WebReviewsView>('reviews')).body.by_agents).toStrictEqual([
    { subject: 'kj:orders-pg#W1', node: 'orders-pg', seq: null, element: 'W1', reviewer: 'eve-agent', state: 'approved', note: 'Checked.', at: expect.any(String) }]);
});

test('in the page: with nobody else able to review yet it says so; an engineer asks about the version in review; abandoned, the question is withdrawn (D65)', async () => {
  const { kolab, product, engineer } = await specAndBinding();
  // Alice's only other writer on the functional layer is her own agent, signed in as engineer, in a
  // kolab that lets agents approve functional versions (W6.2): otherwise hers would commit unreviewed.
  await people(kolab, 'alice-agent', { owner: 'alice', layers: ['functional'] });
  await agentsMay(kolab);
  await kolab.openSession('alice-agent', 'engineer');
  const base = await serve(kolab);
  const alice = await signIn(base, product);
  const bob = await signIn(base, engineer);

  const submitted = (await alice.call<WebOutcome>('nodes/orders/submit', { base: 1, changes: [{ kind: 'add', element: 'R3', text: 'A cancellation is confirmed by email.' }] })).body;
  expect(submitted).toMatchObject({ ok: false, in_review: true, seq: 2, reviewers: [], note: expect.stringContaining(nobodyCanReview('functional')) });
  expect((await alice.call<WebNodeView>('nodes/orders')).body.in_review).toStrictEqual([expect.objectContaining({ seq: 2, reviewers: [], for_me: false })]);

  // The engineer reads the version in review and asks about its new element, from the page.
  expect((await bob.call<WebNodeView>('nodes/orders?version=2')).body.reading).toMatchObject({ seq: 2, state: 'in_review' });
  const asked = await bob.call<{ query: string }>('queries', { node: 'orders', seq: 2, element: 'R3', kind: 'question', text: 'Which email?' });
  expect(asked.body.query).toEqual(expect.any(String));
  const onR3 = (await alice.call<WebNodeView>('nodes/orders?version=2')).body.elements.find((e) => e.id === 'R3')!;
  expect(onR3.queries.map((q) => [q.id, q.state, q.address])).toStrictEqual([[asked.body.query, 'open', 'kj:orders@2#R3']]);

  // Abandoned, the version takes R3 with it: the question is withdrawn, saying why.
  expect((await alice.call('nodes/orders/versions/2/abandon', {})).body).toStrictEqual({ state: 'rejected' });
  const q = (await alice.call<{ queries: WebQuery[] }>('queries')).body.queries.find((x) => x.id === asked.body.query)!;
  expect(q).toMatchObject({ state: 'withdrawn', answer: "withdrawn: orders@2, which it was asked of, was abandoned, and R3 isn't in orders's latest committed version" });
});

test('every list the web API returns comes a page at a time: ?cursor= reads the next, ?limit= sets the size (W2.21)', async () => {
  const { kolab, product, engineer } = await specAndBinding();
  for (let i = 0; i < 4; i++) await kolab.raiseQuery(engineer, 'kj:orders#R2', `Question ${i}?`);
  for (const name of ['a', 'b', 'c']) await kolab.createNode(product, 'prototype', name.toUpperCase(), name);
  const base = await serve(kolab);
  const { call } = await signIn(base, product);
  /** Every item of `key`, following next, and the calls it took. */
  const all = async (path: string, key: string) => {
    const items: unknown[] = [];
    let next: string | null = null;
    let calls = 0;
    do {
      const r: { status: number; body: Record<string, unknown> & { next: string | null } } = await call<Record<string, unknown> & { next: string | null }>(`${path}${path.includes('?') ? '&' : '?'}limit=2${next ? `&cursor=${encodeURIComponent(next)}` : ''}`);
      expect(r.status).toBe(200);
      items.push(...(r.body[key] as unknown[]));
      next = r.body.next;
      calls++;
    } while (next);
    return { items, calls };
  };
  const open = await all('queries?state=open', 'queries');
  expect([open.items.length, open.calls]).toStrictEqual([5, 3]);
  expect((open.items as WebQuery[]).map((q) => q.question)).toStrictEqual(['Question 3?', 'Question 2?', 'Question 1?', 'Question 0?', 'From which statuses?']);
  expect((await all('queries?state=settled', 'queries')).items).toStrictEqual([]);
  expect((await all('nodes', 'nodes')).items).toHaveLength(5);
  expect((await all('activity', 'items')).items.length).toBeGreaterThan(5);
  expect((await all('lineage', 'nodes')).items).toHaveLength(2);
  const overview = (await call<WebOverview>('overview')).body;
  expect([overview.nodes.length, overview.nodes_next, overview.counts.open]).toStrictEqual([5, null, 5]);
  // A cursor from another list, or a limit that isn't a number, is a 400 that says why.
  const first = await call<{ next: string }>('queries?limit=1');
  expect(await call(`nodes?cursor=${encodeURIComponent(first.body.next)}`)).toMatchObject({ status: 400, body: { message: expect.stringMatching(/invalid cursor: that isn't one this list gave/) } });
  expect(await call('queries?limit=many')).toMatchObject({ status: 400, body: { message: 'limit is a whole number' } });
  // A cursor of the right list whose key isn't a time, or is out of range, is a 400 too: never a 500, nor the database's words.
  for (const key of [['not a time', 'x'], ['2026-13-40 99:00:00+00', 'x'], [{ $gt: '' }, 'x'], ['2026-01-01 00:00:00+00:99', 'x'], ['2026-01-01 00:00:00+1599', 'x'], ['2026-01-01 00:00:00+00', 'x\u0000']]) {
    const bad = cursorFor(scoped('web:marks', { here: TEST_KOLAB }), key);
    const r = await call<{ message: string }>(`marks?cursor=${encodeURIComponent(bad)}`);
    expect(r).toMatchObject({ status: 400, body: { message: expect.stringMatching(/^invalid cursor/) } });
    expect(r.body.message).not.toMatch(/syntax|timestamp|type/);
  }
  expect((await call(`activity?cursor=${encodeURIComponent(cursorFor(scoped('web:activity', { here: TEST_KOLAB }), ['soon', 'node', 'x']))}`)).status).toBe(400);
  // A NUL in a text key part is a 400, not the database's "invalid byte sequence".
  const nul = await call<{ message: string }>(`nodes?cursor=${encodeURIComponent(cursorFor(scoped('web:nodes', { here: TEST_KOLAB }), ['spec', 'a\u0000']))}`);
  expect(nul).toMatchObject({ status: 400, body: { message: expect.stringMatching(/^invalid cursor/) } });
  // Lineage reads each node's elements, so however many are asked for, a page holds at most 20.
  for (let i = 0; i < 21; i++) {
    await kolab.createNode(product, 'prototype', `Part ${i}`, `part-${i}`);
    await kolab.commit(product, `part-${i}`, { elements: els({ R1: `Part ${i}.` }) });
  }
  const lineage = await call<{ nodes: unknown[]; next: string | null }>('lineage?limit=200');
  expect([lineage.status, lineage.body.nodes.length, typeof lineage.body.next]).toStrictEqual([200, 20, 'string']);
  expect((await call('lineage?limit=-1')).status).toBe(400);
});

test('a node\'s page lists its newest versions and each element\'s newest questions, with a cursor to the rest; invites and who holds access page too (W2.21)', async () => {
  const { kolab, product, engineer } = await specAndBinding();
  for (let i = 2; i <= 4; i++) await kolab.commit(product, 'orders', { elements: els({ R1: `Office staff can cancel an order, take ${i}.`, R2: 'A cancelled order is refunded in full.' }) });
  for (let i = 0; i < THREADS_PER_ELEMENT + 2; i++) await kolab.raiseQuery(engineer, 'kj:orders#R2', `Question ${i}?`);
  for (let i = 0; i < 2; i++) await kolab.raiseQuery(engineer, 'kj:orders', `About the spec ${i}?`);
  const base = await serve(kolab);
  const { call } = await signIn(base, product);
  const view = (await call<WebNodeView>('nodes/orders')).body;
  // The newest PAGE_DEFAULT versions (all four here), newest first, and no more.
  expect([view.versions.map((v) => v.seq), view.versions_next]).toStrictEqual([[4, 3, 2, 1], null]);
  const r2 = view.elements.find((e) => e.id === 'R2')!;
  expect(r2.queries).toHaveLength(THREADS_PER_ELEMENT);
  expect(r2.queries[0].question).toBe(`Question ${THREADS_PER_ELEMENT + 1}?`);
  expect(r2.queries_next).toEqual(expect.any(String));
  expect([view.queries.length, view.queries_next]).toStrictEqual([2, null]);
  // The rest of R2's, older, by its cursor: two left.
  const older = await call<WebQueriesView>(`nodes/orders/queries?element=R2&cursor=${encodeURIComponent(r2.queries_next!)}`);
  expect(older.status).toBe(200);
  expect([older.body.queries.map((q) => q.question), older.body.next]).toStrictEqual([['Question 1?', 'Question 0?'], null]);
  // The node's versions, a page at a time.
  const v1 = await call<WebVersionsView>('nodes/orders/versions?limit=3');
  expect([v1.body.versions.map((v) => v.seq), typeof v1.body.next]).toStrictEqual([[4, 3, 2], 'string']);
  const v2 = await call<WebVersionsView>(`nodes/orders/versions?limit=3&cursor=${encodeURIComponent(v1.body.next!)}`);
  expect([v2.body.versions.map((v) => v.seq), v2.body.next]).toStrictEqual([[1], null]);
  expect((await call(`nodes/orders/versions?cursor=${encodeURIComponent(r2.queries_next!)}`)).status).toBe(400);
  // A seq past Postgres's int is a 400 that says the cursor is invalid, not a 500.
  const versionsList = JSON.parse(Buffer.from(v1.body.next!, 'base64url').toString())[0] as string;
  const past = await call<{ message: string }>(`nodes/orders/versions?cursor=${encodeURIComponent(cursorFor(versionsList, [2 ** 31]))}`);
  expect(past).toMatchObject({ status: 400, body: { message: expect.stringMatching(/^invalid cursor/) } });

  // Invites and who holds access: Ann administers her own kolab, with three readers.
  for (const id of ['ann', 'eli', 'fay', 'gus']) await kolab.addActor(id);
  await kolab.createKolab('anns', { owner: 'ann' });
  for (const id of ['eli', 'fay', 'gus']) await kolab.grant('anns', id, 'read');
  const ann = await signIn(base, await kolab.openSession('ann', 'product', { kolab: 'anns' }));
  for (let i = 0; i < 3; i++) expect((await ann.call('invites', { level: 'read' })).status).toBe(201);
  const i1 = await ann.call<WebInvitesView>('invites?limit=2');
  expect([i1.body.invites.length, typeof i1.body.next]).toStrictEqual([2, 'string']);
  const i2 = await ann.call<WebInvitesView>(`invites?limit=2&cursor=${encodeURIComponent(i1.body.next!)}`);
  expect([i2.body.invites.length, i2.body.next]).toStrictEqual([1, null]);
  const a1 = await ann.call<KolabAccessView>('access?limit=3');
  expect([a1.body.holders.map((h) => h.actor), typeof a1.body.next]).toStrictEqual([['ann', 'eli', 'fay'], 'string']);
  const a2 = await ann.call<KolabAccessView>(`access?limit=3&cursor=${encodeURIComponent(a1.body.next!)}`);
  expect([a2.body.holders.map((h) => h.actor), a2.body.next, a2.body.kolab.id]).toStrictEqual([['gus'], null, 'anns']);
});

test('the web page says when the person signed in is a Konjir admin, and says nothing for anyone else (W2.22)', async () => {
  const { kolab, product, engineer } = await setup();
  await kolab.makeAdmin('alice');
  const base = await serve(kolab);
  const alice = await signIn(base, product);
  expect(alice.me).toMatchObject({ actor: 'alice', konjirAdmin: true });
  expect((await alice.call('me')).body).toMatchObject({ konjirAdmin: true });
  const bob = await signIn(base, engineer);
  expect(bob.me).not.toHaveProperty('konjirAdmin');
});

test('a binding\'s page shows each work package\'s fields, read only, beside its decisions, and an edit of its text in the page keeps them (W5.1a, D98, D104)', async () => {
  const { kolab, engineer } = await specAndBinding();
  await kolab.commit(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' },
    { id: 'W1', text: 'Build the cancel endpoint.', work: { done_when: 'An Open order can be cancelled.', size: 'M' } },
    { id: 'M1', text: 'Cancelling works.', work: { milestone: true, depends_on: ['W1'], target_date: '2026-12-01' } },
  ], links: [{ kind: 'dependency', sourceElement: 'W1', target: (await kolab.latestCommitted('orders-pg'))!.id, targetElement: 'b1' }] });
  const bob = await signIn(await serve(kolab), engineer);
  const view = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  expect(view.elements.map((e) => [e.id, e.work])).toStrictEqual([
    ['b1', undefined], ['b2', undefined],
    ['W1', { done_when: 'An Open order can be cancelled.', size: 'M' }],
    ['M1', { depends_on: ['W1'], milestone: true, target_date: '2026-12-01' }],
  ]);
  // An element added in the page may carry work fields, but the page adds no link, so a work package
  // added there has nothing behind it and is refused, naming it (WRK11): konjir_link gives it one.
  const bare = (await bob.call<WebOutcome>('nodes/orders-pg/submit', { base: 2, changes: [
    { kind: 'override', element: 'W1', text: 'Build the cancel endpoint, idempotently.' },
    { kind: 'add', element: 'W2', text: 'Refund on cancel.', work: { depends_on: ['W1'], size: 'S' } },
  ] })).body;
  expect(bare).toMatchObject({ ok: false, committed: false, abandoned: true, note: expect.stringContaining('W2 has nothing behind it (WRK11, PLN11)') });
  // The page edits text; the fields stay as they were.
  const out = (await bob.call<WebOutcome>('nodes/orders-pg/submit', { base: 2, changes: [
    { kind: 'override', element: 'W1', text: 'Build the cancel endpoint, idempotently.' },
  ] })).body;
  expect(out).toMatchObject({ ok: true, committed: true, seq: 4 });
  const after = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  expect(after.elements.map((e) => [e.id, e.text, e.work])).toStrictEqual([
    ['b1', 'orders.status allows cancel from Open.', undefined], ['b2', 'Refunds go through the payments queue.', undefined],
    ['W1', 'Build the cancel endpoint, idempotently.', { done_when: 'An Open order can be cancelled.', size: 'M' }],
    ['M1', 'Cancelling works.', { depends_on: ['W1'], milestone: true, target_date: '2026-12-01' }],
  ]);
  // The page doesn't change work fields: an override that carries them is refused, not ignored (review nit).
  const refused = await bob.call<{ error: string; message: string }>('nodes/orders-pg/submit', { base: 4, changes: [{ kind: 'override', element: 'W1', text: 'x', work: { size: 'L' } }] });
  expect(refused.status).toBe(400);
  expect(refused.body.message).toBe("the page changes W1's text, not its work fields: change those with konjir_draft");
  // A spec's elements carry none.
  expect((await bob.call<WebNodeView>('nodes/orders')).body.elements.every((e) => !('work' in e))).toBe(true);
});

test('a binding\'s page shows each work package\'s state on its latest version, read only: who holds it, until when, and why it is blocked; a web request renews its viewer\'s lease (W5.1b, D98, D104)', async () => {
  const { kolab, engineer } = await specAndBinding();
  const b = (await kolab.latestCommitted('orders-pg'))!.id;
  const v1 = await kolab.draft(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' },
    { id: 'W1', text: 'Build the cancel endpoint.', work: {} }, { id: 'W2', text: 'Refund on cancel.', work: { depends_on: ['W1'] } },
    { id: 'M1', text: 'Cancelling works.', work: { milestone: true, depends_on: ['W1', 'W2'] } },
  ], links: [{ kind: 'dependency', sourceElement: 'W1', target: b, targetElement: 'b1' }, { kind: 'dependency', sourceElement: 'W2', target: b, targetElement: 'b2' }] });
  expect((await kolab.submit(engineer, v1)).ok).toBe(true);
  await kolab.pullWork(engineer);
  const bobBase = await serve(kolab);
  const bob = await signIn(bobBase, engineer);
  const view = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  // A decision has no state: it is never work (PLN1).
  expect(view.elements.map((e) => [e.id, e.work_state?.state, e.work_state?.assignee, e.work_state?.blocked])).toStrictEqual([
    ['b1', undefined, undefined, undefined], ['b2', undefined, undefined, undefined],
    ['W1', 'in_progress', 'bob', []], ['W2', 'todo', null, [{ reason: 'depends_on', work: 'kj:orders-pg#W1', state: 'in_progress' }]], ['M1', 'todo', null, []],
  ]);
  expect(view.elements[2].work_state?.lease_until).toEqual(expect.any(String));
  // A request its person makes renews the lease of the work they hold (PLN15, D98); the page's own
  // re-read after a pushed event, marked so, doesn't (D100), and the mark grants nothing else.
  const left = async () => Number((await kolab.db.query<{ s: number }>(`select extract(epoch from lease_until - clock_timestamp()) as s from work_package where element_id = 'W1'`)).rows[0].s);
  const shorten = () => kolab.db.query(`update work_package set lease_until = clock_timestamp() + interval '5 minutes' where element_id = 'W1'`);
  await shorten();
  for (const path of ['me', 'nodes/orders-pg', 'overview']) {
    const r = await fetch(`${bobBase}/api/${path}`, { headers: { cookie: bob.jar, origin: bobBase, [REFRESH_HEADER]: 'push' } });
    expect([path, r.status]).toStrictEqual([path, 200]);
  }
  expect(await left()).toBeLessThan(301);
  // Without its person, the mark is nothing: no session, no read.
  expect((await fetch(`${bobBase}/api/me`, { headers: { origin: bobBase, [REFRESH_HEADER]: 'push' } })).status).toBe(401);
  await bob.call('me');
  expect(await left()).toBeGreaterThan(1790);
  await shorten();
  await bob.call('nodes/orders-pg');
  expect(await left()).toBeGreaterThan(1790);
  // An open tab, idle: its event stream, opened and reopened by EventSource, and Kolab's poll of the
  // kolab's versions for it every 100 ms here, renew nothing (D100). A short lease lapses.
  await shorten();
  const open = async () => {
    const r = await fetch(`${bobBase}/api/events`, { headers: { cookie: bob.jar } });
    expect(r.status).toBe(200);
    const reader = r.body!.getReader();
    let seen = '';
    while (!seen.includes('"ready"')) seen += new TextDecoder().decode((await reader.read()).value);
    return reader;
  };
  const first = await open();
  await new Promise((r) => setTimeout(r, 1500));   // fifteen polls
  await first.cancel();
  const again = await open();                       // a reconnect, as after an access token's expiry
  await new Promise((r) => setTimeout(r, 500));
  expect(await left()).toBeLessThan(301);
  await kolab.db.query(`update work_package set lease_until = clock_timestamp() - interval '1 second' where element_id = 'W1'`);
  expect(await kolab.sweepLapsedLeases()).toBe(1);
  await again.cancel();
  // An older version has no state: state isn't versioned (PLN4). Nor does a spec's page.
  await kolab.commit(engineer, 'orders-pg', { deltas: [{ kind: 'override', element: 'W2', text: 'Refund on cancel, in full.' }] });
  expect((await bob.call<WebNodeView>('nodes/orders-pg?version=2')).body.elements.every((e) => !('work_state' in e))).toBe(true);
  expect((await bob.call<WebNodeView>('nodes/orders')).body.elements.every((e) => !('work_state' in e))).toBe(true);
});

test('the work board lists a kolab\'s work packages with their state, who holds each and why it is blocked, on one binding or in one state (PLN12, PLN19)', async () => {
  const { kolab, engineer } = await specAndBinding();
  const b = (await kolab.latestCommitted('orders-pg'))!.id;
  const v = await kolab.draft(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' },
    { id: 'W1', text: 'Build the cancel endpoint.', work: {} }, { id: 'W2', text: 'Refund on cancel.', work: { depends_on: ['W1'] } },
  ], links: [{ kind: 'dependency', sourceElement: 'W1', target: b, targetElement: 'b1' }, { kind: 'dependency', sourceElement: 'W2', target: b, targetElement: 'b2' }] });
  expect((await kolab.submit(engineer, v)).ok).toBe(true);
  await kolab.pullWork(engineer);
  const bob = await signIn(await serve(kolab), engineer);
  const board = (await bob.call<WebWorkView>('work')).body;
  // Decisions are never work (PLN1): only the packages, in natural ID order.
  // `yours`: held by the session's person or an agent of theirs, as Kolab knows its actors.
  expect(board.work.map((w) => [w.work, w.state, w.assignee, w.blocked, w.ready, w.yours])).toStrictEqual([
    ['kj:orders-pg#W1', 'in_progress', 'bob', [], false, true],
    ['kj:orders-pg#W2', 'todo', null, [{ reason: 'depends_on', work: 'kj:orders-pg#W1', state: 'in_progress' }], false, false],
  ]);
  expect(board.next).toBeNull();
  expect((await bob.call<WebWorkView>('work?state=todo')).body.work.map((w) => w.id)).toStrictEqual(['W2']);
  expect((await bob.call<WebWorkView>('work?binding=orders-pg')).body.work).toHaveLength(2);
  expect((await bob.call<WebWorkView>('work?limit=1')).body.next).toEqual(expect.any(String));
  const bad = await bob.call<{ error: string; message: string }>('work?state=blocked');
  expect([bad.status, bad.body.message]).toStrictEqual([400, 'the state is one of todo, in_progress, in_review, done']);
  expect((await bob.call('work?binding=no%20such')).status).toBe(400);
});

test('a binding\'s page shows a work package with work at risk while a mark is open on it (W5.2b, PLN10)', async () => {
  const { kolab, engineer } = await specAndBinding();
  const b = (await kolab.latestCommitted('orders-pg'))!.id;
  const v1 = await kolab.draft(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' },
    { id: 'W1', text: 'Build the cancel endpoint.', work: {} }, { id: 'W2', text: 'Refund on cancel.', work: {} },
  ], links: [{ kind: 'dependency', sourceElement: 'W1', target: b, targetElement: 'b1' }, { kind: 'dependency', sourceElement: 'W2', target: b, targetElement: 'b2' }] });
  expect((await kolab.submit(engineer, v1)).ok).toBe(true);
  await kolab.pullWork(engineer);
  // b1 and b2 change: W1, In progress, is at risk; W2, To do, isn't.
  await kolab.commit(engineer, 'orders-pg', { deltas: [{ kind: 'override', element: 'b1', text: 'orders.status allows cancel from Open and Packed.' },
    { kind: 'override', element: 'b2', text: 'Refunds go through the refunds queue.' }] });
  const base = await serve(kolab);
  const bob = await signIn(base, engineer);
  const view = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  expect(view.elements.filter((e) => e.work_state).map((e) => [e.id, e.work_state?.state, e.work_state?.at_risk])).toStrictEqual([
    ['W1', 'in_progress', true], ['W2', 'todo', undefined],
  ]);
  // A person who holds only Read reads no mark (D58), so no package of theirs shows at risk.
  await people(kolab, 'ria', { level: 'read' });
  const ria = await signIn(base, await kolab.openSession('ria', 'engineer'));
  const asRia = (await ria.call<WebNodeView>('nodes/orders-pg')).body;
  expect(asRia.elements.filter((e) => e.work_state).map((e) => [e.id, e.work_state?.state, e.work_state?.at_risk])).toStrictEqual([
    ['W1', 'in_progress', undefined], ['W2', 'todo', undefined],
  ]);
});

test('the page resubmits a returned binding draft whose milestone became a work package, carrying the link it relies on (verification Low 1)', async () => {
  const { kolab, engineer } = await specAndBinding();
  await kolab.commit(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' }, { id: 'W1', text: 'Build it.', work: {} }, { id: 'M1', text: 'Ship it.', work: { milestone: true, depends_on: ['W1'] } }],
  links: [{ kind: 'dependency', sourceElement: 'W1', target: (await kolab.latestCommitted('orders-pg'))!.id, targetElement: 'b1' }] });
  // A draft that makes M1 a work package relying on b2, returned by PLN2 for an unrelated problem.
  const b = (await kolab.latestCommitted('orders-pg'))!.id;
  const draft = await kolab.draft(engineer, 'orders-pg', {
    elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' }, { id: 'W1', text: 'Build it.', work: { depends_on: ['W9'] } }, { id: 'M1', text: 'Ship it.', work: {} }],
    links: [{ kind: 'dependency', sourceElement: 'M1', target: b, targetElement: 'b2' }],
  });
  expect(await kolab.submit(engineer, draft)).toMatchObject({ ok: false });
  // The page replaces it: M1 stays a work package (removed and added again, with its fields), and its link is carried.
  const bob = await signIn(await serve(kolab), engineer);
  const out = await bob.call<WebOutcome>('nodes/orders-pg/submit', { base: 2, replaces: 3, changes: [
    { kind: 'remove', element: 'M1' }, { kind: 'add', element: 'M1', text: 'Ship it.', work: { size: 'S' } },
  ] });
  expect(out.status).toBe(200);
  expect(out.body).toMatchObject({ ok: true, committed: true });
  const view = (await bob.call<WebNodeView>('nodes/orders-pg')).body;
  expect(view.elements.find((e) => e.id === 'M1')).toMatchObject({ work: { size: 'S' } });
  expect(view.elements.find((e) => e.id === 'M1')!.relies_on.map((l) => [l.target.node, l.target.element])).toStrictEqual([['orders-pg', 'b2']]);
});

test('the review list and its badge hold work packages In review beside versions, with the package, its evidence and its done-when; Approve and Request changes go through konjir_review work=…, with its rules (W5.8, WRK5, VER17, PLN16)', async () => {
  const { kolab, product, engineer } = await specAndBinding();
  const b = (await kolab.latestCommitted('orders-pg'))!.id;
  const W1 = { id: 'W1', text: 'Build the cancel endpoint.', work: { done_when: 'POST /orders/:id/cancel cancels an Open order.', size: 'M' as const } };
  const v2 = await kolab.draft(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' }, W1],
    links: [{ kind: 'dependency', sourceElement: 'W1', target: b, targetElement: 'b1' }] });
  expect((await kolab.submit(engineer, v2)).ok).toBe(true);
  await registeredRepository(kolab, { binding: 'orders-pg' });
  await people(kolab, 'eve', { layers: ['technical'] });
  const eveSession = await kolab.openSession('eve', 'engineer');
  const base = await serve(kolab);
  const [alice, bob, eve] = [await signIn(base, product), await signIn(base, engineer), await signIn(base, eveSession)];

  // Bob pulls W1 and submits it, with a commit, a pull request and a test run.
  await kolab.pullWork(engineer);
  const sha = 'a'.repeat(40);
  await kolab.submitWork(engineer, 'kj:orders-pg#W1', { note: 'Cancels, with a test.', evidence: [
    { kind: 'commit', sha, title: 'Cancel an order', files: ['src/orders.ts'] },
    { kind: 'pull_request', url: 'https://github.com/acme/orders/pull/7', pr: 7, title: 'Orders: cancel' },
    { kind: 'test_run', title: 'npm test: 120 passed' },
  ] });
  // Then a version of the binding, in review for eve too: one list, in the order they were asked for.
  const v3 = await kolab.draft(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue, retried.' }, W1] });
  expect((await kolab.submit(engineer, v3)).in_review).toBe(true);

  const list = (await eve.call<WebReviewsView>('reviews')).body;
  expect(list.for_me.map((r) => [r.kind, r.subject])).toStrictEqual([['work', 'kj:orders-pg#W1'], ['version', 'kj:orders-pg@3']]);
  const w = list.for_me[0] as WebWorkReview;
  expect(w).toMatchObject({
    binding: 'orders-pg', id: 'W1', title: 'Build the cancel endpoint.', done_when: 'POST /orders/:id/cancel cancels an Open order.', assignee: 'bob',
    note: 'Cancels, with a test.', repository: { url: 'https://github.com/acme/orders', confirmed: false }, open_marks: 0, at: expect.any(String),
    evidence_more: 0, earlier: [], earlier_count: 0,
  });
  expect(w).not.toHaveProperty('missing');
  expect(w.evidence.map((e) => [e.kind, e.sha ?? e.pr ?? e.title]).sort()).toStrictEqual([['commit', sha], ['pull_request', 7], ['test_run', 'npm test: 120 passed']]);
  expect(w.evidence.find((e) => e.kind === 'commit')).toMatchObject({ repository: 'https://github.com/acme/orders', confirmed: false, title: 'Cancel an order' });
  // No files: the list shows what to check, not the whole change.
  expect(w.evidence.some((e) => 'files' in e)).toBe(false);
  // One cursor pages both kinds.
  const first = (await eve.call<WebReviewsView>('reviews?limit=1')).body;
  expect(first.for_me.map((r) => r.subject)).toStrictEqual(['kj:orders-pg#W1']);
  expect((await eve.call<WebReviewsView>(`reviews?limit=1&cursor=${encodeURIComponent(first.next!)}`)).body.for_me.map((r) => r.subject)).toStrictEqual(['kj:orders-pg@3']);
  // The badge counts both; the assignee and a product session see none of the work.
  expect((await eve.call<WebOverview>('overview')).body.counts.reviews).toBe(2);
  expect((await bob.call<WebReviewsView>('reviews')).body.for_me).toStrictEqual([]);
  expect((await alice.call<WebReviewsView>('reviews')).body.for_me).toStrictEqual([]);

  // Refusals, readable: the assignee (PLN16), a product session, no note, findings, no verdict, a package that isn't there.
  const verdict = (who: typeof eve, body: unknown, id = 'W1') => who.call<WebWorkOutcome & { error: string; message: string }>(`work/orders-pg/${id}/review`, body);
  const own = await verdict(bob, { verdict: 'approve' });
  expect([own.status, own.body.message]).toStrictEqual([409, "bob is kj:orders-pg#W1's assignee; another actor with Write on the technical layer must review it (PLN16)"]);
  const role = await verdict(alice, { verdict: 'approve' });
  expect(role.status).toBe(403);
  expect(role.body.message).toMatch(/^a product session reviews no work: work packages are the technical layer's/);
  expect((await verdict(eve, { verdict: 'request_changes' })).body.message).toBe('say what must change: requesting changes needs a note');
  expect((await verdict(eve, { verdict: 'request_changes', note: 'x', findings: [{ kind: 'contradiction', elements: ['W1'], explanation: 'x' }] })).status).toBe(400);
  expect((await verdict(eve, { verdict: 'maybe' })).status).toBe(400);
  expect((await verdict(eve, { verdict: 'approve', note: 42 })).body.message).toBe('the note is text');
  const malformed = await verdict(eve, { verdict: 'approve' }, 'W1%20x');
  expect([malformed.status, malformed.body.message]).toStrictEqual([400, "not a work package's id: W1 x"]);
  expect((await eve.call<{ message: string }>('nodes/orders-pg/versions/3/review', { verdict: 'approve', note: ['x'] })).body.message).toBe('the note is text');
  const missing = await verdict(eve, { verdict: 'approve' }, 'W9');
  expect(missing.status).toBe(404);
  expect(missing.body.message).toMatch(/^no work package kj:orders-pg#W9/);

  // Changes requested: back with bob, In progress, and gone from eve's list.
  const back = await verdict(eve, { verdict: 'request_changes', note: 'It cancels a Shipped order too.' });
  expect([back.status, back.body]).toStrictEqual([200, { work: 'kj:orders-pg#W1', verdict: 'request_changes', state: 'in_progress', assignee: 'bob', confirmed_repositories: [] }]);
  expect((await eve.call<WebReviewsView>('reviews')).body.for_me.map((r) => r.subject)).toStrictEqual(['kj:orders-pg@3']);
  expect((await kolab.readWork(engineer, 'kj:orders-pg#W1')).events.at(-1)).toMatchObject({ kind: 'changes_requested', actor: 'eve', note: 'It cancels a Shipped order too.' });

  // Resubmitted, then approved: Done, and the repository its evidence names is confirmed (D98). A second verdict is refused.
  await kolab.submitWork(engineer, 'kj:orders-pg#W1', { evidence: [{ kind: 'commit', sha: 'b'.repeat(40), title: 'Only Open orders cancel' }] });
  const again = (await eve.call<WebReviewsView>('reviews')).body.for_me.find((r) => r.kind === 'work') as WebWorkReview;
  // Asked again, it comes after the version, which was asked for meanwhile.
  expect((await eve.call<WebReviewsView>('reviews')).body.for_me.map((r) => r.subject)).toStrictEqual(['kj:orders-pg@3', 'kj:orders-pg#W1']);
  expect(again).toMatchObject({ subject: 'kj:orders-pg#W1', note: null, earlier_count: 3 });
  // This submission's evidence, apart from the round before the request for changes.
  expect(again.evidence.map((e) => e.sha)).toStrictEqual(['b'.repeat(40)]);
  expect(again.earlier.map((e) => e.kind).sort()).toStrictEqual(['commit', 'pull_request', 'test_run']);
  const done = await verdict(eve, { verdict: 'approve', note: 'Checked the PR and its tests.' });
  expect(done.body).toStrictEqual({ work: 'kj:orders-pg#W1', verdict: 'approve', state: 'done', assignee: 'bob', confirmed_repositories: ['https://github.com/acme/orders'] });
  const late = await verdict(eve, { verdict: 'approve' });
  expect([late.status, late.body.message]).toStrictEqual([409, 'kj:orders-pg#W1 is Done: only a work package In review takes a verdict']);
  expect((await eve.call<WebOverview>('overview')).body.counts.reviews).toBe(1);
});

test('a work package waiting for a reviewer in one kolab shows nothing, in the list or the badge, to that reviewer signed in to another (W5.8, TEN12)', async () => {
  const { kolab, engineer } = await specAndBinding();
  const b = (await kolab.latestCommitted('orders-pg'))!.id;
  const v2 = await kolab.draft(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' },
    { id: 'W1', text: 'Build the cancel endpoint.', work: {} }], links: [{ kind: 'dependency', sourceElement: 'W1', target: b, targetElement: 'b1' }] });
  expect((await kolab.submit(engineer, v2)).ok).toBe(true);
  await registeredRepository(kolab, { binding: 'orders-pg' });
  await people(kolab, 'eve', { layers: ['technical'] });
  await kolab.pullWork(engineer);
  await kolab.submitWork(engineer, 'kj:orders-pg#W1', { evidence: [{ kind: 'commit', sha: 'a'.repeat(40), title: 'Cancel an order' }] });
  // Eve is asked, in the test kolab; she also writes the technical layer of another kolab, where she signs in.
  expect((await kolab.reviewRequests({ kolab: TEST_KOLAB })).map((r) => [r.reviewer, r.subject])).toStrictEqual([['eve', 'kj:orders-pg#W1']]);
  await kolab.createKolab('elsewhere', { owner: 'test-org', by: ADMIN_DOER });
  await kolab.grant('elsewhere', 'eve', 'write', { layers: ['technical'], by: ADMIN_DOER });
  const base = await serve(kolab);
  const eve = await signIn(base, await kolab.openSession('eve', 'engineer', { kolab: 'elsewhere', by: ADMIN_DOER }));
  expect(eve.me).toMatchObject({ kolab: 'elsewhere', layer: 'technical' });
  expect((await eve.call<WebReviewsView>('reviews')).body.for_me).toStrictEqual([]);
  expect((await eve.call<WebOverview>('overview')).body.counts.reviews).toBe(0);
  // Nor is it hers to decide from there: the package isn't in that kolab.
  expect((await eve.call('work/orders-pg/W1/review', { verdict: 'approve' })).status).toBe(404);
});

test('the review list shows at most REVIEW_EVIDENCE_SHOWN items of a submission\'s evidence, and counts the rest (W5.8)', async () => {
  const { kolab, engineer } = await specAndBinding();
  const b = (await kolab.latestCommitted('orders-pg'))!.id;
  const v2 = await kolab.draft(engineer, 'orders-pg', { elements: [{ id: 'b1', text: 'orders.status allows cancel from Open.' }, { id: 'b2', text: 'Refunds go through the payments queue.' },
    { id: 'W1', text: 'Build the cancel endpoint.', work: {} }], links: [{ kind: 'dependency', sourceElement: 'W1', target: b, targetElement: 'b1' }] });
  expect((await kolab.submit(engineer, v2)).ok).toBe(true);
  await registeredRepository(kolab, { binding: 'orders-pg' });
  await people(kolab, 'eve', { layers: ['technical'] });
  await kolab.pullWork(engineer);
  const hex = (i: number) => i.toString(16).padStart(40, '0');
  await kolab.submitWork(engineer, 'kj:orders-pg#W1', { evidence: Array.from({ length: REVIEW_EVIDENCE_SHOWN + 3 }, (_, i) => ({ kind: 'commit' as const, sha: hex(i + 1), title: `Step ${i + 1}` })) });
  const eve = await signIn(await serve(kolab), await kolab.openSession('eve', 'engineer'));
  const w = (await eve.call<WebReviewsView>('reviews')).body.for_me[0] as WebWorkReview;
  expect([w.evidence.length, w.evidence_more, w.earlier_count]).toStrictEqual([REVIEW_EVIDENCE_SHOWN, 3, 0]);
});

test('in the page, a kolab\'s Admin reads and changes its policy, at once and recorded as theirs; anyone else is refused; an answer carries its cites (W6.2, POL2, AUT4)', async () => {
  const { kolab, product, q } = await specAndBinding();
  await people(kolab, 'ada', { level: 'admin' });
  const base = await serve(kolab);
  const ada = await signIn(base, await kolab.openSession('ada', 'product'));
  const alice = await signIn(base, product);
  // Ada, an Admin: the defaults, then a change, which takes effect at once and is audited as hers.
  expect((await ada.call<PolicyView>('policy')).body).toMatchObject({ kolab: 'test', policy: { approve_functional: 'person', jobs_per_person: 4 }, updated_by: null });
  const set = await ada.call<PolicySet>('policy', { answer_functional: 'person', jobs_per_kolab: 3 });
  expect(set).toMatchObject({ status: 200, body: { policy: { answer_functional: 'person', jobs_per_kolab: 3 }, updated_by: 'ada', changes: [
    { setting: 'answer_functional', was: 'agent_cited', now: 'person' }, { setting: 'jobs_per_kolab', was: 8, now: 3 }] } });
  expect((await kolab.auditLog({ kolab: 'test' })).filter((e) => e.action === 'policy.set').map((e) => e.by)).toStrictEqual(['ada']);
  expect(await kolab.policyIn(kolab.db, 'test')).toMatchObject({ answer_functional: 'person', jobs_per_kolab: 3 });
  expect((await ada.call('policy', { jobs_per_person: 9 })).status).toBe(400);
  expect((await ada.call('policy', { approve_work: 'nobody' })).status).toBe(409);
  // Alice holds Write, not Admin: she can't read it or change it.
  expect(await alice.call('policy')).toMatchObject({ status: 403, body: { message: expect.stringMatching(/by those with Admin there/) } });
  expect((await alice.call('policy', { answer_functional: 'agent_cited' })).status).toBe(403);

  // An answer from the page carries its cites, checked, and the question shows them with it.
  expect(await alice.call(`queries/${q}/answer`, { answer: 'From Open only.', cites: ['kj:orders#R9'] }))
    .toMatchObject({ status: 409, body: { message: expect.stringMatching(/cite kj:orders#R9: orders@1 has no element R9/) } });
  expect((await alice.call(`queries/${q}/answer`, { answer: 'From Open only.', cites: ['kj:orders#R1'] })).status).toBe(200);
  expect(JSON.stringify((await alice.call<WebNodeView>('nodes/orders')).body)).toContain('"cites":["kj:orders@1#R1"]');
});
