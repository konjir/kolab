// Accounts, teams, teams and grants (W1.3; DAT10, TEN1–TEN12, D3, D7, D12, D30): every row is
// keyed by its team, a session reaches only its own team, team names are unique across the
// whole database, and an agent never holds more access than its owner.
import { expect, test } from '@jest/globals';
import { AccessError, sessionKey, TenancyError, type Konnect } from '@konjir/engine';
import type { KonnectEvent } from '@konjir/types';
import { openKonnect, rejection } from '@konjir/engine/testing';

const WRITE_BOTH = { level: 'write', layers: ['functional', 'technical'] };

/** Two accounts, each owning a team with a message in its general channel: alice's `orders`, bob's `billing`. */
async function twoAccounts() {
  const konnect = await openKonnect();
  await konnect.addActor('alice');
  await konnect.addActor('bob');
  await konnect.createTeam('orders', { owner: 'alice' });
  await konnect.createTeam('billing', { owner: 'bob' });
  const alice = await konnect.openSession('alice', 'product');
  const bob = await konnect.openSession('bob', 'product');
  await konnect.sendChannelMessage(alice, 'general', 'Orders can be cancelled.');
  await konnect.sendChannelMessage(bob, 'general', 'Invoices are monthly.');
  return { konnect, alice, bob };
}

/** Runs `sql` as kj_agent in `session`, the role a session's reads ran as, which now reads no table at all. */
const asAgent = <T extends Record<string, unknown>>(konnect: Konnect, session: string, sql: string, params: unknown[] = []) =>
  konnect.db.transaction(async (tx) => {
    await tx.exec('set local role kj_agent');
    await tx.query(`select set_config('kj.session', $1, true)`, [sessionKey(session)]);
    return (await tx.query<T>(sql, params)).rows;
  });

test("two accounts' teams can't see each other", async () => {
  const { konnect, alice, bob } = await twoAccounts();
  expect(await konnect.sessionInfo(alice)).toMatchObject({ actor: 'alice', team: 'orders', access: { level: 'admin', layers: ['functional', 'technical'] } });
  expect(await konnect.access('alice', 'billing')).toStrictEqual({ level: null, layers: [] });

  // Through konnect: each session reads and writes only inside its own team.
  const said = async (session: string) => (await konnect.channelMessagesPage(session, 'general')).items.map((m) => m.message);
  expect(await said(alice)).toStrictEqual(['Orders can be cancelled.']);
  expect(await said(bob)).toStrictEqual(['Invoices are monthly.']);
  expect(await rejection(konnect.sendMessage(alice, 'bob', 'Why monthly?'))).toMatch(/not a member/);
  expect((await konnect.db.query(`select team_id from message`)).rows).toStrictEqual([]);
  // Neither can open a session in the other's team.
  await konnect.endSession(alice);
  expect(await rejection(konnect.openSession('alice', 'product', { team: 'billing' }))).toMatch(/AccessError: alice has no access to team billing/);

  // The database repeats it: kj_agent reads none of a team's rows, in its own team or another.
  for (const t of ['channel', 'channel_message', 'message', 'team_grant']) {
    expect(await rejection(asAgent(konnect, bob, `select team_id from ${t}`))).toMatch(/permission denied/);
  }
});
test('every row carries the team of what it belongs to, and no row\'s team changes, whoever writes it', async () => {
  const { konnect, alice } = await twoAccounts();
  const [ordersMessage] = (await konnect.db.query<{ id: string }>(`select id from channel_message where team_id = 'orders'`)).rows;
  // A message's team is its channel's: a writer can't place it elsewhere, nor reply across teams.
  expect(await rejection(konnect.db.query(
    `insert into channel_message(id, team_id, channel_id, sent_by, body, agent_run) values ('x1', 'billing', 'general:orders', 'bob', 'x', 0)`))).toMatch(/channel_message_channel_fkey/);
  expect(await rejection(konnect.db.query(
    `insert into channel_message(id, team_id, channel_id, sent_by, body, reply_to, agent_run) values ('x2', 'billing', 'general:billing', 'bob', 'x', $1, 0)`, [ordersMessage.id]))).toMatch(/channel_message_reply_fkey/);
  // A channel with no team is refused.
  expect(await rejection(konnect.db.query(`insert into channel(id, name, made_by) values ('loose', 'loose', 'alice')`))).toMatch(/team_id/);
  // A session's team never changes.
  expect(await rejection(konnect.db.query(`update session set team_id = 'billing' where id = $1`, [sessionKey(alice)]))).toMatch(/a row's team never changes/);
  expect((await konnect.sessionInfo(alice)).team).toBe('orders');
});
test('a team name is unique across the whole database: a duplicate is refused, whoever owns it', async () => {
  const { konnect } = await twoAccounts();
  await konnect.addOrganization('acme');
  expect(await rejection(konnect.createTeam('orders', { owner: 'bob' }))).toMatch(/TenancyError: the team name orders is taken: team names are unique across all of Konjir/);
  expect(await rejection(konnect.createTeam('orders', { owner: 'acme' }))).toMatch(/the team name orders is taken/);
  expect(await rejection(konnect.createTeam('Orders', { owner: 'acme' }))).toMatch(/TenancyError: "Orders" isn't a valid team name/);
  // The database refuses it too, and any name that differs only by case can't exist.
  expect(await rejection(konnect.db.query(`insert into team(id, owner_id, title) values ('orders', 'acme', 'Again')`))).toMatch(/team_pkey/);
  expect(await rejection(konnect.db.query(`insert into team(id, owner_id, title) values ('ORDERS', 'acme', 'Again')`))).toMatch(/team_name_check/);
  // Two calls at once: exactly one wins.
  const results = await Promise.allSettled([konnect.createTeam('shop', { owner: 'alice' }), konnect.createTeam('shop', { owner: 'bob' })]);
  expect(results.map((r) => r.status).sort()).toStrictEqual(['fulfilled', 'rejected']);
  expect(String((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/the team name shop is taken/);
  expect((await konnect.listTeams()).map((k) => k.id)).toStrictEqual(['billing', 'orders', 'shop']);
});

test("a grant its owner lacks is refused: an agent is never granted more than its owner holds (TEN11, D30)", async () => {
  const { konnect } = await twoAccounts();
  await konnect.addActor('carol');
  await konnect.grant('orders', 'carol', 'write', { layers: ['technical'] });
  await konnect.addActor('carol-eng', { owner: 'carol' });

  expect(await rejection(konnect.grant('orders', 'carol-eng', 'maintain')))
    .toMatch(/AccessError: carol-eng's owner carol holds Write on the technical layer in team orders, so carol-eng can't be granted Maintain: an agent never holds more access than its owner/);
  expect(await rejection(konnect.grant('orders', 'carol-eng', 'write', { layers: ['functional'] }))).toMatch(/can't be granted Write on the functional layer/);
  expect(await rejection(konnect.grant('orders', 'carol-eng', 'write'))).toMatch(/can't be granted Write on both layers/);
  expect(await rejection(konnect.grant('billing', 'carol-eng', 'read'))).toMatch(/carol holds no access in team billing/);
  await konnect.grant('orders', 'carol-eng', 'write', { layers: ['technical'] });
  await konnect.grant('orders', 'carol-eng', 'read');   // less is fine, and replaces the grant
  expect(await konnect.access('carol-eng', 'orders')).toStrictEqual({ level: 'read', layers: [] });
  expect((await konnect.db.query(`select count(*)::int as n from team_grant where agent_id = 'carol-eng'`)).rows[0]).toStrictEqual({ n: 1 });
});

test("an agent's grant is checked against its owner's when its session opens", async () => {
  const { konnect } = await twoAccounts();
  await konnect.addActor('carol');
  await konnect.grant('orders', 'carol', 'write');
  await konnect.addActor('carol-pm', { owner: 'carol' });
  await konnect.grant('orders', 'carol-pm', 'write');

  // Carol's own grant shrinks to Write on the technical layer only. Her agent's grant still
  // says both, but it opens a session holding only what she does.
  await konnect.grant('orders', 'carol', 'write', { layers: ['technical'] });
  const pm = await konnect.openSession('carol-pm', 'product', { team: 'orders' });
  expect((await konnect.sessionInfo(pm)).access).toStrictEqual({ level: 'write', layers: ['technical'] });
  await konnect.endSession(pm);

  // With nothing left of carol's, her agent can't open one at all, though its own grant stands.
  await konnect.revoke('orders', 'carol');
  expect(await rejection(konnect.openSession('carol-pm', 'product', { team: 'orders' })))
    .toMatch(/AccessError: carol-pm has no access to team orders: an agent's access is its own grant there, never more than its owner carol's/);
  // Her grant back, and its session opens as before.
  await konnect.grant('orders', 'carol', 'write');
  expect((await konnect.sessionInfo(await konnect.openSession('carol-pm', 'product', { team: 'orders' }))).access).toStrictEqual(WRITE_BOTH);
});

test("an agent's sessions narrow when its owner's grant shrinks, and end when it goes", async () => {
  const { konnect } = await twoAccounts();
  await konnect.addActor('carol');
  await konnect.grant('orders', 'carol', 'write');
  await konnect.addActor('carol-pm', { owner: 'carol' });
  await konnect.grant('orders', 'carol-pm', 'write');
  const pm = await konnect.openSession('carol-pm', 'product');   // its one team
  const events: KonnectEvent[] = [];
  konnect.onEvent((e) => events.push(e));

  // Narrowed: carol drops to Read. The session stays open, holds Read, and still reads and talks.
  expect(await konnect.grant('orders', 'carol', 'read')).toStrictEqual({ ended: 0 });
  expect(await konnect.sessionOpen(pm)).toBe(true);
  expect((await konnect.sessionInfo(pm)).access).toStrictEqual({ level: 'read', layers: [] });
  await konnect.sendChannelMessage(pm, 'general', 'Who may cancel?');
  expect(events.filter((e) => 'session' in e)).toStrictEqual([]);

  // Ended: carol's access goes. The session ends, its token is revoked, and listeners are told
  // so its streams close (D41).
  expect(await konnect.revoke('orders', 'carol')).toStrictEqual({ ended: 1 });
  expect(await konnect.sessionOpen(pm)).toBe(false);
  expect(events).toContainEqual({ session: 'ended', id: sessionKey(pm) });
  expect(await rejection(konnect.sendChannelMessage(pm, 'general', 'Still here?'))).toMatch(/AccessError|session/);
});

test('a session ends when its own access goes, whether by a grant, a team or an organization', async () => {
  const { konnect } = await twoAccounts();
  await konnect.addOrganization('acme');
  await konnect.addActor('dan');
  await konnect.addMember('acme', 'dan');
  await konnect.addOrgTeam('acme', 'eng');
  await konnect.addOrgTeam('acme', 'platform', { parent: 'eng' });
  await konnect.addOrgTeamMember('acme/platform', 'dan');
  await konnect.createTeam('acme-api', { owner: 'acme' });
  await konnect.grant('acme-api', 'acme/eng', 'write', { layers: ['technical'] });   // the parent team's grant reaches its child's members

  const s = await konnect.openSession('dan', 'engineer');
  expect((await konnect.sessionInfo(s)).access).toStrictEqual({ level: 'write', layers: ['technical'] });
  expect(await konnect.removeOrgTeamMember('acme/platform', 'dan')).toStrictEqual({ ended: 1 });
  expect(await konnect.sessionOpen(s)).toBe(false);

  // Membership with a base permission, then leaving the organization.
  await konnect.addActor('erin');
  await konnect.addMember('acme', 'erin');
  await konnect.createTeam('acme-web', { owner: 'acme', base: 'read' });
  const e = await konnect.openSession('erin', 'product', { team: 'acme-web' });
  expect((await konnect.sessionInfo(e)).access).toStrictEqual({ level: 'read', layers: [] });
  expect(await konnect.removeMember('acme', 'erin')).toStrictEqual({ ended: 1 });
  expect(await konnect.sessionOpen(e)).toBe(false);
});

test('an organization can own agents: they work in its teams, and hold nothing in anyone else\'s', async () => {
  const { konnect, bob } = await twoAccounts();
  await konnect.addOrganization('acme', { name: 'Acme' });
  await konnect.createTeam('acme-api', { owner: 'acme' });
  await konnect.addActor('acme-bot', { owner: 'acme' });
  expect(await konnect.actor('acme-bot')).toStrictEqual({ id: 'acme-bot', name: 'acme-bot', kind: 'agent', owner: 'acme' });
  expect(await konnect.listActors({ owner: 'acme' })).toHaveLength(1);

  // Not until it is granted access, and then only what it is granted.
  expect(await rejection(konnect.openSession('acme-bot', 'product'))).toMatch(/AccessError: acme-bot has no access to any team/);
  await konnect.grant('acme-api', 'acme-bot', 'write', { layers: ['functional'] });
  const s = await konnect.openSession('acme-bot', 'product');
  expect(await konnect.sessionInfo(s)).toMatchObject({ actor: 'acme-bot', kind: 'agent', owner: 'acme', team: 'acme-api', access: { level: 'write', layers: ['functional'] } });
  expect((await konnect.sendChannelMessage(s, 'general', 'Requests are authenticated.')).from).toBe('acme-bot');

  // An organization holds nothing in a team it doesn't own, so neither can its agents.
  expect(await rejection(konnect.grant('billing', 'acme-bot', 'read'))).toMatch(/AccessError: acme-bot's owner acme holds no access in team billing/);
  expect((await konnect.channelMessagesPage(bob, 'general')).items.map((m) => m.from)).toStrictEqual(['bob']);
  // An organization is never a grantee itself.
  expect(await rejection(konnect.grant('acme-api', 'acme', 'read'))).toMatch(/TenancyError: acme is an organization: grant access to its members or teams/);
});

test('access follows the GitHub model: owners, organization owners, base permission, teams, collaborators, visibility (TEN6–TEN10)', async () => {
  const konnect = await openKonnect();
  await konnect.addOrganization('acme');
  for (const id of ['olga', 'mia', 'tom', 'otto', 'pat']) await konnect.addActor(id);
  await konnect.addMember('acme', 'olga', 'owner');
  await konnect.addMember('acme', 'mia');
  await konnect.addMember('acme', 'tom');
  await konnect.addOrgTeam('acme', 'eng');
  await konnect.addOrgTeamMember('acme/eng', 'tom');
  await konnect.createTeam('api', { owner: 'acme', base: 'triage', visibility: 'internal' });
  await konnect.grant('api', 'acme/eng', 'write', { layers: ['technical'] });
  await konnect.grant('api', 'otto', 'write', { layers: ['functional'] });   // an outside collaborator
  await konnect.createTeam('site', { owner: 'pat', visibility: 'public' });

  const access = async (actor: string, k: string) => (await konnect.access(actor, k));
  expect(await access('olga', 'api')).toStrictEqual({ level: 'admin', layers: ['functional', 'technical'] });
  expect(await access('mia', 'api')).toStrictEqual({ level: 'triage', layers: [] });
  expect(await access('tom', 'api')).toStrictEqual({ level: 'write', layers: ['technical'] });
  expect(await access('otto', 'api')).toStrictEqual({ level: 'write', layers: ['functional'] });
  expect(await access('pat', 'api')).toStrictEqual({ level: null, layers: [] });
  expect(await access('pat', 'site')).toStrictEqual({ level: 'admin', layers: ['functional', 'technical'] });
  expect(await access('mia', 'site')).toStrictEqual({ level: 'read', layers: [] });   // public

  // What a grant may say.
  expect(await rejection(konnect.grant('api', 'mia', 'read', { layers: ['functional'] }))).toMatch(/TenancyError: only a Write grant names its layers/);
  expect(await rejection(konnect.grant('api', 'mia', 'write', { layers: [] }))).toMatch(/TenancyError: a Write grant names the layers it covers/);
  expect(await rejection(konnect.grant('site', 'acme/eng', 'read'))).toMatch(/TenancyError: team acme\/eng belongs to acme; only the owning organization's teams/);
  expect(await rejection(konnect.grant('api', 'nobody', 'read'))).toMatch(/TenancyError: no person, team or agent nobody/);
  expect(await rejection(konnect.addOrgTeamMember('acme/eng', 'pat'))).toMatch(/TenancyError: pat isn't a member of acme/);
  expect(await rejection(konnect.addOrganization('mia'))).toMatch(/TenancyError: account mia already exists/);
  expect(await rejection(konnect.addActor('acme'))).toMatch(/ActorError: account acme already exists/);
  // The database's own checks.
  expect(await rejection(konnect.db.query(`insert into team_grant(team_id, user_id, level, functional, technical) values ('api', 'pat', 'read', true, false)`))).toMatch(/team_grant_layers/);
  expect(await rejection(konnect.db.query(`insert into team_grant(team_id, user_id, agent_id, level, functional, technical) values ('api', 'pat', 'pat', 'read', false, false)`))).toMatch(/team_grant_one_grantee|team_grant_agent/);
  expect(await rejection(konnect.db.query(`insert into org_member(org_id, user_id) values ('mia', 'pat')`))).toMatch(/org_member_org_id_org_kind_fkey/);
});

test('openSession needs the team named when an actor reaches several', async () => {
  const { konnect, alice } = await twoAccounts();
  await konnect.endSession(alice);
  await konnect.grant('billing', 'alice', 'read');
  expect(await rejection(konnect.openSession('alice', 'product'))).toMatch(/AccessError: alice can reach the teams billing, orders; name the one to open the session in/);
  expect((await konnect.sessionInfo(await konnect.openSession('alice', 'product', { team: 'billing' }))).access).toStrictEqual({ level: 'read', layers: [] });
  expect(await rejection(konnect.openSession('bob', 'product', { team: 'nowhere' }))).toMatch(/TenancyError: no team nowhere/);
  expect(TenancyError.name).toBe('TenancyError');
  expect(AccessError.name).toBe('AccessError');
});

test("kj_agent reads no sessions or actors, and can't ask who holds what elsewhere", async () => {
  const { konnect, bob } = await twoAccounts();
  expect(await rejection(asAgent(konnect, bob, `select id from session`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(konnect, bob, `select id from actor`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(konnect, bob, `select * from kj_access('alice', 'orders')`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(konnect, bob, `select * from kj_person_access('alice', 'orders')`))).toMatch(/permission denied/);
  // Its own session still works: it writes in its own team as before.
  await konnect.sendChannelMessage(bob, 'general', 'Invoices are weekly.');
});

test('a channel name another team has is free here, and the name taken here is refused', async () => {
  const { konnect, alice, bob } = await twoAccounts();
  await konnect.makeChannel(alice, 'orders-talk');
  await konnect.makeChannel(bob, 'orders-talk');
  expect(await rejection(konnect.makeChannel(alice, 'orders-talk'))).toMatch(/orders-talk/);
  expect((await konnect.channelsPage(bob)).items.map((c) => c.channel)).toStrictEqual(['general', 'orders-talk']);
});
test('a public team is no default: openSession picks only from teams an actor owns, belongs to or is granted', async () => {
  const { konnect, alice } = await twoAccounts();
  await konnect.addActor('pat');
  await konnect.createTeam('site', { owner: 'pat', visibility: 'public' });
  expect(await konnect.access('alice', 'site')).toStrictEqual({ level: 'read', layers: [] });
  expect(await konnect.reachable('alice')).toStrictEqual(['orders']);
  await konnect.endSession(alice);
  expect((await konnect.sessionInfo(await konnect.openSession('alice', 'product'))).team).toBe('orders');
  expect(await konnect.reachable('bob')).toStrictEqual(['billing']);
});

test('a session found with no access when used is ended, and its listeners told', async () => {
  const { konnect, bob } = await twoAccounts();
  const events: KonnectEvent[] = [];
  konnect.onEvent((e) => events.push(e));
  // Access taken away without konnect's verbs, so nothing has swept the session yet.
  await konnect.db.query(`update team set owner_id = 'alice' where id = 'billing'`);
  expect(await konnect.sessionOpen(bob)).toBe(true);
  expect(await rejection(konnect.sessionInfo(bob))).toMatch(/AccessError: bob can no longer reach team billing; its session has ended/);
  expect(await konnect.sessionOpen(bob)).toBe(false);
  expect(events).toStrictEqual([{ session: 'ended', id: sessionKey(bob) }]);
});

test("a team's grant counts only on its own organization's teams, even after the team changes hands", async () => {
  const konnect = await openKonnect();
  await konnect.addOrganization('acme');
  await konnect.addActor('tom');
  await konnect.addMember('acme', 'tom');
  await konnect.addOrgTeam('acme', 'eng');
  await konnect.addOrgTeamMember('acme/eng', 'tom');
  await konnect.createTeam('api', { owner: 'acme' });
  await konnect.grant('api', 'acme/eng', 'write');
  expect((await konnect.access('tom', 'api')).level).toBe('write');
  await konnect.addActor('pat');
  await konnect.db.query(`update team set owner_id = 'pat' where id = 'api'`);
  expect((await konnect.access('tom', 'api')).level).toBeNull();
});

// ---- verification review (PR #27) --------------------------------------------------------

test("kj_agent can't make a temporary table, and one shadowing session doesn't change who a session is", async () => {
  const { konnect, alice, bob } = await twoAccounts();
  expect(await rejection(asAgent(konnect, bob, `create temp table session (id text)`))).toMatch(/permission denied/);
  expect(await rejection(asAgent(konnect, bob, `create temp table x (id text)`))).toMatch(/permission denied/);

  // konnect's own login can still make one on this connection; a forged session row in it, naming
  // bob's token in alice's team as alice, must not reach the session helpers.
  const helpers = await konnect.db.transaction(async (tx) => {
    await tx.exec(`create temp table session (id text, actor_id text, active_role text, team_id text, ended_at timestamptz) on commit drop`);
    await tx.query(`insert into pg_temp.session values ($1, 'alice', 'product', 'orders', null)`, [bob]);
    await tx.exec('set local role kj_agent');
    await tx.query(`select set_config('kj.session', $1, true)`, [sessionKey(bob)]);
    const r = await tx.query<Record<string, string>>(
      `select kj_session_team() as team, kj_session_actor() as actor, kj_session_role() as role`);
    return r.rows[0];
  });
  expect(helpers).toStrictEqual({ team: 'billing', actor: 'bob', role: 'product' });
  expect((await konnect.sessionInfo(alice)).team).toBe('orders');
});

test("every security definer function searches pg_temp last", async () => {
  const konnect = await openKonnect();
  const r = await konnect.db.query<{ name: string; config: string[] | null }>(
    `select proname as name, proconfig as config from pg_proc
      where pronamespace = 'public'::regnamespace and prosecdef order by proname`);
  expect(r.rows.length).toBeGreaterThanOrEqual(8);
  for (const f of r.rows) expect(`${f.name}: ${f.config?.join(';')}`).toBe(`${f.name}: search_path=pg_catalog, public, pg_temp`);
});
