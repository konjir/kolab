// Accounts, kolabs, teams and grants (W1.3; DAT10, TEN1–TEN12, D3, D7, D12, D30): every row is
// keyed by its kolab, a session reaches only its own kolab, kolab names are unique across the
// whole database, and an agent never holds more access than its owner.
import { expect, test } from '@jest/globals';
import { AccessError, sessionKey, TenancyError, type Kolab } from '@konjir/engine';
import type { KolabEvent } from '@konjir/types';
import { openKolab, rejection } from '@konjir/engine/testing';

const WRITE_BOTH = { level: 'write', layers: ['functional', 'technical'] };

/** Two accounts, each owning a kolab with a message in its general channel: alice's `orders`, bob's `billing`. */
async function twoAccounts() {
  const kolab = await openKolab();
  await kolab.addActor('alice');
  await kolab.addActor('bob');
  await kolab.createKolab('orders', { owner: 'alice' });
  await kolab.createKolab('billing', { owner: 'bob' });
  const alice = await kolab.openSession('alice', 'product');
  const bob = await kolab.openSession('bob', 'product');
  await kolab.sendChannelMessage(alice, 'general', 'Orders can be cancelled.');
  await kolab.sendChannelMessage(bob, 'general', 'Invoices are monthly.');
  return { kolab, alice, bob };
}

/** Runs `sql` as kj_agent in `session`, the role a session's reads ran as, which now reads no table at all. */
const asAgent = <T extends Record<string, unknown>>(kolab: Kolab, session: string, sql: string, params: unknown[] = []) =>
  kolab.db.transaction(async (tx) => {
    await tx.exec('set local role kj_agent');
    await tx.query(`select set_config('kj.session', $1, true)`, [sessionKey(session)]);
    return (await tx.query<T>(sql, params)).rows;
  });

test("two accounts' kolabs can't see each other", async () => {
  const { kolab, alice, bob } = await twoAccounts();
  expect(await kolab.sessionInfo(alice)).toMatchObject({ actor: 'alice', kolab: 'orders', access: { level: 'admin', layers: ['functional', 'technical'] } });
  expect(await kolab.access('alice', 'billing')).toStrictEqual({ level: null, layers: [] });

  // Through Kolab: each session reads and writes only inside its own kolab.
  const said = async (session: string) => (await kolab.channelMessagesPage(session, 'general')).items.map((m) => m.message);
  expect(await said(alice)).toStrictEqual(['Orders can be cancelled.']);
  expect(await said(bob)).toStrictEqual(['Invoices are monthly.']);
  expect(await rejection(kolab.sendMessage(alice, 'bob', 'Why monthly?'))).toMatch(/not a member/);
  expect((await kolab.db.query(`select kolab_id from message`)).rows).toStrictEqual([]);
  // Neither can open a session in the other's kolab.
  await kolab.endSession(alice);
  expect(await rejection(kolab.openSession('alice', 'product', { kolab: 'billing' }))).toMatch(/AccessError: alice has no access to kolab billing/);

  // The database repeats it: kj_agent reads none of a kolab's rows, in its own kolab or another.
  for (const t of ['channel', 'channel_message', 'message', 'kolab_grant']) {
    expect(await rejection(asAgent(kolab, bob, `select kolab_id from ${t}`))).toMatch(/permission denied/);
  }
});
test('every row carries the kolab of what it belongs to, and no row\'s kolab changes, whoever writes it', async () => {
  const { kolab, alice } = await twoAccounts();
  const [ordersMessage] = (await kolab.db.query<{ id: string }>(`select id from channel_message where kolab_id = 'orders'`)).rows;
  // A message's kolab is its channel's: a writer can't place it elsewhere, nor reply across kolabs.
  expect(await rejection(kolab.db.query(
    `insert into channel_message(id, kolab_id, channel_id, sent_by, body, agent_run) values ('x1', 'billing', 'general:orders', 'bob', 'x', 0)`))).toMatch(/channel_message_channel_fkey/);
  expect(await rejection(kolab.db.query(
    `insert into channel_message(id, kolab_id, channel_id, sent_by, body, reply_to, agent_run) values ('x2', 'billing', 'general:billing', 'bob', 'x', $1, 0)`, [ordersMessage.id]))).toMatch(/channel_message_reply_fkey/);
  // A channel with no kolab is refused.
  expect(await rejection(kolab.db.query(`insert into channel(id, name, made_by) values ('loose', 'loose', 'alice')`))).toMatch(/kolab_id/);
  // A session's kolab never changes.
  expect(await rejection(kolab.db.query(`update session set kolab_id = 'billing' where id = $1`, [sessionKey(alice)]))).toMatch(/a row's kolab never changes/);
  expect((await kolab.sessionInfo(alice)).kolab).toBe('orders');
});
test('a kolab name is unique across the whole database: a duplicate is refused, whoever owns it', async () => {
  const { kolab } = await twoAccounts();
  await kolab.addOrganization('acme');
  expect(await rejection(kolab.createKolab('orders', { owner: 'bob' }))).toMatch(/TenancyError: the kolab name orders is taken: kolab names are unique across all of Konjir/);
  expect(await rejection(kolab.createKolab('orders', { owner: 'acme' }))).toMatch(/the kolab name orders is taken/);
  expect(await rejection(kolab.createKolab('Orders', { owner: 'acme' }))).toMatch(/TenancyError: "Orders" isn't a valid kolab name/);
  // The database refuses it too, and any name that differs only by case can't exist.
  expect(await rejection(kolab.db.query(`insert into kolab(id, owner_id, title) values ('orders', 'acme', 'Again')`))).toMatch(/kolab_pkey/);
  expect(await rejection(kolab.db.query(`insert into kolab(id, owner_id, title) values ('ORDERS', 'acme', 'Again')`))).toMatch(/kolab_name_check/);
  // Two calls at once: exactly one wins.
  const results = await Promise.allSettled([kolab.createKolab('shop', { owner: 'alice' }), kolab.createKolab('shop', { owner: 'bob' })]);
  expect(results.map((r) => r.status).sort()).toStrictEqual(['fulfilled', 'rejected']);
  expect(String((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/the kolab name shop is taken/);
  expect((await kolab.listKolabs()).map((k) => k.id)).toStrictEqual(['billing', 'orders', 'shop']);
});

test("a grant its owner lacks is refused: an agent is never granted more than its owner holds (TEN11, D30)", async () => {
  const { kolab } = await twoAccounts();
  await kolab.addActor('carol');
  await kolab.grant('orders', 'carol', 'write', { layers: ['technical'] });
  await kolab.addActor('carol-eng', { owner: 'carol' });

  expect(await rejection(kolab.grant('orders', 'carol-eng', 'maintain')))
    .toMatch(/AccessError: carol-eng's owner carol holds Write on the technical layer in kolab orders, so carol-eng can't be granted Maintain: an agent never holds more access than its owner/);
  expect(await rejection(kolab.grant('orders', 'carol-eng', 'write', { layers: ['functional'] }))).toMatch(/can't be granted Write on the functional layer/);
  expect(await rejection(kolab.grant('orders', 'carol-eng', 'write'))).toMatch(/can't be granted Write on both layers/);
  expect(await rejection(kolab.grant('billing', 'carol-eng', 'read'))).toMatch(/carol holds no access in kolab billing/);
  await kolab.grant('orders', 'carol-eng', 'write', { layers: ['technical'] });
  await kolab.grant('orders', 'carol-eng', 'read');   // less is fine, and replaces the grant
  expect(await kolab.access('carol-eng', 'orders')).toStrictEqual({ level: 'read', layers: [] });
  expect((await kolab.db.query(`select count(*)::int as n from kolab_grant where agent_id = 'carol-eng'`)).rows[0]).toStrictEqual({ n: 1 });
});

test("an agent's grant is checked against its owner's when its session opens", async () => {
  const { kolab } = await twoAccounts();
  await kolab.addActor('carol');
  await kolab.grant('orders', 'carol', 'write');
  await kolab.addActor('carol-pm', { owner: 'carol' });
  await kolab.grant('orders', 'carol-pm', 'write');

  // Carol's own grant shrinks to Write on the technical layer only. Her agent's grant still
  // says both, but it opens a session holding only what she does.
  await kolab.grant('orders', 'carol', 'write', { layers: ['technical'] });
  const pm = await kolab.openSession('carol-pm', 'product', { kolab: 'orders' });
  expect((await kolab.sessionInfo(pm)).access).toStrictEqual({ level: 'write', layers: ['technical'] });
  await kolab.endSession(pm);

  // With nothing left of carol's, her agent can't open one at all, though its own grant stands.
  await kolab.revoke('orders', 'carol');
  expect(await rejection(kolab.openSession('carol-pm', 'product', { kolab: 'orders' })))
    .toMatch(/AccessError: carol-pm has no access to kolab orders: an agent's access is its own grant there, never more than its owner carol's/);
  // Her grant back, and its session opens as before.
  await kolab.grant('orders', 'carol', 'write');
  expect((await kolab.sessionInfo(await kolab.openSession('carol-pm', 'product', { kolab: 'orders' }))).access).toStrictEqual(WRITE_BOTH);
});

test("an agent's sessions narrow when its owner's grant shrinks, and end when it goes", async () => {
  const { kolab } = await twoAccounts();
  await kolab.addActor('carol');
  await kolab.grant('orders', 'carol', 'write');
  await kolab.addActor('carol-pm', { owner: 'carol' });
  await kolab.grant('orders', 'carol-pm', 'write');
  const pm = await kolab.openSession('carol-pm', 'product');   // its one kolab
  const events: KolabEvent[] = [];
  kolab.onEvent((e) => events.push(e));

  // Narrowed: carol drops to Read. The session stays open, holds Read, and still reads and talks.
  expect(await kolab.grant('orders', 'carol', 'read')).toStrictEqual({ ended: 0 });
  expect(await kolab.sessionOpen(pm)).toBe(true);
  expect((await kolab.sessionInfo(pm)).access).toStrictEqual({ level: 'read', layers: [] });
  await kolab.sendChannelMessage(pm, 'general', 'Who may cancel?');
  expect(events.filter((e) => 'session' in e)).toStrictEqual([]);

  // Ended: carol's access goes. The session ends, its token is revoked, and listeners are told
  // so its streams close (D41).
  expect(await kolab.revoke('orders', 'carol')).toStrictEqual({ ended: 1 });
  expect(await kolab.sessionOpen(pm)).toBe(false);
  expect(events).toContainEqual({ session: 'ended', id: sessionKey(pm) });
  expect(await rejection(kolab.sendChannelMessage(pm, 'general', 'Still here?'))).toMatch(/AccessError|session/);
});

test('a session ends when its own access goes, whether by a grant, a team or an organization', async () => {
  const { kolab } = await twoAccounts();
  await kolab.addOrganization('acme');
  await kolab.addActor('dan');
  await kolab.addMember('acme', 'dan');
  await kolab.addOrgTeam('acme', 'eng');
  await kolab.addOrgTeam('acme', 'platform', { parent: 'eng' });
  await kolab.addOrgTeamMember('acme/platform', 'dan');
  await kolab.createKolab('acme-api', { owner: 'acme' });
  await kolab.grant('acme-api', 'acme/eng', 'write', { layers: ['technical'] });   // the parent team's grant reaches its child's members

  const s = await kolab.openSession('dan', 'engineer');
  expect((await kolab.sessionInfo(s)).access).toStrictEqual({ level: 'write', layers: ['technical'] });
  expect(await kolab.removeOrgTeamMember('acme/platform', 'dan')).toStrictEqual({ ended: 1 });
  expect(await kolab.sessionOpen(s)).toBe(false);

  // Membership with a base permission, then leaving the organization.
  await kolab.addActor('erin');
  await kolab.addMember('acme', 'erin');
  await kolab.createKolab('acme-web', { owner: 'acme', base: 'read' });
  const e = await kolab.openSession('erin', 'product', { kolab: 'acme-web' });
  expect((await kolab.sessionInfo(e)).access).toStrictEqual({ level: 'read', layers: [] });
  expect(await kolab.removeMember('acme', 'erin')).toStrictEqual({ ended: 1 });
  expect(await kolab.sessionOpen(e)).toBe(false);
});

test('an organization can own agents: they work in its kolabs, and hold nothing in anyone else\'s', async () => {
  const { kolab, bob } = await twoAccounts();
  await kolab.addOrganization('acme', { name: 'Acme' });
  await kolab.createKolab('acme-api', { owner: 'acme' });
  await kolab.addActor('acme-bot', { owner: 'acme' });
  expect(await kolab.actor('acme-bot')).toStrictEqual({ id: 'acme-bot', name: 'acme-bot', kind: 'agent', owner: 'acme' });
  expect(await kolab.listActors({ owner: 'acme' })).toHaveLength(1);

  // Not until it is granted access, and then only what it is granted.
  expect(await rejection(kolab.openSession('acme-bot', 'product'))).toMatch(/AccessError: acme-bot has no access to any kolab/);
  await kolab.grant('acme-api', 'acme-bot', 'write', { layers: ['functional'] });
  const s = await kolab.openSession('acme-bot', 'product');
  expect(await kolab.sessionInfo(s)).toMatchObject({ actor: 'acme-bot', kind: 'agent', owner: 'acme', kolab: 'acme-api', access: { level: 'write', layers: ['functional'] } });
  expect((await kolab.sendChannelMessage(s, 'general', 'Requests are authenticated.')).from).toBe('acme-bot');

  // An organization holds nothing in a kolab it doesn't own, so neither can its agents.
  expect(await rejection(kolab.grant('billing', 'acme-bot', 'read'))).toMatch(/AccessError: acme-bot's owner acme holds no access in kolab billing/);
  expect((await kolab.channelMessagesPage(bob, 'general')).items.map((m) => m.from)).toStrictEqual(['bob']);
  // An organization is never a grantee itself.
  expect(await rejection(kolab.grant('acme-api', 'acme', 'read'))).toMatch(/TenancyError: acme is an organization: grant access to its members or teams/);
});

test('access follows the GitHub model: owners, organization owners, base permission, teams, collaborators, visibility (TEN6–TEN10)', async () => {
  const kolab = await openKolab();
  await kolab.addOrganization('acme');
  for (const id of ['olga', 'mia', 'tom', 'otto', 'pat']) await kolab.addActor(id);
  await kolab.addMember('acme', 'olga', 'owner');
  await kolab.addMember('acme', 'mia');
  await kolab.addMember('acme', 'tom');
  await kolab.addOrgTeam('acme', 'eng');
  await kolab.addOrgTeamMember('acme/eng', 'tom');
  await kolab.createKolab('api', { owner: 'acme', base: 'triage', visibility: 'internal' });
  await kolab.grant('api', 'acme/eng', 'write', { layers: ['technical'] });
  await kolab.grant('api', 'otto', 'write', { layers: ['functional'] });   // an outside collaborator
  await kolab.createKolab('site', { owner: 'pat', visibility: 'public' });

  const access = async (actor: string, k: string) => (await kolab.access(actor, k));
  expect(await access('olga', 'api')).toStrictEqual({ level: 'admin', layers: ['functional', 'technical'] });
  expect(await access('mia', 'api')).toStrictEqual({ level: 'triage', layers: [] });
  expect(await access('tom', 'api')).toStrictEqual({ level: 'write', layers: ['technical'] });
  expect(await access('otto', 'api')).toStrictEqual({ level: 'write', layers: ['functional'] });
  expect(await access('pat', 'api')).toStrictEqual({ level: null, layers: [] });
  expect(await access('pat', 'site')).toStrictEqual({ level: 'admin', layers: ['functional', 'technical'] });
  expect(await access('mia', 'site')).toStrictEqual({ level: 'read', layers: [] });   // public

  // What a grant may say.
  expect(await rejection(kolab.grant('api', 'mia', 'read', { layers: ['functional'] }))).toMatch(/TenancyError: only a Write grant names its layers/);
  expect(await rejection(kolab.grant('api', 'mia', 'write', { layers: [] }))).toMatch(/TenancyError: a Write grant names the layers it covers/);
  expect(await rejection(kolab.grant('site', 'acme/eng', 'read'))).toMatch(/TenancyError: team acme\/eng belongs to acme; only the owning organization's teams/);
  expect(await rejection(kolab.grant('api', 'nobody', 'read'))).toMatch(/TenancyError: no person, team or agent nobody/);
  expect(await rejection(kolab.addOrgTeamMember('acme/eng', 'pat'))).toMatch(/TenancyError: pat isn't a member of acme/);
  expect(await rejection(kolab.addOrganization('mia'))).toMatch(/TenancyError: account mia already exists/);
  expect(await rejection(kolab.addActor('acme'))).toMatch(/ActorError: account acme already exists/);
  // The database's own checks.
  expect(await rejection(kolab.db.query(`insert into kolab_grant(kolab_id, user_id, level, functional, technical) values ('api', 'pat', 'read', true, false)`))).toMatch(/kolab_grant_layers/);
  expect(await rejection(kolab.db.query(`insert into kolab_grant(kolab_id, user_id, agent_id, level, functional, technical) values ('api', 'pat', 'pat', 'read', false, false)`))).toMatch(/kolab_grant_one_grantee|kolab_grant_agent/);
  expect(await rejection(kolab.db.query(`insert into org_member(org_id, user_id) values ('mia', 'pat')`))).toMatch(/org_member_org_id_org_kind_fkey/);
});

test('openSession needs the kolab named when an actor reaches several', async () => {
  const { kolab, alice } = await twoAccounts();
  await kolab.endSession(alice);
  await kolab.grant('billing', 'alice', 'read');
  expect(await rejection(kolab.openSession('alice', 'product'))).toMatch(/AccessError: alice can reach the kolabs billing, orders; name the one to open the session in/);
  expect((await kolab.sessionInfo(await kolab.openSession('alice', 'product', { kolab: 'billing' }))).access).toStrictEqual({ level: 'read', layers: [] });
  expect(await rejection(kolab.openSession('bob', 'product', { kolab: 'nowhere' }))).toMatch(/TenancyError: no kolab nowhere/);
  expect(TenancyError.name).toBe('TenancyError');
  expect(AccessError.name).toBe('AccessError');
});

test("kj_agent reads no sessions or actors, and can't ask who holds what elsewhere", async () => {
  const { kolab, bob } = await twoAccounts();
  expect(await rejection(asAgent(kolab, bob, `select id from session`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(kolab, bob, `select id from actor`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(kolab, bob, `select * from kj_access('alice', 'orders')`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(kolab, bob, `select * from kj_person_access('alice', 'orders')`))).toMatch(/permission denied/);
  // Its own session still works: it writes in its own kolab as before.
  await kolab.sendChannelMessage(bob, 'general', 'Invoices are weekly.');
});

test('a channel name another kolab has is free here, and the name taken here is refused', async () => {
  const { kolab, alice, bob } = await twoAccounts();
  await kolab.makeChannel(alice, 'orders-talk');
  await kolab.makeChannel(bob, 'orders-talk');
  expect(await rejection(kolab.makeChannel(alice, 'orders-talk'))).toMatch(/orders-talk/);
  expect((await kolab.channelsPage(bob)).items.map((c) => c.channel)).toStrictEqual(['general', 'orders-talk']);
});
test('a public kolab is no default: openSession picks only from kolabs an actor owns, belongs to or is granted', async () => {
  const { kolab, alice } = await twoAccounts();
  await kolab.addActor('pat');
  await kolab.createKolab('site', { owner: 'pat', visibility: 'public' });
  expect(await kolab.access('alice', 'site')).toStrictEqual({ level: 'read', layers: [] });
  expect(await kolab.reachable('alice')).toStrictEqual(['orders']);
  await kolab.endSession(alice);
  expect((await kolab.sessionInfo(await kolab.openSession('alice', 'product'))).kolab).toBe('orders');
  expect(await kolab.reachable('bob')).toStrictEqual(['billing']);
});

test('a session found with no access when used is ended, and its listeners told', async () => {
  const { kolab, bob } = await twoAccounts();
  const events: KolabEvent[] = [];
  kolab.onEvent((e) => events.push(e));
  // Access taken away without Kolab's verbs, so nothing has swept the session yet.
  await kolab.db.query(`update kolab set owner_id = 'alice' where id = 'billing'`);
  expect(await kolab.sessionOpen(bob)).toBe(true);
  expect(await rejection(kolab.sessionInfo(bob))).toMatch(/AccessError: bob can no longer reach kolab billing; its session has ended/);
  expect(await kolab.sessionOpen(bob)).toBe(false);
  expect(events).toStrictEqual([{ session: 'ended', id: sessionKey(bob) }]);
});

test("a team's grant counts only on its own organization's kolabs, even after the kolab changes hands", async () => {
  const kolab = await openKolab();
  await kolab.addOrganization('acme');
  await kolab.addActor('tom');
  await kolab.addMember('acme', 'tom');
  await kolab.addOrgTeam('acme', 'eng');
  await kolab.addOrgTeamMember('acme/eng', 'tom');
  await kolab.createKolab('api', { owner: 'acme' });
  await kolab.grant('api', 'acme/eng', 'write');
  expect((await kolab.access('tom', 'api')).level).toBe('write');
  await kolab.addActor('pat');
  await kolab.db.query(`update kolab set owner_id = 'pat' where id = 'api'`);
  expect((await kolab.access('tom', 'api')).level).toBeNull();
});

// ---- verification review (PR #27) --------------------------------------------------------

test("kj_agent can't make a temporary table, and one shadowing session doesn't change who a session is", async () => {
  const { kolab, alice, bob } = await twoAccounts();
  expect(await rejection(asAgent(kolab, bob, `create temp table session (id text)`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(kolab, bob, `create temp table x (id text)`))).toMatch(/permission denied/);

  // Kolab's own login can still make one on this connection; a forged session row in it, naming
  // bob's token in alice's kolab as alice, must not reach the session helpers.
  const helpers = await kolab.db.transaction(async (tx) => {
    await tx.exec(`create temp table session (id text, actor_id text, active_role text, kolab_id text, ended_at timestamptz) on commit drop`);
    await tx.query(`insert into pg_temp.session values ($1, 'alice', 'product', 'orders', null)`, [bob]);
    await tx.exec('set local role kj_agent');
    await tx.query(`select set_config('kj.session', $1, true)`, [sessionKey(bob)]);
    const r = await tx.query<Record<string, string>>(
      `select kj_session_kolab() as kolab, kj_session_actor() as actor, kj_session_role() as role`);
    return r.rows[0];
  });
  expect(helpers).toStrictEqual({ kolab: 'billing', actor: 'bob', role: 'product' });
  expect((await kolab.sessionInfo(alice)).kolab).toBe('orders');
});

test("every security definer function searches pg_temp last", async () => {
  const kolab = await openKolab();
  const r = await kolab.db.query<{ name: string; config: string[] | null }>(
    `select proname as name, proconfig as config from pg_proc
      where pronamespace = 'public'::regnamespace and prosecdef order by proname`);
  expect(r.rows.length).toBeGreaterThanOrEqual(8);
  for (const f of r.rows) expect(`${f.name}: ${f.config?.join(';')}`).toBe(`${f.name}: search_path=pg_catalog, public, pg_temp`);
});
