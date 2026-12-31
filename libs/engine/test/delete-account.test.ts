// A person deletes their own account (konjir_delete_my_account, migration 0060; Lee's decision of
// 2026-11-23, "remove me, keep my words"), from konnect's app, in a browser, naming themselves. They leave every
// team, their sign-ins, sessions and push subscriptions end, their agents go, and their identity and
// profile are deleted; a team only they were in is erased. Their id, the GitHub login they signed
// up with, is re-keyed to an opaque one, `deleted-<random>`, on every row that names it, their
// agents' too: what they and their agents sent stays, from that id, shown as from a deleted
// account. The old id, and `<old>-x`, is never handed out again: the same GitHub account signing
// in later is a new person, with nothing of the old one's. Refused while anything would be left
// that someone else is in or nobody could administer, each named with what to do, to anyone but
// the person themselves, and to an agent's or any other sign-in; and nothing changes.
import { createHash, randomBytes } from 'node:crypto';
import { expect, jest, test } from '@jest/globals';
import { ACTOR_ID_COLUMNS, AccountDeletionBlocked, ERASED_WITH_TEAM, retiredNameViolation, sessionKey } from '@konjir/engine';
import { AUDIT_ACTIONS } from '@konjir/types';
import { openKonnect, rejection, testStore, webSignIn, type Store, type TestKonnect } from '@konjir/engine/testing';

const GITHUB = (subject: string, login: string) => ({ provider: 'github', subject, login });
const DELETED = /^deleted-[0-9a-f]{12}$/;
const POSTGRES = !!process.env.KONJIR_TEST_DATABASE_URL;

/**
 * Ann owns `anns`, where Bo writes and Bo's agent too; Bo owns `bos`, which only he and his agent
 * are in. Both signed up with GitHub and are signed in to konnect's app, in a browser, Bo's
 * subscribed to push. They have talked: a DM each way, a channel message each, and one from Bo's agent.
 */
async function world(store: Store = {}) {
  const k = await openKonnect(store);
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']]) expect(await k.signInWith(GITHUB(subject, login))).toStrictEqual({ actor: login, created: true });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('anns', { owner: 'ann' });
  await k.createTeam('bos', { owner: 'bo' });
  await k.grant('anns', 'bo', 'write');
  await k.grant('anns', 'bo-claude', 'write');
  await k.grant('bos', 'bo-claude', 'write');
  const ann = await webSignIn(k, 'ann', 'anns');
  const bo = await webSignIn(k, 'bo', 'anns');
  const agent = await k.openSession('bo-claude', { team: 'anns' });
  await k.registerWebPush(bo.access, { endpoint: 'https://fcm.googleapis.com/fcm/send/bo-browser', keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } });
  const hi = await k.sendMessage(ann.access, 'bo', 'Hi Bo');
  await k.sendMessage(bo.access, 'ann', 'Hi Ann', { replyTo: hi.id });
  await k.sendChannelMessage(ann.access, 'general', 'Standup at ten, @bo', { mentions: ['bo'] });
  await k.sendChannelMessage(bo.access, 'general', 'I will be there');
  await k.sendChannelMessage(agent, 'general', 'Build is green');
  const ended: string[] = [];
  k.onEvent((e) => { if ('session' in e && e.session === 'ended') ended.push(e.id); });
  return { k, ann, bo, agent, ended };
}

/** A person's sign-in from a client of their own machine (a loopback redirect, as konnect's CLI's is), which registers itself. */
async function cliSignIn(k: TestKonnect, person: string, team: string) {
  const redirectUri = 'http://127.0.0.1:9/cb';
  const client = (await k.registerClient({ name: 'konnect', redirectUris: [redirectUri] })).id;
  const verifier = randomBytes(32).toString('base64url');
  const { binding, state } = await k.beginAuthorization({ provider: 'github', clientId: client, redirectUri, codeChallenge: createHash('sha256').update(verifier).digest('base64url'), scope: 'konjir choose:kolab' });
  const { csrf } = await k.identifyAuthorization(binding, state, person);
  const { code } = await k.consentPerson(binding, csrf, { team });
  const t = await k.exchangeCode({ code, clientId: client, redirectUri, codeVerifier: verifier });
  return { access: t.accessToken, refresh: t.refreshToken, client, session: t.session };
}

const count = async (k: TestKonnect, sql: string, params: unknown[] = []) => Number((await k.db.query<{ n: string }>(`select count(*) as n from ${sql}`, params)).rows[0].n);
/** The id a deleted account was re-keyed to: the only deleted account there is. */
const deletedId = async (k: TestKonnect) => (await k.db.query<{ id: string }>(`select id from account where deleted_at is not null`)).rows.map((r) => r.id);
/** The blockers of a refused deletion: kind, name and reason of each. */
const blocked = async (p: Promise<unknown>) => {
  const e = await p.then(() => undefined, (x: unknown) => x);
  expect(e).toBeInstanceOf(AccountDeletionBlocked);
  const { blockers } = e as AccountDeletionBlocked;
  return { blockers: blockers.map((b) => [b.kind, b.name, b.reason]), why: blockers.map((b) => b.why), message: (e as Error).message };
};

/**
 * Every row of every table that still names one of `ids`: a text column equal to it, an array that
 * holds it, a JSON value with it as a string anywhere in it. Message bodies are the words people
 * wrote, kept as written, so they are left out.
 */
async function naming(k: TestKonnect, ids: string[]): Promise<string[]> {
  const cols = (await k.db.query<{ t: string; c: string; type: string }>(
    `select table_name as t, column_name as c, data_type as type from information_schema.columns
      where table_schema = 'public' and data_type in ('text', 'jsonb', 'ARRAY') order by 1, 2`)).rows;
  const out: string[] = [];
  for (const { t, c, type } of cols) {
    if (c === 'body') continue;
    const where = type === 'text' ? `${c} = any($1::text[])`
      : type === 'ARRAY' ? `${c}::text[] && $1::text[]`
      : `exists (select 1 from unnest($1::text[]) v where jsonb_path_exists(${c}, '$.** ? (@ == $v)', jsonb_build_object('v', v)))`;
    const n = await count(k, `${t} where ${where}`, [ids]);
    if (n) out.push(`${t}.${c}: ${n}`);
  }
  return out;
}

test('a person deletes their account: they leave every team, a team only they were in is erased, every sign-in, session and push subscription ends, and their identity and profile go', async () => {
  const { k, ann, bo, agent, ended } = await world();
  // Each has another sign-in too, from a client that registered itself (as konnect's CLI does).
  const boCli = await cliSignIn(k, 'bo', 'anns');
  const annCli = await cliSignIn(k, 'ann', 'anns');
  // A phone konnect's retired app left of each of them: nothing registers one now, but the table is there until a later release drops it.
  for (const p of ['bo', 'ann']) await k.db.query(`insert into push_device(token, actor_id, platform) values ($1, $2, 'ios')`, [`ExponentPushToken[${p}-phone]`, p]);
  expect(await k.deleteOwnAccount(bo.access, 'bo')).toStrictEqual({ deleted: 'bo', left: ['anns'], erased: ['bos'], agents: 1, revoked: 2, ended: 3, devices: 2 });

  // Every session of theirs and their agent's ended, and was told; none answers now.
  expect(ended).toEqual(expect.arrayContaining([bo.session, boCli.session, sessionKey(agent)]));
  expect(await k.sessionOpen(bo.access)).toBe(false);
  expect(await k.sessionOpen(boCli.access)).toBe(false);
  expect(await rejection(k.readMessages(agent))).toMatch(/session/);
  // Each sign-in is revoked and its refresh tokens gone: no refresh renews it.
  for (const s of [bo, boCli]) expect(await rejection(k.refreshGrant({ refreshToken: s.refresh, clientId: s.client }))).toMatch(/invalid_grant|refresh token is unknown|invalid_client/);
  const [gone] = await deletedId(k);
  expect(gone).toMatch(DELETED);
  expect(await count(k, `oauth_grant where person_id = $1 and revoked_at is null`, [gone])).toBe(0);
  expect(await count(k, `oauth_refresh_token t join oauth_grant g on g.id = t.grant_id where g.person_id = $1`, [gone])).toBe(0);
  // The client's registration only Bo used went; Ann's stays, and her sign-ins with it.
  expect(await count(k, `oauth_client where id = $1`, [boCli.client])).toBe(0);
  expect(await count(k, `oauth_client where id = $1`, [annCli.client])).toBe(1);
  expect([await k.sessionOpen(ann.access), await k.sessionOpen(annCli.access)]).toStrictEqual([true, true]);
  // Push subscriptions, grants, the identity: none left. The team only Bo was in is gone.
  expect(await count(k, `web_push_subscription`)).toBe(0);
  expect((await k.db.query(`select actor_id from push_device`)).rows).toStrictEqual([{ actor_id: 'ann' }]);
  expect(await count(k, `team_grant where user_id = $1 or agent_id like $2`, [gone, `${gone}-%`])).toBe(0);
  expect(await count(k, `identity where actor_id = $1 or subject = '22'`, [gone])).toBe(0);
  expect(await count(k, `team where id = 'bos'`)).toBe(0);
  // What is left of Bo is the tombstone, under an id that says nothing of him: archived, deleted,
  // named by that id alone; his agent's the same.
  expect((await k.db.query(`select id, name, archived_at is not null as archived, deleted_at is not null as deleted from account where deleted_at is not null`)).rows)
    .toStrictEqual([{ id: gone, name: gone, archived: true, deleted: true }]);
  expect((await k.db.query(`select id, name, owner_id as owner from actor where id like 'deleted-%' order by id`)).rows)
    .toStrictEqual([{ id: gone, name: gone, owner: null }, { id: `${gone}-1`, name: `${gone}-1`, owner: gone }]);
  expect(await count(k, `actor where id in ('bo', 'bo-claude')`)).toBe(0);
  expect(await count(k, `account where id = 'bo'`)).toBe(0);

  // Ann's team goes on without Bo: not a member, his words still there, from the deleted account's id.
  expect((await k.membersPage(ann.access)).items.map((m) => m.actor)).toStrictEqual(['ann']);
  const general = (await k.channelMessagesPage(ann.access, 'general')).items;
  expect(general.map((m) => [m.from, m.message, m.from_deleted ?? false, m.mentions])).toStrictEqual([
    [`${gone}-1`, 'Build is green', true, []], [gone, 'I will be there', true, []], ['ann', 'Standup at ten, @bo', false, [gone]],
  ]);
  const dms = (await k.messagesPage(ann.access, { with: gone })).items;
  expect(dms.map((m) => [m.from, m.to, m.message, m.from_deleted ?? false, m.to_deleted ?? false]).sort()).toStrictEqual([
    ['ann', gone, 'Hi Bo', false, true], [gone, 'ann', 'Hi Ann', true, false],
  ]);
  const [conversation] = (await k.conversationsPage(ann.access)).items;
  expect([conversation.with, conversation.last.from_deleted]).toStrictEqual([gone, true]);
  // Nobody can message them now, by either id.
  expect(await rejection(k.sendMessage(ann.access, gone, 'Still there?'))).toMatch(/not a member/);
  expect(await rejection(k.sendMessage(ann.access, 'bo', 'Still there?'))).toMatch(/not a member|no member|no actor/);

  // The audit log records the event, with counts, never the person's data; every row of it that
  // named Bo names the new id now.
  const audited = (await k.auditLog({ subject: gone })).find((e) => e.action === 'account.deleted')!;
  expect(audited).toMatchObject({ action: 'account.deleted', team: null, subject: gone, by: gone, detail: { left: 1, erased: 1, agents: 1, revoked: 2, ended: 3, devices: 2 } });
  expect(Object.keys(audited.detail!).sort()).toStrictEqual(['agents', 'devices', 'ended', 'erased', 'left', 'revoked']);
  expect(JSON.stringify(audited)).not.toMatch(/github|"bo"/);
  expect(await k.auditLog({ subject: 'bo' })).toStrictEqual([]);
  // And nothing anywhere names bo or bo-claude.
  expect(await naming(k, ['bo', 'bo-claude'])).toStrictEqual([]);
});

test('the old id is never handed out again, in any case, nor `<old>-x`; the same GitHub account signs up as a new person, with nothing of the old one\'s', async () => {
  const { k, ann, bo } = await world();
  // A person whose name merely starts as Bo's did keeps their own namespace.
  expect((await k.signInWith(GITHUB('33', 'bo-smith'))).actor).toBe('gh_bo-smith');
  await k.addActor('bob', {});
  await k.deleteOwnAccount(bo.access, 'bo');
  const [gone] = await deletedId(k);
  // The same GitHub account, signing in again: a new person, bo_2.
  expect(await k.signInWith(GITHUB('22', 'bo'))).toStrictEqual({ actor: 'bo_2', created: true });
  expect(await k.reachable('bo_2')).toStrictEqual([]);
  expect(await rejection(k.openSession('bo_2', { team: 'anns' }))).toMatch(/access|reach|no grant|team anns/i);
  // Someone else whose GitHub login is now Bo, or bo-claude: never the old ids, nor in their namespace.
  expect((await k.signInWith(GITHUB('99', 'Bo'))).actor).toBe('bo_3');
  expect((await k.signInWith(GITHUB('98', 'BO-claude'))).actor).toBe('gh_bo-claude');
  expect((await k.signInWith(GITHUB('97', 'bo-x'))).actor).toBe('gh_bo-x');
  // Nor anyone a deleted account's id: those are deleted accounts' alone.
  expect((await k.signInWith(GITHUB('96', 'deleted-abc'))).actor).toBe('gh_deleted-abc');
  // Bo's old messages are the deleted account's, not the new person's.
  expect((await k.channelMessagesPage(ann.access, 'general')).items.filter((m) => m.from === gone).map((m) => m.from_deleted)).toStrictEqual([true]);
  expect((await k.channelMessagesPage(ann.access, 'general')).items.filter((m) => m.from.startsWith('bo')).map((m) => m.from)).toStrictEqual([]);

  // Not by an admin, in any case, nor `<old>-x` for anyone; nor a deleted account's id.
  for (const name of ['bo', 'BO', 'bo-claude', 'Bo-Claude', 'bo-x', 'bo-claude-2']) {
    expect([name, await rejection(k.addActor(name))]).toStrictEqual([name, expect.stringMatching(/can't be used|taken|exists/)]);
  }
  expect(await rejection(k.addActor('bo-x', { owner: 'ann' }))).toBe('ActorError: the name bo-x can\'t be used: choose another');
  expect(await rejection(k.addOrganization('bo'))).toBe('TenancyError: the name bo can\'t be used: choose another');
  expect(await rejection(k.addActor('deleted-0123456789ab'))).toMatch(/can't be used/);
  expect(await rejection(k.addActor(`${gone}-2`, { owner: 'ann' }))).toMatch(/can't be used/);
  // A name retired between konnect's check and the insert (a sign-up racing the deletion) is the
  // database's refusal, which konnect tells apart (retiredNameViolation) and answers the same way:
  // the sign-up takes its next name, an admin's add says the name can't be used, never what the
  // database said.
  const e = await k.db.query(`insert into account(id, kind, name, created_by) values ('bo', 'user', 'Bo', 'admin')`).then(() => undefined, (x: unknown) => x);
  expect(retiredNameViolation(e)).toBe(true);
  expect(retiredNameViolation(await k.db.query(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'A', 'admin')`).then(() => undefined, (x: unknown) => x))).toBe(false);
  const raced = k as unknown as { requireFreeName(id: string): Promise<void> };
  const check = raced.requireFreeName;
  raced.requireFreeName = async () => undefined;
  try {
    expect(await k.signInWith(GITHUB('95', 'bo'))).toStrictEqual({ actor: 'bo_4', created: true });
    expect(await rejection(k.addActor('Bo'))).toBe('ActorError: the name Bo can\'t be used: choose another');
    expect(await rejection(k.addActor('bo-y', { owner: 'ann' }))).toBe('ActorError: the name bo-y can\'t be used: choose another');
    expect(await rejection(k.addOrganization('bo'))).toBe('TenancyError: the name bo can\'t be used: choose another');
  } finally {
    raced.requireFreeName = check;
  }
  // A person's agents are theirs: bo_2's are bo_2-*, and gh_bo-smith's gh_bo-smith-*; and bob, not Bo, keeps his.
  expect(await k.addOwnAgent('bo_2', 'claude')).toBe('bo_2-claude');
  expect(await k.addOwnAgent('gh_bo-smith', 'claude')).toBe('gh_bo-smith-claude');
  expect(await k.addOwnAgent('bob', 'claude')).toBe('bob-claude');
  // The database holds to it, whatever writes: the old names, the new ones.
  await expect(k.db.query(`insert into account(id, kind, name, created_by) values ('Bo', 'user', 'Bo', 'admin')`)).rejects.toThrow(/never given to anyone again/);
  await expect(k.db.query(`insert into actor(id, name, kind, owner_id, created_by) values ('bo-y', 'bo-y', 'agent', 'ann', 'admin')`)).rejects.toThrow(/never given to anyone again/);
  await expect(k.db.query(`insert into account(id, kind, name, created_by) values ('deleted-zz', 'organization', 'Z', 'admin')`)).rejects.toThrow(/deleted account's, and no one else's/);
  await expect(k.db.query(`update actor set id = 'deleted-zz' where id = 'ann'`)).rejects.toThrow(/id never changes/);
  // The retired names are kept as one-way digests, not as the names (which anyone who guesses one can still find).
  expect(await count(k, `retired_name`)).toBe(2);
  expect(await count(k, `retired_name where digest in ('bo', 'bo-claude')`)).toBe(0);
  await expect(k.db.query(`delete from retired_name`)).rejects.toThrow(/never removed/);

  // An admin can't bring it back, link it again, or free its name; nor can the database.
  expect(await rejection(k.unarchive({ actor: gone }))).toMatch(/deleted their account, which is for good/);
  expect(await rejection(k.unarchive({ actor: `${gone}-1` }))).toMatch(/deleted their account, which is for good/);
  expect(await rejection(k.linkIdentity(gone, { provider: 'github', subject: '77' }))).toMatch(/deleted their account/);
  await expect(k.db.query(`update account set archived_at = null where id = $1`, [gone])).rejects.toThrow(/a deleted account never changes again/);
  await expect(k.db.query(`update account set deleted_at = null where id = $1`, [gone])).rejects.toThrow(/a deleted account never changes again/);
  await expect(k.db.query(`update account set id = 'bo' where id = $1`, [gone])).rejects.toThrow(/id never changes|never changes again/);
  await expect(k.db.query(`delete from account where id = $1`, [gone])).rejects.toThrow(/a deleted account is kept/);
  await expect(k.db.query(`update actor set name = 'Bo B.' where id = $1`, [gone])).rejects.toThrow(/kept as they are/);
  await expect(k.db.query(`update actor set owner_id = 'ann' where id = $1`, [`${gone}-1`])).rejects.toThrow(/kept as they are/);
  await expect(k.db.query(`update actor set kind = 'person' where id = $1`, [`${gone}-1`])).rejects.toThrow(/kept as they are|actor_owner_check/);
  await expect(k.db.query(`insert into identity(provider, subject, actor_id, login, linked_by) values ('github', '78', $1, 'bo', 'admin')`, [gone])).rejects.toThrow(/deleted their account/);
  await expect(k.db.query(`update account set deleted_at = now() where id = 'ann'`)).rejects.toThrow(/account_deleted_check/);
  // A re-key is konnect's own login's alone, inside a deletion: a message never changes otherwise.
  await expect(k.db.query(`update message set sent_by = 'ann' where sent_by = $1`, [gone])).rejects.toThrow(/never edited or removed/);
});

test('only the person, from their own sign-in to konnect\'s app, naming themselves: never another person, an agent, or any other sign-in, and nothing changes', async () => {
  const { k, ann, bo, agent } = await world();
  const handIssued = await k.openSession('bo', { team: 'anns' });
  expect(await rejection(k.deleteOwnAccount(agent, 'bo'))).toMatch(/AccessError: bo-claude is an agent: only a person deletes their account/);
  expect(await rejection(k.deleteOwnAccount(agent, 'bo-claude'))).toMatch(/AccessError: bo-claude is an agent/);
  expect(await rejection(k.deleteOwnAccount(handIssued, 'bo'))).toMatch(/AccessError: this session is no sign-in through an app: deleting an account is for konnect's own app/);
  // Another client's sign-in, his own though it is (konnect's CLI's, say): only konnect's own app's deletes an account.
  expect(await rejection(k.deleteOwnAccount((await cliSignIn(k, 'bo', 'anns')).access, 'bo'))).toMatch(/AccessError: deleting an account is for konnect's own app only: sign in with konnect/);
  // Another person's sign-in can only ever name its own account.
  expect(await rejection(k.deleteOwnAccount(ann.access, 'bo'))).toMatch(/TenancyError: name the account to delete: type ann/);
  expect(await rejection(k.deleteOwnAccount(bo.access, ''))).toMatch(/name the account to delete: type bo/);
  expect(await rejection(k.deleteOwnAccount(bo.access, undefined as unknown as string))).toMatch(/name the account to delete/);
  // Signed out, its token reaches nothing.
  const other = await webSignIn(k, 'bo', 'anns');
  await k.endSession(other.access);
  expect(await rejection(k.deleteOwnAccount(other.access, 'bo'))).toMatch(/RoleError: no open session/);
  // A Konjir admin is refused until another admin revokes that.
  await k.makeAdmin('bo');
  expect(await rejection(k.deleteOwnAccount(bo.access, 'bo'))).toMatch(/you are a Konjir admin/);
  await k.removeAdmin('bo');
  // Nothing changed through any of it.
  expect(await count(k, `identity where actor_id = 'bo'`)).toBe(1);
  expect(await count(k, `account where id = 'bo' and archived_at is null and deleted_at is null`)).toBe(1);
  expect(await count(k, `retired_name`)).toBe(0);
  expect(await k.sessionOpen(bo.access)).toBe(true);
  expect(await k.sessionOpen(agent)).toBe(true);
});

test('refused while they own a live team someone else is in, or alone own an organization with members: each named with what works, and nothing changes', async () => {
  const { k, ann, bo } = await world();
  await k.createTeam('quiet', { owner: 'ann' });
  // An archived team never blocks, whoever is in it.
  await k.createTeam('old', { owner: 'ann' });
  await k.grant('old', 'bo', 'read');
  await k.archive({ team: 'old' });
  await k.addOrganization('acme');
  await k.addMember('acme', 'ann', 'owner');
  await k.addMember('acme', 'bo', 'member');
  const refused = await blocked(k.deleteOwnAccount(ann.access, 'ann'));
  expect(refused.blockers).toStrictEqual([
    ['team', 'anns', 'members'], ['organization', 'acme', 'organization'],
  ]);
  // What each says to do is what works: archive the team (its owner can, with members in it), or
  // remove its members; an organization's, a Konjir admin.
  expect(refused.why).toStrictEqual([
    'team anns is yours and has 2 other members: archive it (konjir_archive_team), which you can do with them in it, or remove them (konjir_remove_member)',
    'you are the only owner of organization acme, which has 1 other member: ask a Konjir admin to make one of them an owner, or to remove them',
  ]);
  expect(refused.message).toMatch(/^your account can't be deleted yet: team anns is yours .*\. Deal with each first, then delete your account again$/);
  expect(refused.message).not.toMatch(/hand it over/);
  // Nothing changed: not even the team that would have been erased.
  expect(await count(k, `team where id in ('anns', 'quiet', 'old')`)).toBe(3);
  expect(await count(k, `identity where actor_id = 'ann'`)).toBe(1);
  expect(await count(k, `retired_name`)).toBe(0);
  expect(await k.sessionOpen(ann.access)).toBe(true);

  // Bo is a member of acme, not its owner: he deletes his account, and leaves it; and the archived
  // team he was in keeps nothing of him.
  await k.deleteOwnAccount(bo.access, 'bo');
  const [gone] = await deletedId(k);
  expect(await count(k, `org_member where user_id = $1`, [gone])).toBe(0);
  expect(await count(k, `team_grant where team_id = 'old'`)).toBe(0);
  const removed = (await k.auditLog({ subject: gone })).filter((e) => e.action === 'member.removed').map((e) => e.detail);
  expect(removed).toStrictEqual([{ org: 'acme', deleted: true }]);
});

test('whatever else the erase can\'t remove, the person is told nothing changed, never what the database said', async () => {
  const { k, bo } = await world();
  // Something konnect doesn't know of that refers to the team Bo alone is in.
  await k.db.exec(`create table elsewhere (team_id text references team(id)); insert into elsewhere values ('bos')`);
  // The log says which check failed, never the row it failed on (`Key (team_id)=(bos)`).
  const logged: string[] = [];
  const spy = jest.spyOn(console, 'error').mockImplementation((line: unknown) => { logged.push(String(line)); });
  let e: string;
  try { e = await rejection(k.deleteOwnAccount(bo.access, 'bo')); } finally { spy.mockRestore(); }
  expect(e).toBe('TenancyError: your account couldn\'t be deleted: something of yours is still in use. Nothing was changed; try again, or ask a Konjir admin');
  const failed = logged.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === 'delete_failed');
  expect(failed).toStrictEqual([{
    time: expect.any(String), level: 'error', message: 'an account deletion failed in the database, and nothing changed', event: 'delete_failed', target: 'account',
    sqlstate: '23503', constraint: 'elsewhere_team_id_fkey',
  }]);
  expect(await count(k, `account where id = 'bo' and deleted_at is null`)).toBe(1);
  expect(await count(k, `retired_name`)).toBe(0);
  expect(await k.sessionOpen(bo.access)).toBe(true);
});


test('a failure that is the moment\'s, not theirs (a deadlock with another write, say), asks only for another try', async () => {
  const { k, bo } = await world();
  await k.db.exec(`create function test_deadlock() returns trigger language plpgsql as $$ begin raise exception 'deadlock detected' using errcode = '40P01'; end $$;
    create trigger test_deadlock before delete on team for each row execute function test_deadlock()`);
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  let e: string;
  try { e = await rejection(k.deleteOwnAccount(bo.access, 'bo')); } finally { spy.mockRestore(); }
  expect(e).toBe('TenancyError: your account couldn\'t be deleted just now: konnect\'s database was busy. Nothing was changed; try again');
  // Nothing changed: Bo is who he was, and his team is there.
  expect((await k.db.query(`select 1 from team where id = 'bos'`)).rows).toHaveLength(1);
  expect((await k.db.query(`select 1 from account where id = 'bo' and archived_at is null`)).rows).toHaveLength(1);
});

test('an organization they alone own blocks while it has other members, owns live agents, or has a live team anyone else is in; else its teams only they are in go, and it is archived for good', async () => {
  const { k, bo } = await world();
  await k.addOrganization('acme');
  await k.addMember('acme', 'bo', 'owner');
  await k.createTeam('acme-web', { owner: 'acme' });
  await k.grant('acme-web', 'ann', 'read');
  await k.createTeam('acme-docs', { owner: 'acme' });
  // One session of Bo's by hand at a time (one_open_session_per_machine): each ended once used.
  const by = async (team: string, fn: (s: string) => Promise<unknown>) => { const s = await k.openSession('bo', { team }); await fn(s); await k.endSession(s); };
  await k.createTeam('acme-chat', { owner: 'acme' });
  await k.addActor('acme-bot', { owner: 'acme' });
  let refused = await blocked(k.deleteOwnAccount(bo.access, 'bo'));
  expect(refused.blockers).toStrictEqual([['organization', 'acme', 'agents'], ['team', 'acme-web', 'members']]);
  expect(refused.why).toStrictEqual([
    'organization acme, which you alone own, owns 1 live agent: ask a Konjir admin to archive it',
    'team acme-web, of organization acme, which you alone own, has 1 other member: archive it (konjir_archive_team), which you can do with them in it, or remove them (konjir_remove_member)',
  ]);
  // Another member blocks it as a whole: what to do with its teams is for them too.
  await k.addMember('acme', 'ann', 'member');
  refused = await blocked(k.deleteOwnAccount(bo.access, 'bo'));
  expect(refused.blockers).toStrictEqual([['organization', 'acme', 'organization'], ['organization', 'acme', 'agents']]);
  await k.removeMember('acme', 'ann');

  // Dealt with: the agent archived, the team with others archived.
  await k.archive({ actor: 'acme-bot' });
  await by('acme-web', (s) => k.archiveOwnTeam(s, 'acme-web'));
  expect(await k.deleteOwnAccount(bo.access, 'bo')).toMatchObject({ erased: ['bos', 'acme-chat', 'acme-docs'] });
  expect(await count(k, `team where id in ('acme-chat', 'acme-docs')`)).toBe(0);
  // The organization is archived, by the deleted account: nobody can administer it, so it stays so.
  const [gone] = await deletedId(k);
  expect((await k.db.query(`select archived_at is not null as archived from account where id = 'acme'`)).rows).toStrictEqual([{ archived: true }]);
  expect((await k.db.query(`select done_by from archive_event where target_kind = 'organization' and target_id = 'acme'`)).rows).toStrictEqual([{ done_by: gone }]);
  expect(await rejection(k.unarchive({ organization: 'acme' }))).toBe('TenancyError: organization acme was archived when its only owner deleted their account: it stays archived, as no one can administer it');
  // An organization with another owner is only left.
  expect(await count(k, `org_member where org_id = 'acme'`)).toBe(0);
});

test('every row that named them, in live and archived teams alike, names the new id; what archived teams kept of them is scrubbed; nothing dangles', async () => {
  const { k, bo, agent } = await world();
  // Bo holds a lease in Ann's team, and made Ann an admin once.
  await k.claimLease(agent, 'test-db');
  await k.endSession(agent);
  await k.makeAdmin('bo');
  await k.makeAdmin('ann', { by: 'bo' });
  await k.removeAdmin('bo');
  // An archived team of Bo's, with his words and his agent's, an invitation to him, his prefs, and a session that said where he was.
  await k.createTeam('old', { owner: 'bo' });
  await k.grant('old', 'ann', 'read');
  await k.grant('old', 'bo-claude', 'write');
  const boOld = await k.openSession('bo', { team: 'old' });
  await k.sendChannelMessage(boOld, 'general', 'Last one out');
  await k.sendChannelMessage(await k.openSession('bo-claude', { team: 'old' }), 'general', 'Lights off');
  await k.db.query(`insert into team_invitation(id, team_id, provider, subject, login, level, invited_by) values ('ivt_0123456789abcdef', 'old', 'github', '22', 'bo', 'read', 'ann')`);
  await k.db.query(`insert into notification_pref(team_id, actor_id, level) values ('old', 'bo', 'all')`);
  await k.db.query(`update session set place = 'Bo''s MacBook' where actor_id = 'bo'`);
  await k.archive({ team: 'old' });

  await k.deleteOwnAccount(bo.access, 'bo');
  const [gone] = await deletedId(k);
  // Nothing anywhere names bo or bo-claude: not a message, mention, receipt, lease,
  // admin, audit or archive row, live or archived.
  expect(await naming(k, ['bo', 'bo-claude'])).toStrictEqual([]);
  // The rows are there, under the new ids.
  expect((await k.db.query(`select granted_by from konjir_admin where actor_id = 'ann'`)).rows).toStrictEqual([{ granted_by: gone }]);
  expect((await k.db.query(`select owner_id as owner from team where id = 'old'`)).rows).toStrictEqual([{ owner: gone }]);
  expect((await k.db.query(`select sent_by, body from channel_message where team_id = 'old' order by sent_at`)).rows)
    .toStrictEqual([{ sent_by: gone, body: 'Last one out' }, { sent_by: `${gone}-1`, body: 'Lights off' }]);
  // What the archived team kept of Bo himself is gone: the invitation to him, his prefs, where he was.
  expect(await count(k, `team_invitation where team_id = 'old'`)).toBe(0);
  expect(await count(k, `notification_pref where team_id = 'old'`)).toBe(0);
  expect(await count(k, `session where actor_id = any($1::text[]) and (place is not null or (machine_key is not null and machine_key <> 'agent'))`, [[gone, `${gone}-1`]])).toBe(0);
  // Ann's own access there is as it was; the words people wrote stay as they wrote them.
  expect(await count(k, `team_grant where team_id = 'old' and user_id = 'ann'`)).toBe(1);
  expect(await count(k, `channel_message where body = 'Standup at ten, @bo'`)).toBe(1);
  // Every foreign key that names an actor or an account finds it, as the database checks it: a row
  // whose key's columns are all set names a row that is there.
  const fks = (await k.db.query<{ t: string; cols: string[]; ref: string; refs: string[] }>(
    `select f.conrelid::regclass::text as t, f.confrelid::regclass::text as ref,
            array(select a.attname::text from unnest(f.conkey) with ordinality u(n, o) join pg_attribute a on a.attrelid = f.conrelid and a.attnum = u.n order by u.o) as cols,
            array(select a.attname::text from unnest(f.confkey) with ordinality u(n, o) join pg_attribute a on a.attrelid = f.confrelid and a.attnum = u.n order by u.o) as refs
       from pg_constraint f where f.contype = 'f' and f.confrelid in ('actor'::regclass, 'account'::regclass)`)).rows;
  for (const { t, cols, ref, refs } of fks) {
    const dangling = await count(k, `${t} x where ${cols.map((c) => `x.${c} is not null`).join(' and ')}
      and not exists (select 1 from ${ref} r where ${cols.map((c, i) => `r.${refs[i]} = x.${c}`).join(' and ')})`);
    expect([t, cols, dangling]).toStrictEqual([t, cols, 0]);
  }
});

test('nothing names an old id again, even where no foreign key would refuse it; a row that names no actor, about a team called bo say, is written as before', async () => {
  const { k, bo } = await world();
  await k.deleteOwnAccount(bo.access, 'bo');
  for (const sql of [
    `insert into audit_event(action, subject, done_by) values ('policy.set', 'anns', 'bo-claude')`,
    `insert into audit_event(action, subject, done_by) values ('grant.set', 'bo', 'ann')`,
    `update session set ended_by = 'bo' where actor_id = 'ann'`,
  ]) {
    expect([sql, await rejection(k.db.query(sql))]).toStrictEqual([sql, expect.stringMatching(/: bo(-claude)? was a deleted account's, which nothing names again/)]);
  }
  await k.db.query(`insert into audit_event(action, subject, done_by) values ('policy.set', 'bo', 'ann')`);
});

(POSTGRES ? test : test.skip)('on Postgres: a write naming them that is under way as their deletion begins is waited for and re-keyed with the rest; one that starts while it runs waits for it, and is refused', async () => {
  const store = await testStore();
  const { k, bo } = await world(store);
  const pg = (await import('pg')).default;
  const [writer, holder, late] = [0, 1, 2].map(() => new pg.Client({ connectionString: store.databaseUrl }));
  for (const c of [writer, holder, late]) await c.connect();
  const settled = <T>(p: Promise<T>) => { const s = { done: false }; p.then(() => { s.done = true; }, () => { s.done = true; }); return s; };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    // An agent's write under way: it names bo-claude where no foreign key checks it (an audit row's doer).
    await writer.query('begin');
    await writer.query(`insert into audit_event(action, subject, done_by) values ('policy.set', 'anns', 'bo-claude')`);
    // And something that holds the deletion once it has its actors' rows: a retired name being written.
    await holder.query('begin');
    await holder.query(`insert into retired_name(digest) values (kj_name_digest('bo'))`);
    const deleting = k.deleteOwnAccount(bo.access, 'bo');
    const deleted = settled(deleting);
    await wait(500);
    // The deletion waits for the write under way.
    expect(deleted.done).toBe(false);
    await writer.query('commit');
    await wait(500);
    // It now holds their rows, and waits on the retired name: a write that names Bo meanwhile waits for it.
    expect(deleted.done).toBe(false);
    const lateWrite = late.query(`insert into audit_event(action, subject, done_by) values ('policy.set', 'anns', 'bo')`);
    const wrote = settled(lateWrite);
    await wait(500);
    expect(wrote.done).toBe(false);
    await holder.query('rollback');
    await deleting;
    const [gone] = await deletedId(k);
    // The write that was under way is re-keyed; the one that waited is refused.
    expect((await k.db.query(`select done_by from audit_event where action = 'policy.set' and subject = 'anns'`)).rows).toStrictEqual([{ done_by: `${gone}-1` }]);
    expect(await rejection(lateWrite)).toMatch(/audit_event.done_by: bo was a deleted account's/);
  } finally {
    for (const c of [writer, holder, late]) await c.end();
  }
}, 60_000);

/** Foreign keys to an actor or an account that don't carry a change of its id: each holds a generated kind beside the id, which its other key carries. */
const KEYS_THAT_STAY = [
  'actor.actor_person_is_user',
  'org_member.org_member_org_id_org_kind_fkey', 'org_member.org_member_user_id_user_kind_fkey',
  'org_team.org_team_org_id_org_kind_fkey', 'org_team_member.org_team_member_user_id_user_kind_fkey',
  'team_grant.team_grant_agent_id_agent_kind_fkey', 'team_grant.team_grant_user_id_user_kind_fkey',
];

test('who last wrote a team\'s guidance deletes their account: in a team since archived and in an organization\'s, the row follows their new id (docs/plans/konnect-control-board.md, step 5)', async () => {
  const k = await openKonnect();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']] as const) await k.signInWith({ provider: 'github', subject, login });
  await k.addOrganization('acme');
  await k.addMember('acme', 'ann', 'owner');
  await k.addMember('acme', 'bo', 'owner');
  await k.createTeam('web', { owner: 'acme' });
  await k.createTeam('old', { owner: 'ann' });
  await k.grant('old', 'bo', 'read');
  await k.createTeam('quiet', { owner: 'ann' });
  const ann = await webSignIn(k, 'ann', 'quiet');
  await k.setTeamGuidance(await k.openSession('ann', { team: 'old' }), 'Old.');
  await k.archive({ team: 'old' });
  await k.setTeamGuidance(await k.openSession('ann', { team: 'web' }), 'Web.');
  await k.deleteOwnAccount(ann.access, 'ann');
  const rows = (await k.db.query<{ team_id: string; guidance: string; guidance_set_by: string }>(`select team_id, guidance, guidance_set_by from team_chat where guidance_version > 0 order by 1`)).rows;
  expect(rows.map((r) => [r.team_id, r.guidance])).toStrictEqual([['old', 'Old.'], ['web', 'Web.']]);
  for (const r of rows) expect(r.guidance_set_by).toMatch(/^deleted-/);
  // The other owner still reads it, and writes over it.
  const bo = await k.openSession('bo', { team: 'web' });
  expect((await k.readAgentConfig(bo)).guidance).toMatchObject({ text: 'Web.', version: 1 });
  await k.setTeamGuidance(bo, 'Web, by Bo.', 1);
  expect((await k.readAgentConfig(bo)).guidance).toMatchObject({ text: 'Web, by Bo.', version: 2, set_by: 'bo' });
});

test('every column that names an actor is carried by a foreign key or re-keyed by konnect, and every reference to a team is erased with it', async () => {
  const k = await openKonnect();
  // Each foreign key to an actor or an account carries a change of its id (deleting an account
  // re-keys its actor), but those that hold a generated kind beside it.
  const stuck = (await k.db.query<{ fk: string }>(
    `select replace(conrelid::regclass::text, '"', '') || '.' || conname as fk from pg_constraint
      where contype = 'f' and confrelid in ('actor'::regclass, 'account'::regclass) and confupdtype <> 'c' order by 1`)).rows.map((r) => r.fk);
  expect(stuck).toStrictEqual(KEYS_THAT_STAY);
  const fk = new Set((await k.db.query<{ col: string }>(
    `select replace(f.conrelid::regclass::text, '"', '') || '.' || a.attname as col from pg_constraint f
       join pg_attribute a on a.attrelid = f.conrelid and a.attnum = any(f.conkey)
      where f.contype = 'f' and f.confrelid in ('actor'::regclass, 'account'::regclass) and a.attgenerated = ''`)).rows.map((r) => r.col));
  // ACTOR_ID_COLUMNS, each column whole, or a JSON column's key (only that key of it names an actor).
  const rekeyed = new Set(ACTOR_ID_COLUMNS.map((c) => `${c.table}.${c.column}`));
  // Columns that might name an actor but don't, each reviewed, with what it holds instead.
  const NOT_ACTORS = new Map([
    ['identity.subject', 'an identity provider\'s id for a person, never an actor\'s'],
    ['team_invitation.subject', 'an identity provider\'s id for a person; the deletion removes those of the person'],
    ['outbox.claimed_by', 'a server process'],
    ['outbox.payload', 'a push job\'s message, or the agent it is about (said, question): deleted with the agent\'s owner, and gone within minutes anyway'],
    ['rate_event.owner_id', 'a deleted account\'s rate events are deleted with it'],
    ['team_host.agents', 'a host\'s agents\' labels, not their ids'],
    ['team_host.running', 'labels of the agents a host runs, not their ids'],
    ['notification_pref.agents', 'keyed by the person\'s own agents\' names, in their own prefs, deleted with the person'],
    ['notification_pref.agents_stuck_pushed', 'keyed by the person\'s own agents\' names, in their own prefs, deleted with the person'],
    ['notification_pref.muted', 'channel ids'],
    ['agent_profile.directed_by', 'labels of the person\'s own agents, not their ids, in their own profile, deleted with the person'],
    ['agent_profile.wake_on', 'channel names'],
    ['agent_profile.permissions', 'a level'],
    ['agent_profile.mcp', 'MCP servers: names, commands, URLs and the names of secrets, never an actor'],
    ['agent_profile.models', 'a model\'s name for each harness'],
    ['agent_profile.schedules', 'times and words, and who said each last fired (last_run_by): the person or an agent of theirs, in the person\'s own profile, deleted with the person'],
    ['agent_profile_version.content', 'what a profile held: words, labels, channel names and a level; deleted with the person'],
    ['agent_profile_version.owner', 'its profile\'s owner, carried by its foreign key to agent_profile; deleted with the person'],
    ['agent_note_version.owner', 'its note\'s owner, carried by its foreign key to agent_note; deleted with the person'],
    ['oauth_setup.agents', 'a setup\'s agents, deleted with the person (oauth_setup.person_id)'],
    ['oauth_setup.grants', 'a setup\'s grants, deleted with the person (oauth_setup.person_id)'],
    ['oauth_client.redirect_uris', 'URIs'],
    ['installation_setting.value', 'an installation setting\'s value (0073): numbers, kinds of artifact and URLs, never an actor'],
  ]);
  // Every column whose name reads as an actor's, and every array and JSON column, whatever its
  // name: each is a foreign key's, re-keyed by konnect (ACTOR_ID_COLUMNS), or reviewed above.
  const actorish = (await k.db.query<{ col: string; type: string }>(
    `select table_name || '.' || column_name as col, data_type as type from information_schema.columns
      where table_schema = 'public' and is_generated <> 'ALWAYS'
        and (data_type in ('ARRAY', 'json', 'jsonb')
             or (data_type = 'text' and (column_name ~ '(_by$|^by$|sender|members?|holder|owner|agents?|actor|person|user|assignee|reviewer)'
                                         or column_name in ('subject', 'sent_to', 'target_id', 'running'))))
      order by 1`)).rows;
  expect(actorish.filter((c) => !fk.has(c.col) && !rekeyed.has(c.col) && !NOT_ACTORS.has(c.col)).map((c) => c.col)).toStrictEqual([]);
  // ACTOR_ID_COLUMNS names real columns with no foreign key of their own, a key only in a JSON one;
  // nothing reviewed as not an actor's is in it.
  for (const c of ACTOR_ID_COLUMNS) {
    const col = `${c.table}.${c.column}`;
    const type = actorish.find((x) => x.col === col)?.type;
    expect([col, c.key, type, fk.has(col), NOT_ACTORS.has(col)]).toStrictEqual([col, c.key, c.key ? 'jsonb' : 'text', false, false]);
  }
  // Migration 0060's own list is the same (kj_actor_columns), and so is which rows of a column name an actor (kj_names_actor).
  const listed = (rows: { tbl: string; col: string; key: string | null }[]) => rows.map((r) => `${r.tbl}.${r.col}${r.key ? `.${r.key}` : ''}`).sort();
  expect(listed((await k.db.query<{ tbl: string; col: string; key: string | null }>(`select tbl, col, key from kj_actor_columns()`)).rows))
    .toStrictEqual(listed(ACTOR_ID_COLUMNS.map((c) => ({ tbl: c.table, col: c.column, key: c.key ?? null }))));
  for (const c of ACTOR_ID_COLUMNS.filter((x) => x.where)) {
    for (const action of AUDIT_ACTIONS) {
      for (const kind of ['actor', 'team', 'organization']) {
        const r = (await k.db.query<{ engine: boolean; db: boolean }>(
          `select (select ${c.where} from (select $1::text as action, $2::text as target_kind) x) as engine,
                  kj_names_actor($3, $4, jsonb_build_object('action', $1::text, 'target_kind', $2::text)) as db`, [action, kind, c.table, c.column])).rows[0];
        expect([c.table, c.column, action, kind, r.engine]).toStrictEqual([c.table, c.column, action, kind, r.db]);
      }
    }
  }

  const toTeam = (await k.db.query<{ col: string }>(
    `select replace(f.conrelid::regclass::text, '"', '') || '.' || a.attname as col from pg_constraint f
       join pg_attribute a on a.attrelid = f.conrelid and a.attnum = any(f.conkey)
      where f.contype = 'f' and f.confrelid = 'team'::regclass order by 1`)).rows.map((r) => r.col);
  const known = new Set([...ERASED_WITH_TEAM.map((t) => `${t}.team_id`), 'team_grant.team_id', 'oauth_code.team', 'session.team_id']);
  expect(toTeam.filter((c) => !known.has(c))).toStrictEqual([]);
});
