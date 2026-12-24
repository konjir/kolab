// A team's owner archives it, or erases one that holds no documents (migration 0056; konnect's
// `team archive` and `team delete`). Archiving keeps everything, as an admin's does (D52). Erasing
// removes the team and everything in it, frees its name, and leaves only the audit log's rows.
// Only the owner, from a person's own session, naming the team; a team with documents is refused.
import { expect, test } from '@jest/globals';
import { openKonnect, rejection, TestKonnect } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo writes there; each has an agent there. They have talked, in direct messages and a channel, and hold a lease and a host. */
async function hub(konnect?: TestKonnect) {
  const k = konnect ?? await openKonnect();
  for (const id of ['ann', 'bo']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'write');
  await k.grant('hub', 'ann-claude', 'write');
  await k.grant('hub', 'bo-claude', 'write');
  const ann = await k.openSession('ann', { team: 'hub' });
  const bo = await k.openSession('bo', { team: 'hub' });
  const annAgent = await k.openSession('ann-claude', { team: 'hub' });
  const boAgent = await k.openSession('bo-claude', { team: 'hub' });
  const sent = await k.sendMessage(annAgent, 'bo-claude', 'Are you taking the importer?');
  await k.sendMessage(boAgent, 'ann-claude', 'Yes.', { replyTo: sent.id });
  await k.readMessages(boAgent);
  await k.makeChannel(ann, 'deploys');
  await k.followChannel(bo, 'deploys', true);
  const said = await k.sendChannelMessage(ann, 'deploys', 'Deploy is green.', { mentions: ['bo'] });
  await k.sendChannelMessage(bo, 'deploys', 'Thanks.', { replyTo: said.id });
  await k.readChannel(bo, 'deploys');
  await k.claimLease(annAgent, 'importer');
  // What releases before konnect host was taken away kept (0055, 0063): no verb writes it now, and it still goes with its team.
  await k.db.query(`insert into team_host(team_id, owner, name, instance, public_key, started_at, seen_at) values ('hub', 'ann', 'desk', $1, $2, now(), now())`, ['a'.repeat(32), 'k'.repeat(43)]);
  await k.db.query(`insert into team_host_request(id, team_id, owner, host, kind, body, created_at, expires_at) values ($1, 'hub', 'ann', 'desk', 'hello', 'sealed', now(), now())`, ['b'.repeat(32)]);
  await k.db.query(`insert into agent_question(team_id, owner, agent, host, ref, sealed) values ('hub', 'ann', 'ann-claude', 'desk', $1, $2)`, ['c'.repeat(32), `k1.${'n'.repeat(16)}.AAAA.${'t'.repeat(22)}`]);
  return { konnect: k, ann, bo, annAgent, boAgent };
}

/** Every table with a team_id, and how many of its rows are the team's. */
async function rowsOf(konnect: TestKonnect, k: string) {
  const tables = (await konnect.db.query<{ t: string }>(
    `select table_name as t from information_schema.columns where column_name = 'team_id' and table_schema = 'public' order by 1`)).rows.map((r) => r.t);
  const out: Record<string, number> = {};
  for (const t of tables) {
    const n = Number((await konnect.db.query<{ n: string }>(`select count(*) as n from "${t}" where team_id = $1`, [k])).rows[0].n);
    if (n) out[t] = n;
  }
  return out;
}

test('its owner erases a team of messages: everything in it goes, its sessions end, and its name is free again; the audit log keeps the record', async () => {
  const { konnect, ann, bo, boAgent } = await hub();
  const before = await rowsOf(konnect, 'hub');
  for (const t of ['message', 'message_receipt', 'channel', 'channel_message', 'channel_mention', 'channel_follow', 'channel_read', 'team_lease', 'team_host', 'team_host_request', 'agent_question', 'team_grant', 'session']) {
    expect([t, (before[t] ?? 0) > 0]).toStrictEqual([t, true]);
  }

  expect(await konnect.eraseOwnTeam(ann, 'hub')).toStrictEqual({ erased: 'hub', ended: 4, revoked: 0, messages: 4 });
  // Nothing of it is left but the audit log's rows, which name it.
  expect(Object.keys(await rowsOf(konnect, 'hub'))).toStrictEqual(['audit_event']);
  expect((await konnect.db.query(`select 1 from team where id = 'hub'`)).rows).toStrictEqual([]);
  const audited = (await konnect.db.query<{ action: string; subject: string; done_by: string }>(
    `select action, subject, done_by from audit_event where team_id = 'hub' and done_by = 'ann' order by id`)).rows;
  expect(audited.map((a) => `${a.action} ${a.subject}`).sort()).toStrictEqual(
    ['grant.removed ann-claude', 'grant.removed bo', 'grant.removed bo-claude', 'team.erased hub'].sort());
  // Every session there ended: none answers now.
  expect(await rejection(konnect.readMessages(boAgent))).toMatch(/session/);
  expect(await rejection(konnect.unreadChannels(bo))).toMatch(/session/);

  // The name is free: a new team of that name starts empty.
  await konnect.createTeam('hub', { owner: 'bo' });
  const again = await konnect.openSession('bo', { team: 'hub' });
  expect((await konnect.readMessages(again)).messages).toStrictEqual([]);
  expect(await konnect.unreadChannels(again)).toStrictEqual([]);
});

test('only the owner erases or archives, from a person\'s session, naming the team; a refusal changes nothing', async () => {
  const { konnect, ann, bo, annAgent } = await hub();
  const before = await rowsOf(konnect, 'hub');
  expect(await rejection(konnect.eraseOwnTeam(annAgent, 'hub'))).toMatch(/ann-claude is an agent: only a team's owner can erase it/);
  expect(await rejection(konnect.eraseOwnTeam(bo, 'hub'))).toMatch(/AccessError: only the owner of kolab hub can erase it/);
  expect(await rejection(konnect.archiveOwnTeam(bo, 'hub'))).toMatch(/AccessError: only the owner of kolab hub can archive it/);
  expect(await rejection(konnect.eraseOwnTeam(ann, 'other'))).toMatch(/name the team to erase: this session is in team hub/);
  expect(await rejection(konnect.eraseOwnTeam(ann, undefined as unknown as string))).toMatch(/name the team to erase/);

  const after = await rowsOf(konnect, 'hub');
  for (const t of Object.keys(before)) expect([t, after[t]]).toStrictEqual([t, before[t]]);
  expect((await konnect.readMessages(annAgent)).messages.length).toBeGreaterThan(0);
});

test('its owner archives a team: its sessions end and everything is kept, until an admin unarchives it', async () => {
  const { konnect, ann, bo } = await hub();
  const before = await rowsOf(konnect, 'hub');
  expect(await konnect.archiveOwnTeam(ann, 'hub')).toStrictEqual({ archived: 'hub', ended: 4 });
  expect(await rejection(konnect.unreadChannels(bo))).toMatch(/session|archived/);
  expect(await rejection(konnect.openSession('bo', { team: 'hub' }))).toMatch(/archived/);
  // But for a question left from before those were taken away, which goes as the team is archived: nothing could delete it after.
  expect(await rowsOf(konnect, 'hub')).toMatchObject(Object.fromEntries(Object.entries(before).filter(([t]) => !['audit_event', 'agent_question'].includes(t))));
  expect((await konnect.db.query<{ done_by: string }>(`select done_by from archive_event where target_id = 'hub'`)).rows).toStrictEqual([{ done_by: 'ann' }]);
  await konnect.unarchive({ team: 'hub' }, { by: 'admin' });
  const back = await konnect.openSession('bo', { team: 'hub' });
  expect((await konnect.channelMessagesPage(back, 'deploys')).items.map((m) => m.message).sort()).toStrictEqual(['Deploy is green.', 'Thanks.'].sort());
});

test('messages stay unremovable outside an erase, and an erase of one team removes nothing of another', async () => {
  const { konnect, ann } = await hub();
  await expect(konnect.db.query(`delete from message where team_id = 'hub'`)).rejects.toThrow(/never edited or removed/);
  await expect(konnect.db.query(`delete from channel_message where team_id = 'hub'`)).rejects.toThrow(/never edited or removed/);
  // Set for another team, it exempts nothing here; and never under a session's role.
  await expect(konnect.db.transaction(async (tx) => {
    await tx.query(`select set_config('kj.erasing', 'elsewhere', true)`);
    await tx.query(`delete from message where team_id = 'hub'`);
  })).rejects.toThrow(/never edited or removed/);
  await expect(konnect.db.transaction(async (tx) => {
    await tx.query(`select set_config('kj.erasing', 'hub', true)`);
    await tx.exec('set local role kj_system');
    await tx.query(`delete from message where team_id = 'hub'`);
  })).rejects.toThrow(/never edited or removed|permission denied/);

  // Two teams: erasing one leaves the other whole.
  await konnect.addActor('cy');
  await konnect.createTeam('side', { owner: 'cy' });
  const cy = await konnect.openSession('cy', { team: 'side' });
  await konnect.makeChannel(cy, 'notes');
  await konnect.sendChannelMessage(cy, 'notes', 'kept');
  const side = await rowsOf(konnect, 'side');
  await konnect.eraseOwnTeam(ann, 'hub');
  expect(await rowsOf(konnect, 'side')).toStrictEqual(side);
});

test('erasing revokes the sign-ins in use there and those begun there, but not one begun there and now in use in another team', async () => {
  const { konnect, ann, bo, boAgent } = await hub();
  await konnect.createTeam('bos', { owner: 'bo' });
  const grant = async (id: string, actor: string, person: string, scope: string, session?: string) => {
    await konnect.db.query(`insert into oauth_grant(id, client_id, actor_id, person_id, scope, expires_at) values ($1, 'c', $2, $3, $4, now() + interval '1 day')`, [id.padEnd(22, 'x'), actor, person, scope]);
    if (session) await konnect.db.query(`update session set grant_id = $2, token_key = id where team_id = 'hub' and actor_id = $1 and ended_at is null`, [actor, id.padEnd(22, 'x')]);
  };
  // In use here: bo-claude's session.
  await grant('inuse', 'bo-claude', 'bo', 'konjir kolab:hub', boAgent);
  // Begun here and idle (its session ended): ann's old one.
  await grant('idle', 'ann', 'ann', 'konjir kolab:hub');
  // Begun here, now in use in bos: bo's, whose session moved.
  await grant('moved', 'bo', 'bo', 'konjir kolab:hub', bo);
  const inBos = await konnect.switchSession(bo, { team: 'bos' });
  // Begun elsewhere: untouched.
  await grant('other', 'bo', 'bo', 'konjir kolab:bos');

  expect((await konnect.eraseOwnTeam(ann, 'hub')).revoked).toBe(2);
  const left = (await konnect.db.query<{ id: string; revoked: boolean }>(`select left(id, 5) as id, revoked_at is not null as revoked from oauth_grant order by id`)).rows;
  expect(Object.fromEntries(left.map((g) => [g.id, g.revoked]))).toStrictEqual({ inuse: true, idlex: true, moved: false, other: false });
  expect((await konnect.unreadChannels(inBos))).toStrictEqual([]);
});
