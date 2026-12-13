// Archiving teams, organizations and actors (D52; DAT10, TEN2, TEN4, TEN11): an archived one is
// left out of listings and can't be used, its data is kept for audit, and its name stays reserved.
// Its sessions end, and their streams are told (D41). The engine refuses it, and so does the
// database: kj_access gives nothing there, so row-level security does too, and no role at all may
// write an archived team's data or open a session in it (0014).
import { expect, test } from '@jest/globals';
import { MIGRATIONS, migrate } from '@konjir/db';
import { NameTakenError, sessionKey, type Konnect } from '@konjir/engine';
import type { KonnectEvent } from '@konjir/types';
import { openKonnect, rejection } from '@konjir/engine/testing';

const NONE = { level: null, layers: [] };

/** Runs `sql` as kj_agent in `session`, so row-level security applies. */
const asAgent = <T extends Record<string, unknown>>(konnect: Konnect, session: string, sql: string, params: unknown[] = []) =>
  konnect.db.transaction(async (tx) => {
    await tx.exec('set local role kj_agent');
    await tx.query(`select set_config('kj.session', $1, true)`, [sessionKey(session)]);
    return (await tx.query<T>(sql, params)).rows;
  });

/** The sessions whose end was signalled, by key, as listeners hear them (D41). */
function endings(konnect: Konnect) {
  const ended: string[] = [];
  konnect.onEvent((e: KonnectEvent) => { if ('session' in e && e.session === 'ended') ended.push(e.id); });
  return ended;
}

/**
 * The organization acme owns the team `orders`, with a message of Ann's in its general channel. Ann is an owner of acme, Bob
 * a member with a grant; ann-pm is Ann's agent and acme-bot acme's. Each has a session there. Bob
 * also owns a team of his own, `notes`.
 */
async function world() {
  const konnect = await openKonnect();
  await konnect.addOrganization('acme');
  await konnect.addActor('ann');
  await konnect.addActor('bob');
  await konnect.addMember('acme', 'ann', 'owner');
  await konnect.addMember('acme', 'bob');
  await konnect.createTeam('orders', { owner: 'acme' });
  await konnect.createTeam('notes', { owner: 'bob' });
  await konnect.grant('orders', 'bob', 'write', { layers: ['technical'] });
  const ann = await konnect.openSession('ann', 'product', { team: 'orders' });
  await konnect.sendChannelMessage(ann, 'general', 'Orders can be cancelled.');
  await konnect.addActor('ann-pm', { owner: 'ann' });
  await konnect.grant('orders', 'ann-pm', 'write', { layers: ['functional'] });
  await konnect.addActor('acme-bot', { owner: 'acme' });
  await konnect.grant('orders', 'acme-bot', 'read');
  const s = {
    ann,
    bob: await konnect.openSession('bob', 'engineer', { team: 'orders' }),
    pm: await konnect.openSession('ann-pm', 'product', { team: 'orders' }),
    bot: await konnect.openSession('acme-bot', 'engineer', { team: 'orders' }),
  };
  return { konnect, s };
}

test('an archived team ends its sessions, refuses new ones and every write, and is hidden from listings; its data is kept', async () => {
  const { konnect, s } = await world();
  const ended = endings(konnect);

  expect(await konnect.archive({ team: 'orders' })).toStrictEqual({ archived: { team: 'orders' }, teams: [], agents: [], ended: 4 });
  // Every session in it ended, in the same transaction, and each was signalled so its streams close.
  expect(ended.sort()).toStrictEqual(Object.values(s).map(sessionKey).sort());
  expect(await konnect.openSessions(Object.values(s))).toStrictEqual(new Set());
  expect(await rejection(konnect.sessionInfo(s.ann))).toMatch(/no open session/);

  // No session opens there, for anyone, and nobody holds anything in it.
  expect(await rejection(konnect.openSession('ann', 'product', { team: 'orders' })))
    .toMatch(/TenancyError: team orders is archived, so it opens no session; its data is kept, and an admin can unarchive it/);
  expect(await konnect.access('ann', 'orders')).toStrictEqual(NONE);
  expect(await konnect.access('ann-pm', 'orders')).toStrictEqual(NONE);
  expect(await konnect.reachable('bob')).toStrictEqual(['notes']);
  // Nothing about it changes through the admin verbs either.
  expect(await rejection(konnect.grant('orders', 'bob', 'read'))).toMatch(/team orders is archived, so it grants no access/);
  // Removing a grant only takes away access it can't use: that is allowed.
  await konnect.revoke('orders', 'acme-bot');

  // Hidden from listings; listed, flagged, only when asked for.
  expect((await konnect.listTeams()).map((k) => k.id)).toStrictEqual(['notes']);
  expect((await konnect.listTeams({ archived: true })).map((k) => [k.id, k.archived])).toStrictEqual([['notes', false], ['orders', true]]);
  expect(await konnect.listTeams({ owner: 'acme' })).toStrictEqual([]);

  // Its data is kept.
  expect((await konnect.db.query(`select body from channel_message where team_id = 'orders'`)).rows).toStrictEqual([{ body: 'Orders can be cancelled.' }]);

  // The database refuses any write to it, from any role: konnect's own login included.
  for (const sql of [
    `insert into team_lease(team_id, name, holder, expires_at) values ('orders', 'db', 'ann', now() + interval '1 hour')`,
    `update channel set made_at = now() where team_id = 'orders'`,
    `insert into channel_follow(channel_id, team_id, actor_id, following) values ('general:orders', 'orders', 'ann', false)`,
    `update team_chat set agent_reply_cap = 7 where team_id = 'orders'`,
    `insert into team_grant(team_id, agent_id, level, functional, technical) values ('orders', 'acme-bot', 'read', false, false)`,
    `update team_grant set level = 'admin', functional = true, technical = true where team_id = 'orders' and user_id = 'bob'`,
    `insert into session(id, actor_id, active_role, team_id, expires_at) values ('${sessionKey('kjs_sneak')}', 'ann', 'product', 'orders', now() + interval '1 day')`,
  ]) expect(await rejection(konnect.db.query(sql))).toMatch(/team orders is archived/);
  // A session there, however it came to be open, reads nothing as kj_agent, and its helpers name no team.
  await konnect.db.exec(`alter table session disable trigger session_openable`);
  await konnect.db.query(`insert into session(id, actor_id, active_role, team_id, opened_by, expires_at, machine_key) values ($1, 'ann', 'product', 'orders', 'admin', now() + interval '1 day', 'token')`, [sessionKey('kjs_backdoor')]);
  await konnect.db.exec(`alter table session enable trigger session_openable`);
  expect(await rejection(asAgent(konnect, 'kjs_backdoor', `select id from channel`))).toMatch(/permission denied/);
  expect(await asAgent(konnect, 'kjs_backdoor', `select kj_session_team() as k`)).toStrictEqual([{ k: null }]);
  // And the engine ends it the moment it is used.
  expect(await rejection(konnect.sessionInfo('kjs_backdoor'))).toMatch(/AccessError: ann can no longer reach team orders; its session has ended/);

  // Its name stays reserved, refused in the words a live team's is, so the refusal says nothing
  // of an archived one; only the error itself, for the admin token's verbs, names it.
  const taken = await konnect.createTeam('orders', { owner: 'bob' }).catch((e) => e);
  expect(String(taken)).toBe('TenancyError: the team name orders is taken: team names are unique across all of Konjir');
  expect(taken).toBeInstanceOf(NameTakenError);
  expect(taken.archived).toStrictEqual({ kind: 'team', id: 'orders' });
  expect(await konnect.createTeam('notes', { owner: 'bob' }).catch((e) => [String(e), e.archived])).toStrictEqual([
    'TenancyError: the team name notes is taken: team names are unique across all of Konjir', undefined]);

  // Archiving twice is refused, plainly.
  expect(await rejection(konnect.archive({ team: 'orders' }))).toMatch(/TenancyError: team orders is already archived/);
});

test('an unarchived team is as it was: its grants count again, its messages are there, and sessions open anew', async () => {
  const { konnect, s } = await world();
  await konnect.archive({ team: 'orders' });
  expect(await konnect.unarchive({ team: 'orders' })).toStrictEqual({ unarchived: { team: 'orders' }, teams: [], agents: [] });
  expect(await rejection(konnect.unarchive({ team: 'orders' }))).toMatch(/TenancyError: team orders isn't archived/);
  // The old tokens stay ended; new sessions hold what they held before.
  expect(await konnect.openSessions(Object.values(s))).toStrictEqual(new Set());
  const ann = await konnect.openSession('ann', 'product', { team: 'orders' });
  const bob = await konnect.openSession('bob', 'engineer', { team: 'orders' });
  expect((await konnect.sessionInfo(bob)).access).toStrictEqual({ level: 'write', layers: ['technical'] });
  // What was said before is there, and the conversation goes on.
  expect((await konnect.channelMessagesPage(bob, 'general')).items.map((m) => m.message)).toStrictEqual(['Orders can be cancelled.']);
  await konnect.sendChannelMessage(ann, 'general', 'Back again.');
  expect((await konnect.listTeams()).map((k) => k.id)).toStrictEqual(['notes', 'orders']);
});

test("an archived organization takes its teams and agents with it, and its members' grants stop counting there", async () => {
  const { konnect, s } = await world();
  const ended = endings(konnect);
  // Bob works in his own team now: acme's archiving leaves that session be.
  await konnect.endSession(s.bob);
  const bobNotes = await konnect.openSession('bob', 'product', { team: 'notes' });
  const before = ended.length;

  expect(await konnect.archive({ organization: 'acme' })).toMatchObject({ archived: { organization: 'acme' }, teams: ['orders'], agents: ['acme-bot'] });
  expect(await konnect.openSessions([...Object.values(s), bobNotes])).toStrictEqual(new Set([bobNotes]));
  expect(ended.slice(before).sort()).toStrictEqual([s.ann, s.pm, s.bot].map(sessionKey).sort());
  // Its owner and members hold nothing there; its agent nothing anywhere.
  expect(await konnect.access('ann', 'orders')).toStrictEqual(NONE);
  expect(await konnect.access('bob', 'orders')).toStrictEqual(NONE);
  expect(await konnect.access('acme-bot', 'orders')).toStrictEqual(NONE);
  expect(await konnect.access('bob', 'notes')).toMatchObject({ level: 'admin' });
  expect((await konnect.listTeams()).map((k) => k.id)).toStrictEqual(['notes']);
  expect((await konnect.listActors()).map((a) => a.id)).toStrictEqual(['ann', 'ann-pm', 'bob']);
  expect((await konnect.listActors({ archived: true })).filter((a) => a.archived).map((a) => a.id)).toStrictEqual(['acme-bot']);

  // Nothing new uses it, and its name stays reserved, for an organization and a person alike.
  expect(await rejection(konnect.openSession('acme-bot', 'engineer', { team: 'orders' })))
    .toMatch(/ActorError: acme-bot's owner acme is archived, so acme-bot opens no session; unarchive acme first/);
  expect(await rejection(konnect.openSession('ann', 'product', { team: 'orders' })))
    .toMatch(/TenancyError: team orders is archived with its owner acme, so it opens no session; unarchive acme to restore it/);
  expect(await rejection(konnect.createTeam('orders-2', { owner: 'acme' }))).toMatch(/organization acme is archived, so it owns no new team/);
  expect(await rejection(konnect.addMember('acme', 'bob', 'owner'))).toMatch(/organization acme is archived, so it takes no members/);
  expect(await rejection(konnect.addOrgTeam('acme', 'eng'))).toMatch(/organization acme is archived, so it gets no new org team/);
  expect(await rejection(konnect.addActor('acme-bot-2', { owner: 'acme' }))).toMatch(/acme is archived, so it can't own a new agent/);
  expect(await rejection(konnect.addOrganization('acme'))).toBe('TenancyError: account acme already exists');
  expect(await rejection(konnect.addActor('acme'))).toBe('ActorError: account acme already exists');
  expect(await rejection(konnect.addActor('ACME', { owner: 'bob' }))).toBe('ActorError: the name ACME is taken: acme holds it, and names must differ in more than case');
  expect((await konnect.addOrganization('Acme').catch((e) => e)).archived).toStrictEqual({ kind: 'organization', id: 'acme' });
  // A member can still be removed: that takes away only what counts for nothing now.
  await konnect.removeMember('acme', 'bob');

  // What went with its owner comes back with its owner, and only then.
  expect(await rejection(konnect.unarchive({ team: 'orders' }))).toMatch(/TenancyError: team orders isn't archived/);
  await konnect.archive({ team: 'orders' });   // archived on its own as well, now
  expect(await rejection(konnect.unarchive({ team: 'orders' }))).toMatch(/the owner of team orders, acme, is archived too; unarchive acme, then team orders/);
  expect(await rejection(konnect.unarchive({ actor: 'acme-bot' }))).toMatch(/TenancyError: acme-bot isn't archived/);
  expect(await konnect.unarchive({ organization: 'acme' })).toStrictEqual({ unarchived: { organization: 'acme' }, teams: [], agents: ['acme-bot'] });
  // orders stays archived, since it was archived on its own; acme's agent is back, with its grant.
  expect(await konnect.access('ann', 'orders')).toStrictEqual(NONE);
  await konnect.unarchive({ team: 'orders' });
  expect(await konnect.access('ann', 'orders')).toMatchObject({ level: 'admin' });
  expect(await konnect.access('acme-bot', 'orders')).toStrictEqual({ level: 'read', layers: [] });
});

test("an archived person's sessions end, and their agents' too; their name stays reserved", async () => {
  const { konnect, s } = await world();
  const ended = endings(konnect);
  expect(await konnect.archive({ actor: 'ann' })).toStrictEqual({ archived: { actor: 'ann' }, teams: [], agents: ['ann-pm'], ended: 2 });
  expect(ended.sort()).toStrictEqual([sessionKey(s.ann), sessionKey(s.pm)].sort());
  expect(await konnect.openSessions(Object.values(s))).toStrictEqual(new Set([s.bob, s.bot]));
  // Neither she nor her agent opens a session, or holds anything, anywhere.
  expect(await rejection(konnect.openSession('ann', 'product', { team: 'orders' }))).toMatch(/ActorError: ann is archived, so it opens no session; unarchive it first/);
  expect(await rejection(konnect.openSession('ann-pm', 'product', { team: 'orders' })))
    .toMatch(/ActorError: ann-pm's owner ann is archived, so ann-pm opens no session; unarchive ann first/);
  expect(await konnect.access('ann-pm', 'orders')).toStrictEqual(NONE);
  expect(await rejection(konnect.grant('orders', 'ann', 'read'))).toMatch(/ann is archived, so it is granted nothing/);
  expect(await rejection(konnect.addMember('acme', 'ann'))).toMatch(/ann is archived, so it joins no organization/);
  // The team carries on for everyone else; her work in it is kept, and still hers.
  expect((await konnect.sessionInfo(s.bob)).access).toStrictEqual({ level: 'write', layers: ['technical'] });
  expect((await konnect.channelMessagesPage(s.bob, 'general')).items.map((m) => [m.from, m.message])).toStrictEqual([['ann', 'Orders can be cancelled.']]);
  // Hidden from listings, she and her agent; the name is refused for a new person, agent or organization.
  expect((await konnect.listActors()).map((a) => a.id)).toStrictEqual(['acme-bot', 'bob']);
  expect(await rejection(konnect.addActor('ann'))).toBe('ActorError: actor ann already exists');
  expect(await rejection(konnect.addActor('Ann'))).toBe('ActorError: the name Ann is taken: ann holds it, and names must differ in more than case');
  expect(await rejection(konnect.addActor('ann-pm', { owner: 'bob' }))).toBe('ActorError: actor ann-pm already exists');
  expect(await rejection(konnect.addOrganization('ANN-PM'))).toBe('TenancyError: the name ANN-PM is taken: ann-pm holds it, and names must differ in more than case');
  expect((await konnect.addOrganization('ann').catch((e) => e)).archived).toStrictEqual({ kind: 'actor', id: 'ann' });
  // A live name is refused alike, in any case, and an agent can't take an organization's.
  expect(await rejection(konnect.addActor('BOB', { owner: 'acme' }))).toMatch(/the name BOB is taken: bob holds it/);
  expect(await rejection(konnect.addActor('acme', { owner: 'bob' }))).toBe('ActorError: account acme already exists');
  // The database refuses her a session too.
  expect(await rejection(konnect.db.query(`insert into session(id, actor_id, active_role, team_id, expires_at, machine_key) values ($1, 'ann-pm', 'product', 'orders', now() + interval '1 day', 'agent')`, [sessionKey('kjs_x')])))
    .toMatch(/actor ann-pm is archived/);

  // Her agent comes back with her, and only then.
  expect(await rejection(konnect.unarchive({ actor: 'ann-pm' }))).toMatch(/TenancyError: ann-pm isn't archived/);
  await konnect.unarchive({ actor: 'ann' });
  expect((await konnect.sessionInfo(await konnect.openSession('ann-pm', 'product', { team: 'orders' }))).access).toStrictEqual({ level: 'write', layers: ['functional'] });
});

test('an archived agent alone: its session ends, its owner and the team carry on', async () => {
  const { konnect, s } = await world();
  expect(await konnect.archive({ actor: 'ann-pm' })).toStrictEqual({ archived: { actor: 'ann-pm' }, teams: [], agents: [], ended: 1 });
  expect(await konnect.openSessions(Object.values(s))).toStrictEqual(new Set([s.ann, s.bob, s.bot]));
  expect(await rejection(konnect.openSession('ann-pm', 'product', { team: 'orders' }))).toMatch(/ActorError: ann-pm is archived, so it opens no session/);
  expect((await konnect.listActors({ owner: 'ann' }))).toStrictEqual([]);
  expect((await konnect.listActors({ owner: 'ann', archived: true }))).toStrictEqual([{ id: 'ann-pm', name: 'ann-pm', kind: 'agent', owner: 'ann', archived: true }]);
  // A person's archive lives on their account: the database keeps it off a person's actor row.
  expect(await rejection(konnect.db.query(`update actor set archived_at = now() where id = 'ann'`))).toMatch(/actor_archived_is_agent/);
  expect(await rejection(konnect.archive({ actor: 'acme' }))).toMatch(/TenancyError: acme is an organization: name it as organization=acme/);
  expect(await rejection(konnect.archive({ actor: 'nobody' }))).toMatch(/ActorError: no actor nobody/);
  await konnect.unarchive({ actor: 'ann-pm' });
  expect((await konnect.listActors({ owner: 'ann' })).map((a) => a.id)).toStrictEqual(['ann-pm']);
});

test("an archived team's outbox jobs wait, unclaimed, and run once it is unarchived", async () => {
  const { konnect } = await world();
  // A push still owed, as a stopped process leaves it (its work is idempotent).
  await konnect.db.query(`insert into outbox(id, kind, team_id, payload) values ('01JOB0000000000000000000AA', 'push', 'orders', '{}')`);
  await konnect.archive({ team: 'orders' });
  expect(await konnect.drainOutbox()).toBe(0);
  expect((await konnect.db.query(`select attempts from outbox`)).rows).toStrictEqual([{ attempts: 0 }]);
  await konnect.unarchive({ team: 'orders' });
  expect(await konnect.drainOutbox()).toBe(1);
  expect((await konnect.db.query(`select 1 from outbox`)).rows).toStrictEqual([]);
});

test("a person's own team stays live for the others who work in it; only an organization's go with it (D52)", async () => {
  const { konnect, s } = await world();
  await konnect.addActor('carol');
  await konnect.grant('notes', 'carol', 'write');
  const carol = await konnect.openSession('carol', 'product', { team: 'notes' });
  await konnect.endSession(s.bob);
  const bob = await konnect.openSession('bob', 'product', { team: 'notes' });
  expect(await konnect.archive({ actor: 'bob' })).toStrictEqual({ archived: { actor: 'bob' }, teams: [], agents: [], ended: 1 });
  expect(await konnect.openSessions([carol, bob])).toStrictEqual(new Set([carol]));
  expect(await konnect.access('bob', 'notes')).toStrictEqual(NONE);
  expect((await konnect.sessionInfo(carol)).access).toMatchObject({ level: 'write' });
  await konnect.sendChannelMessage(carol, 'general', 'Still here.');
  expect((await konnect.listTeams()).map((k) => k.id)).toStrictEqual(['notes', 'orders']);
  // Bob owns no new team while archived.
  expect(await rejection(konnect.createTeam('notes-2', { owner: 'bob' }))).toMatch(/bob is archived, so it owns no new team/);
});

test('archiving checks and changes under the access lock, and every archive and unarchive is logged, never rewritten', async () => {
  const { konnect } = await world();
  const both = await Promise.allSettled([konnect.archive({ organization: 'acme' }), konnect.archive({ organization: 'acme' })]);
  expect(both.map((r) => r.status).sort()).toStrictEqual(['fulfilled', 'rejected']);
  expect(String((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/organization acme is already archived/);
  await konnect.unarchive({ organization: 'acme' }, { by: 'lee' });
  await konnect.archive({ team: 'notes' });
  expect((await konnect.db.query(`select target_kind, target_id, archived, done_by from archive_event order by id`)).rows).toStrictEqual([
    { target_kind: 'organization', target_id: 'acme', archived: true, done_by: 'admin' },
    { target_kind: 'organization', target_id: 'acme', archived: false, done_by: 'lee' },
    { target_kind: 'team', target_id: 'notes', archived: true, done_by: 'admin' },
  ]);
  expect(await rejection(konnect.db.query(`update archive_event set done_by = 'someone'`))).toMatch(/only ever added to/);
  expect(await rejection(konnect.db.query(`delete from archive_event`))).toMatch(/only ever added to/);
});

test('an ended session in an archived team, or of an archived actor, never reopens', async () => {
  const { konnect, s } = await world();
  await konnect.archive({ actor: 'ann-pm' });
  expect(await rejection(konnect.db.query(`update session set ended_at = null where id = $1`, [sessionKey(s.pm)]))).toMatch(/actor ann-pm is archived/);
  await konnect.archive({ team: 'orders' });
  expect(await rejection(konnect.db.query(`update session set ended_at = null where id = $1`, [sessionKey(s.bob)]))).toMatch(/team orders is archived/);
});

test('every table of team data refuses writes to an archived team: each has the statement-level team_writable triggers', async () => {
  const konnect = await openKonnect();
  // Not the audit log (0024): removing a grant on an archived team is allowed, and is still recorded.
  // Nor a person's layer for a team (0065): it is the person's, not the team's, and goes with their
  // account, which an archived team must not hold back; nothing reads or writes it there meanwhile,
  // since no session is open in an archived team, and erasing the team removes it.
  const layers = ['agent_note', 'agent_note_version', 'agent_profile', 'agent_profile_version'];
  const tables = (await konnect.db.query<{ t: string }>(
    `select table_name as t from information_schema.columns
      where table_schema = 'public' and column_name = 'team_id' and table_name not in ('session', 'outbox', 'audit_event') and not (table_name = any($1)) order by 1`, [layers])).rows.map((r) => r.t);
  const triggers = (await konnect.db.query<{ t: string; name: string; level: string }>(
    `select event_object_table as t, trigger_name as name, action_orientation as level from information_schema.triggers
      where trigger_name like 'team_writable%'`)).rows;
  expect(tables.length).toBeGreaterThanOrEqual(15);
  for (const t of tables) {
    const mine = triggers.filter((x) => x.t === t);
    const want = t === 'team_grant' ? ['team_writable_insert', 'team_writable_update'] : ['team_writable_delete', 'team_writable_insert', 'team_writable_update'];
    expect([t, [...new Set(mine.map((x) => x.name))].sort()]).toStrictEqual([t, want]);
    expect(mine.every((x) => x.level === 'STATEMENT')).toBe(true);
  }
});

test("every table that refuses updates to an archived team lets a deleted account's re-key through only by team_rekeyed, row by row", async () => {
  const konnect = await openKonnect();
  const writable = (await konnect.db.query<{ t: string }>(
    `select distinct event_object_table as t from information_schema.triggers where trigger_name = 'team_writable_update' order by 1`)).rows.map((r) => r.t);
  const rekeyed = (await konnect.db.query<{ t: string; level: string; timing: string }>(
    `select event_object_table as t, action_orientation as level, action_timing as timing from information_schema.triggers
      where trigger_name = 'team_rekeyed' order by 1`)).rows;
  expect(writable.length).toBeGreaterThanOrEqual(15);
  expect(rekeyed.map((r) => r.t)).toStrictEqual(writable);
  expect(rekeyed.every((r) => r.level === 'ROW' && r.timing === 'BEFORE')).toBe(true);
});

test('every column that names an actor with no foreign key has the actor_named trigger, so a write racing a deletion waits for it', async () => {
  const konnect = await openKonnect();
  const columns = (await konnect.db.query<{ tbl: string; col: string }>(`select distinct tbl, col from kj_actor_columns() order by 1, 2`)).rows;
  expect(columns.length).toBeGreaterThan(0);
  const triggers = (await konnect.db.query<{ tbl: string; def: string }>(
    `select c.relname as tbl, pg_get_triggerdef(g.oid) as def from pg_trigger g join pg_class c on c.oid = g.tgrelid
      where g.tgname = 'actor_named' and not g.tgisinternal`)).rows;
  for (const { tbl, col } of columns) {
    const def = triggers.find((x) => x.tbl === tbl)?.def ?? '';
    expect([tbl, col, def]).toStrictEqual([tbl, col, expect.stringMatching(new RegExp(`BEFORE INSERT OR UPDATE OF .*\\b${col}\\b.* ON `))]);
  }
});

test("an outbox job running when its team is archived is released as it was, not counted as an attempt", async () => {
  const { konnect } = await world();
  await konnect.db.query(`insert into outbox(id, kind, team_id, payload, attempts, claim, claimed_until)
                        values ('01JOB0000000000000000000AB', 'push', 'orders', '{}', 9, 'tok', now() + interval '1 minute')`);
  await konnect.archive({ team: 'orders' });
  // The run's writes hit the archive, and its failure is handed back as a run's would be.
  await (konnect as unknown as { fail(job: object, e: unknown): Promise<void> })
    .fail({ token: 'tok', kind: 'push', id: '01JOB0000000000000000000AB' }, new Error('team orders is archived'));
  expect((await konnect.db.query(`select state, attempts, claim, last_error from outbox`)).rows)
    .toStrictEqual([{ state: 'pending', attempts: 8, claim: null, last_error: null }]);
});

test("a later migration may backfill an archived team's rows; nothing else may, not even with the runner's flag set", async () => {
  const { konnect } = await world();
  await konnect.archive({ team: 'orders' });
  const backfill = { version: MIGRATIONS.length + 1, name: 'backfill', sql: `update team_chat set agent_reply_cap = 7 where team_id = 'orders'` };
  expect(await rejection(konnect.db.query(backfill.sql))).toMatch(/team orders is archived/);
  expect(await migrate(konnect.db, { migrations: [...MIGRATIONS, backfill] })).toMatchObject({ applied: [backfill.version] });
  expect((await konnect.db.query(`select agent_reply_cap from team_chat where team_id = 'orders'`)).rows).toStrictEqual([{ agent_reply_cap: 7 }]);
  // The flag counts only on konnect's own login, in the runner's transaction: never as kj_agent or kj_system.
  const as = (role: string) => konnect.db.transaction(async (tx) => {
    await tx.query(`select set_config('kj.migrating', 'on', true)`);
    if (role) await tx.exec(`set local role ${role}`);
    return (await tx.query<{ m: boolean }>(`select kj_migrating() as m`)).rows[0].m;
  });
  expect(await as('')).toBe(true);
  expect(await as('kj_system')).toBe(false);
  expect(await as('kj_agent')).toBe(false);
  expect((await konnect.db.query<{ m: boolean }>(`select kj_migrating() as m`)).rows[0].m).toBe(false);
});
