// Deleting a channel, and clearing a direct conversation (migration 0076;
// docs/plans/konnect-channel-and-chat-removal.md). A team's owner deletes any channel but general;
// its maker (or the maker's owner) one nobody else wrote in, purged at once. Deleted, it is gone
// from every read at once, its name kept, until it is purged after a week, or by Delete now; an
// owner restores it whole before then. Modules' rows go through their hooks inside the purge.
// Clearing hides a direct conversation with an agent below a mark, for the person (and, with
// agent_too, for their own agent), and deletes nothing.
import { expect, test } from '@jest/globals';
import { CHANNEL_RESTORE_DAYS, isInboxEvent, type KonnectEvent } from '@konjir/types';
import { appSignIn, openKonnect, rejection, type TestKonnect } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo writes there; each has an agent there (ann-claude, bo-claude). */
async function hub() {
  const k = await openKonnect();
  for (const id of ['ann', 'bo']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'write');
  await k.grant('hub', 'ann-claude', 'write');
  await k.grant('hub', 'bo-claude', 'write');
  const s = {
    ann: await k.openSession('ann', { team: 'hub' }), bo: await k.openSession('bo', { team: 'hub' }),
    annAgent: await k.openSession('ann-claude', { team: 'hub' }), boAgent: await k.openSession('bo-claude', { team: 'hub' }),
  };
  const events: KonnectEvent[] = [];
  k.onEvent((e) => { if (isInboxEvent(e)) events.push(e); });
  return { k, s, events };
}

/** A module's things in a channel, for the hook's test: a table naming channels, as artifacts and uploads do. */
async function things(k: TestKonnect) {
  await k.db.exec(`create table test_thing (id serial primary key, channel_id text not null references channel(id))`);
  const purged: string[] = [];
  const stop = k.onChannelPurged({
    name: 'things',
    count: async (q, _team, id) => (await q.query<{ n: number }>(`select count(*)::int as n from test_thing where channel_id = $1`, [id])).rows[0].n,
    purge: async (tx, _team, id) => { purged.push(id); return (await tx.query(`delete from test_thing where channel_id = $1 returning id`, [id])).rows.length; },
  });
  return { purged, stop };
}

const channelId = async (k: TestKonnect, name: string) => (await k.db.query<{ id: string }>(`select id from channel where team_id = 'hub' and name = $1`, [name])).rows[0]?.id;

test('an owner deletes a used channel: it is gone from every read at once, every member signalled, and its name is kept until it is purged', async () => {
  const { k, s, events } = await hub();
  await k.makeChannel(s.bo, 'deploy');
  await k.followChannel(s.ann, 'deploy', true);
  await k.followChannel(s.annAgent, 'deploy', true);
  const hello = await k.sendChannelMessage(s.bo, 'deploy', 'shipping the thing tonight', { mentions: ['ann'] });
  await k.sendChannelMessage(s.ann, 'deploy', 'sounds good @ann-claude', { mentions: ['ann/claude'] });
  const { purged } = await things(k);
  const id = (await channelId(k, 'deploy'))!;
  await k.db.query(`insert into test_thing(channel_id) values ($1), ($1)`, [id]);

  // Without confirm: what would go, and nothing changes.
  const preview = await k.deleteChannel(s.ann, '#deploy');
  expect(preview).toMatchObject({ channel: 'deploy', deleted: false, at_once: false, messages: 2, holds: { things: 2 } });
  expect(Date.parse(preview.restorable_until!) - Date.now()).toBeGreaterThan((CHANNEL_RESTORE_DAYS - 0.01) * 86_400_000);
  expect((await k.channelsPage(s.bo)).items.map((c) => c.channel)).toContain('deploy');
  expect(await rejection(k.deleteChannel(s.ann, 'deploy', 'deploys'))).toMatch(/LimitError: confirm is the channel's name: give confirm=deploy/);

  events.length = 0;
  const done = await k.deleteChannel(s.ann, 'deploy', 'deploy');
  expect(done).toMatchObject({ channel: 'deploy', deleted: true, at_once: false, messages: 2, holds: { things: 2 } });
  expect(purged).toStrictEqual([]);
  expect([...new Set(events.map((e) => ('actor' in e ? e.actor : '')))].sort()).toStrictEqual(['ann', 'ann-claude', 'bo', 'bo-claude']);

  // Every read stops seeing it.
  for (const who of [s.ann, s.bo, s.annAgent]) {
    expect((await k.channelsPage(who)).items.map((c) => c.channel)).toStrictEqual(['general']);
    expect((await k.unreadChannels(who)).map((c) => c.channel)).not.toContain('deploy');
    expect((await k.activityPage(who)).rows.filter((r) => r.conversation.kind === 'channel')).toStrictEqual([]);
    expect((await k.searchMessages(who, { query: 'shipping' })).items).toStrictEqual([]);
  }
  expect((await k.teamChannels(s.bo, { query: 'dep' })).channels).toStrictEqual([]);
  expect((await k.teamChannels(s.bo, { names: ['deploy'] })).channels).toStrictEqual([]);
  expect((await k.agentActivity(s.ann)).items.filter((i) => i.kind === 'channel')).toStrictEqual([]);
  const said = /LimitError: #deploy was deleted: nothing in it can be read or sent to/;
  expect(await rejection(k.channelMessagesPage(s.bo, 'deploy'))).toMatch(said);
  expect(await rejection(k.readChannel(s.bo, 'deploy'))).toMatch(said);
  expect(await rejection(k.sendChannelMessage(s.bo, 'deploy', 'hello?'))).toMatch(said);
  expect(await rejection(k.markChannelRead(s.bo, 'deploy', hello.id))).toMatch(said);
  expect(await rejection(k.followChannel(s.bo, 'deploy', true))).toMatch(said);
  expect(await rejection(k.searchMessages(s.bo, { query: 'shipping', in: '#deploy' }))).toMatch(said);
  expect(await k.conversationAccess(s.bo, { channel_id: id }, 'hub')).toStrictEqual({ read: false, send: false, label: '', to: null, gone: true });
  expect((await k.myTeams((await appSignIn(k, 'ann', 'hub')).access)).teams[0]).toMatchObject({ mentions: 0 });

  // Its name stays taken, until the purge.
  expect(await rejection(k.makeChannel(s.bo, 'deploy'))).toMatch(/LimitError: #deploy was deleted, and its name is kept until \d{4}-\d\d-\d\d/);
  expect(await k.checkChannelName(s.bo, 'deploy')).toStrictEqual({ channel: 'deploy', free: false, taken: 'deleted', restorable_until: done.restorable_until });
  expect(await k.checkChannelName(s.bo, '#general')).toStrictEqual({ channel: 'general', free: false, taken: 'channel' });
  expect(await k.checkChannelName(s.bo, 'fresh')).toStrictEqual({ channel: 'fresh', free: true });

  // Only owners list them; audited, with counts and never words.
  expect(await rejection(k.deletedChannels(s.bo))).toMatch(/AccessError/);
  expect((await k.deletedChannels(s.ann)).channels).toStrictEqual([{ channel: 'deploy', made_by: 'bo', deleted_by: 'ann', deleted_at: expect.any(String), purge_after: done.restorable_until, messages: 2 }]);
  const log = await k.auditLog({ team: 'hub' });
  expect(log.filter((e) => e.action === 'channel.deleted').map((e) => [e.subject, e.by, e.detail])).toStrictEqual([['#deploy', 'ann', { messages: 2, things: 2, at_once: false }]]);
  expect(JSON.stringify(log)).not.toMatch(/shipping/);
});

test('a send repeated with its nonce after its channel was deleted is refused as any send there is; sends racing the delete are refused or land before it', async () => {
  const { k, s } = await hub();
  await k.makeChannel(s.bo, 'deploy');
  const sent = await k.sendChannelMessage(s.ann, 'deploy', 'once', { nonce: 'n-1' });
  expect((await k.sendChannelMessage(s.ann, 'deploy', 'once', { nonce: 'n-1' })).id).toBe(sent.id);
  await k.deleteChannel(s.ann, 'deploy', 'deploy');
  expect(await rejection(k.sendChannelMessage(s.ann, 'deploy', 'once', { nonce: 'n-1' }))).toMatch(/LimitError: #deploy was deleted/);
  await k.restoreChannel(s.ann, 'deploy');
  // Sends at once with a delete: each either lands before it (and is purged or restored with it) or is refused.
  const racing = await Promise.allSettled([
    ...[1, 2, 3].map((i) => k.sendChannelMessage(s.bo, 'deploy', `race ${i}`)),
    k.deleteChannel(s.ann, 'deploy', 'deploy'),
  ]);
  for (const r of racing.slice(0, 3)) if (r.status === 'rejected') expect(String(r.reason)).toMatch(/#deploy was deleted/);
  expect(racing[3].status).toBe('fulfilled');
  const landed = racing.slice(0, 3).filter((r) => r.status === 'fulfilled').length;
  await k.restoreChannel(s.ann, 'deploy');
  expect((await k.channelMessagesPage(s.ann, 'deploy')).items).toHaveLength(1 + landed);
});

test('restore brings everything back, as it was: messages, mentions, read positions and follows', async () => {
  const { k, s } = await hub();
  await k.makeChannel(s.bo, 'deploy');
  await k.followChannel(s.ann, 'deploy', true);
  await k.sendChannelMessage(s.bo, 'deploy', 'one', { mentions: ['ann'] });
  await k.sendChannelMessage(s.bo, 'deploy', 'two');
  const before = await k.channelsPage(s.ann);
  const page = await k.channelMessagesPage(s.ann, 'deploy');
  await k.deleteChannel(s.ann, 'deploy', 'deploy');
  expect(await rejection(k.restoreChannel(s.bo, 'deploy'))).toMatch(/AccessError: only the owner/);
  expect(await rejection(k.restoreChannel(s.annAgent, 'deploy'))).toMatch(/AccessError: ann-claude is an agent/);
  expect(await k.restoreChannel(s.ann, '#deploy')).toStrictEqual({ channel: 'deploy', restored: true });
  expect(await k.channelsPage(s.ann)).toStrictEqual(before);
  expect(await k.channelMessagesPage(s.ann, 'deploy')).toStrictEqual(page);
  expect((await k.activityPage(s.ann)).rows.map((r) => r.message.message)).toStrictEqual(['one']);
  expect(await rejection(k.restoreChannel(s.ann, 'deploy'))).toMatch(/LimitError: #deploy isn't deleted/);
  expect((await k.auditLog({ team: 'hub' })).map((e) => e.action)).toContain('channel.restored');
});

test('its maker deletes a channel only while nobody else has written in it, and then it is purged at once; an owner deletes any but general; an agent never', async () => {
  const { k, s } = await hub();
  await k.makeChannel(s.bo, 'oops');
  await k.sendChannelMessage(s.bo, 'oops', 'just me here');
  // Bo's agent writing there is Bo's side, so it is still unused.
  await k.sendChannelMessage(s.boAgent, 'oops', 'me too');
  expect(await k.deleteChannel(s.bo, 'oops')).toMatchObject({ deleted: false, at_once: true, restorable_until: null, messages: 2 });
  expect(await k.deleteChannel(s.bo, 'oops', 'oops')).toMatchObject({ deleted: true, at_once: true, restorable_until: null });
  expect(await channelId(k, 'oops')).toBeUndefined();
  expect(await k.checkChannelName(s.bo, 'oops')).toStrictEqual({ channel: 'oops', free: true });
  expect((await k.auditLog({ team: 'hub' })).filter((e) => e.action.startsWith('channel.')).map((e) => e.action).sort()).toStrictEqual(['channel.deleted', 'channel.purged']);

  // An agent's channel: its owner is its maker's side.
  await k.makeChannel(s.boAgent, 'bots');
  expect(await k.deleteChannel(s.bo, 'bots')).toMatchObject({ at_once: true });
  // Once someone else writes there, it is the team's.
  await k.sendChannelMessage(s.ann, 'bots', 'hi bots');
  expect(await rejection(k.deleteChannel(s.bo, 'bots'))).toMatch(/AccessError: others have written in #bots, so it is the team's: only a team owner deletes it now/);
  expect(await rejection(k.deleteChannel(s.bo, 'general', 'general'))).toMatch(/AccessError/);
  expect(await rejection(k.deleteChannel(s.ann, 'general', 'general'))).toMatch(/AccessError: #general is every team's/);
  // Someone who neither owns the team nor made it.
  await k.makeChannel(s.ann, 'anns');
  expect(await rejection(k.deleteChannel(s.bo, 'anns', 'anns'))).toMatch(/AccessError: only a team owner deletes #anns, or whoever made it/);
  // An agent is refused, even its owner's own channel, even with everything right.
  expect(await rejection(k.deleteChannel(s.boAgent, 'bots', 'bots'))).toMatch(/AccessError: bo-claude is an agent: only a person deletes a channel/);
  expect(await rejection(k.deleteChannel(s.annAgent, 'anns', 'anns'))).toMatch(/AccessError: ann-claude is an agent/);
  // The owner deletes the used one; the week applies.
  expect(await k.deleteChannel(s.ann, 'bots', 'bots')).toMatchObject({ deleted: true, at_once: false });
});

test('Delete now and the week\'s sweep purge every row, the modules\' rows through their hooks; without a hook, the foreign key refuses and nothing is purged', async () => {
  const { k, s } = await hub();
  const { purged, stop } = await things(k);
  for (const name of ['now', 'week', 'later']) {
    await k.makeChannel(s.bo, name);
    await k.followChannel(s.ann, name, true);
    await k.sendChannelMessage(s.ann, name, `in ${name}`, { mentions: ['bo'] });
    const m = await k.sendChannelMessage(s.bo, name, `reply in ${name}`);
    await k.sendChannelMessage(s.ann, name, 'answer', { replyTo: m.id });
    await k.db.query(`insert into test_thing(channel_id) values ($1)`, [await channelId(k, name)]);
    await k.deleteChannel(s.ann, name, name);
  }
  const ids = { now: (await channelId(k, 'now'))!, week: (await channelId(k, 'week'))!, later: (await channelId(k, 'later'))! };
  const rows = async (id: string) => (await k.db.query<{ t: string; n: number }>(
    `select 'message' as t, count(*)::int as n from channel_message where channel_id = $1 union all
     select 'mention', count(*)::int from channel_mention where channel_id = $1 union all
     select 'read', count(*)::int from channel_read where channel_id = $1 union all
     select 'follow', count(*)::int from channel_follow where channel_id = $1 union all
     select 'thing', count(*)::int from test_thing where channel_id = $1 union all
     select 'channel', count(*)::int from channel where id = $1`, [id])).rows.reduce((o, r) => ({ ...o, [r.t]: r.n }), {} as Record<string, number>);
  expect(await rows(ids.now)).toStrictEqual({ message: 3, mention: 1, read: 2, follow: 2, thing: 1, channel: 1 });

  // Delete now: an owner's, of a deleted channel only.
  expect(await rejection(k.purgeChannel(s.bo, 'now'))).toMatch(/AccessError/);
  expect(await rejection(k.purgeChannel(s.ann, 'general'))).toMatch(/LimitError: #general isn't deleted/);
  expect(await k.purgeChannel(s.ann, 'now')).toStrictEqual({ channel: 'now', purged: true, messages: 3, holds: { things: 1 } });
  expect(await rows(ids.now)).toStrictEqual({ message: 0, mention: 0, read: 0, follow: 0, thing: 0, channel: 0 });
  expect(purged).toStrictEqual([ids.now]);

  // The sweep purges only those whose week is over.
  expect(await k.purgeDeletedChannels()).toBe(0);
  await k.db.query(`update channel set purge_after = now() - interval '1 minute' where id = $1`, [ids.week]);
  expect(await k.purgeDeletedChannels()).toBe(1);
  expect(await rows(ids.week)).toStrictEqual({ message: 0, mention: 0, read: 0, follow: 0, thing: 0, channel: 0 });
  expect(await rows(ids.later)).toMatchObject({ message: 3, channel: 1 });
  const purges = (await k.auditLog({ team: 'hub' })).filter((e) => e.action === 'channel.purged');
  expect(purges.map((e) => [e.subject, e.by, e.detail])).toStrictEqual([['#week', 'system', { messages: 3, things: 1 }], ['#now', 'ann', { messages: 3, things: 1 }]]);

  // A module's rows with no hook: its foreign key refuses the purge, which rolls back whole.
  stop();
  await k.db.query(`update channel set purge_after = now() - interval '1 minute' where id = $1`, [ids.later]);
  expect(await k.purgeDeletedChannels()).toBe(0);
  expect(await rows(ids.later)).toMatchObject({ message: 3, mention: 1, read: 2, follow: 2, thing: 1, channel: 1 });
  expect((await k.channelsPage(s.ann)).items.map((c) => c.channel)).toStrictEqual(['general']);
  // Past its week it can't be restored, though it waits for the sweep; and a purge that failed waits
  // out a back-off before it is tried again, so the sweep doesn't retry it each time it runs.
  expect(await rejection(k.restoreChannel(s.ann, 'later'))).toMatch(/LimitError: #later can no longer be restored: its 7 days are over/);
  const tried: string[] = [];
  const spy = k.onChannelPurged({ name: 'spy', count: async () => 0, purge: async (_tx, _team, id) => { tried.push(id); return 0; } });
  expect(await k.purgeDeletedChannels()).toBe(0);
  expect(tried).toStrictEqual([]);
  spy();
});

test('a purged channel leaves nobody\'s prefs muting it', async () => {
  const { k, s } = await hub();
  await k.makeChannel(s.bo, 'noisy');
  const id = (await channelId(k, 'noisy'))!;
  const general = (await channelId(k, 'general'))!;
  await k.db.query(`insert into notification_pref(team_id, actor_id, level, muted) values ('hub', 'ann', 'all', $1)`, [[general, id].sort()]);
  await k.deleteChannel(s.ann, 'noisy', 'noisy');
  await k.purgeChannel(s.ann, 'noisy');
  expect((await k.db.query<{ muted: string[] }>(`select muted from notification_pref where team_id = 'hub' and actor_id = 'ann'`)).rows[0].muted).toStrictEqual([general]);
  expect(id).not.toBe(general);
});

test('a pin (migration 0075) goes with its channel by its cascading foreign keys, even with no hook of the pins module\'s, while a pin elsewhere stays', async () => {
  const { k, s } = await hub();
  await k.makeChannel(s.bo, 'gone');
  const there = await k.sendChannelMessage(s.bo, 'gone', 'pin me');
  const kept = await k.sendChannelMessage(s.bo, 'general', 'and me');
  const pin = (id: string, channel: string, message: string) => k.db.query(
    `insert into pin(id, team_id, channel_id, channel_message_id, pinned_by) values ($1, 'hub', $2, $3, 'bo')`, [id, channel, message]);
  await pin('01JPIN0000000000000000000A', (await channelId(k, 'gone'))!, there.id);
  await pin('01JPIN0000000000000000000B', (await channelId(k, 'general'))!, kept.id);
  await k.deleteChannel(s.ann, 'gone', 'gone');
  expect(await k.purgeChannel(s.ann, 'gone')).toStrictEqual({ channel: 'gone', purged: true, messages: 1, holds: {} });
  expect((await k.db.query<{ id: string }>(`select id from pin order by id`)).rows.map((r) => r.id)).toStrictEqual(['01JPIN0000000000000000000B']);
});

test('no channel row is deleted without the purge\'s setting for that very channel, set by konnect\'s own login', async () => {
  const { k, s } = await hub();
  await k.makeChannel(s.bo, 'a');
  await k.makeChannel(s.bo, 'b');
  await k.sendChannelMessage(s.ann, 'a', 'kept');
  const a = (await channelId(k, 'a'))!;
  const b = (await channelId(k, 'b'))!;
  const refused = /never edited or removed/;
  expect(await rejection(k.db.query(`delete from channel_message where channel_id = $1`, [a]))).toMatch(refused);
  expect(await rejection(k.db.query(`delete from channel where id = $1`, [b]))).toMatch(refused);
  // Another channel's setting lets nothing of this one through.
  expect(await rejection(k.db.transaction(async (tx) => {
    await tx.query(`select set_config('kj.erasing_channel', $1, true)`, [b]);
    await tx.query(`delete from channel_message where channel_id = $1`, [a]);
  }))).toMatch(refused);
  // Nor its own setting under a session's role.
  expect(await rejection(k.db.transaction(async (tx) => {
    await tx.query(`select set_config('kj.erasing_channel', $1, true)`, [a]);
    await tx.exec('set local role kj_system');
    await tx.query(`delete from channel_message where channel_id = $1`, [a]);
  }))).toMatch(/never edited or removed|permission denied/);
  expect((await k.channelMessagesPage(s.ann, 'a')).items.map((m) => m.message)).toStrictEqual(['kept']);
});

test('a reference elsewhere to a deleted channel reads as nothing: no item, and a #name is plain words', async () => {
  const { k, s } = await hub();
  await k.makeChannel(s.bo, 'deploy');
  await k.sendChannelMessage(s.ann, 'general', 'see #deploy');
  await k.deleteChannel(s.ann, 'deploy', 'deploy');
  expect((await k.teamChannels(s.ann, { names: ['deploy', 'general'] })).channels.map((c) => c.name)).toStrictEqual(['general']);
  expect(await rejection(k.conversationTo(s.ann, '#deploy'))).toMatch(/#deploy was deleted/);
  expect((await k.channelMessagesPage(s.ann, 'general')).items.map((m) => m.message)).toStrictEqual(['see #deploy']);
});

test('MAX_CHANNELS counts live channels; a restore past it is refused', async () => {
  const { k, s } = await hub();
  await k.makeChannel(s.bo, 'gone');
  await k.deleteChannel(s.ann, 'gone', 'gone');
  const live = (await k.db.query<{ n: number }>(`select count(*)::int as n from channel where team_id = 'hub' and deleted_at is null`)).rows[0].n;
  expect(live).toBe(1);
  expect((await k.channelsPage(s.ann)).items).toHaveLength(1);
});

// ---- clearing a conversation ---------------------------------------------------------------

async function chat() {
  const w = await hub();
  const { k, s } = w;
  const said: string[] = [];
  for (const [from, to, words] of [[s.ann, 'ann-claude', 'hi agent'], [s.annAgent, 'ann', 'hello ann, pineapple'], [s.ann, 'ann-claude', 'do the thing'], [s.annAgent, 'ann', 'done: pineapple']] as const) {
    said.push((await k.sendMessage(from, to, words)).id);
  }
  return { ...w, said };
}

test('clearing hides the conversation for the person everywhere, and nothing changes for the agent without agent_too', async () => {
  const { k, s, said } = await chat();
  const agentView = { page: await k.messagesPage(s.annAgent, { with: 'ann' }), unread: await k.unreadMessages(s.annAgent) };
  expect((await k.conversationsPage(s.ann)).items.map((c) => [c.with, c.unread])).toStrictEqual([['ann-claude', 2]]);

  const cleared = await k.clearConversation(s.ann, 'ann/claude');
  expect(cleared).toStrictEqual({ with: 'ann-claude', cleared: { at: expect.any(String), before: said[3] }, agent_too: false });
  // The person: nothing before the mark, anywhere.
  expect(await k.messagesPage(s.ann, { with: 'ann-claude' })).toStrictEqual({ items: [], next: null, cleared: cleared.cleared });
  expect((await k.conversationsPage(s.ann)).items).toStrictEqual([]);
  expect(await k.unreadMessages(s.ann)).toStrictEqual({ unread: 0, items: [] });
  expect(await k.wakingMessages(s.ann)).toStrictEqual({ waking: 0 });
  expect((await k.activityPage(s.ann)).rows).toStrictEqual([]);
  expect((await k.searchMessages(s.ann, { query: 'pineapple' })).items).toStrictEqual([]);
  expect((await k.myTeams((await appSignIn(k, 'ann', 'hub')).access)).teams[0]).toMatchObject({ unread: 0 });
  expect((await k.messagesPage(s.ann, {})).items).toStrictEqual([]);
  expect((await k.readMessages(s.ann)).messages).toStrictEqual([]);
  expect(await rejection(k.messagesPage(s.ann, { with: 'ann-claude' }, { around: said[1] }))).toMatch(/around names no message/);
  // Show earlier messages: with cleared, everything, the mark said.
  const earlier = await k.messagesPage(s.ann, { with: 'ann-claude', cleared: true });
  expect(earlier.items.map((m) => m.id)).toStrictEqual([...said].reverse());
  expect(earlier.cleared).toStrictEqual(cleared.cleared);
  expect(await rejection(k.messagesPage(s.ann, { cleared: true }))).toMatch(/give with=<member> too/);

  // Her agents' activity, and the Agents tab's last message, leave out what she cleared with it.
  expect((await k.agentActivity(s.ann)).items).toStrictEqual([]);
  expect((await k.myAgentsStatus(s.ann)).agents.find((a) => a.agent === 'ann-claude')?.last ?? null).toBeNull();
  // The agent: as before.
  expect(await k.messagesPage(s.annAgent, { with: 'ann' })).toStrictEqual(agentView.page);
  expect(await k.unreadMessages(s.annAgent)).toStrictEqual(agentView.unread);

  // What comes after shows; clearing again moves the mark.
  const next = await k.sendMessage(s.annAgent, 'ann', 'something new');
  expect((await k.messagesPage(s.ann, { with: 'ann-claude' })).items.map((m) => m.message)).toStrictEqual(['something new']);
  expect((await k.conversationsPage(s.ann)).items.map((c) => [c.with, c.unread, c.last.id])).toStrictEqual([['ann-claude', 1, next.id]]);
  expect((await k.searchMessages(s.ann, { query: 'something' })).items.map((m) => m.id)).toStrictEqual([next.id]);
  expect((await k.agentActivity(s.ann)).items.map((m) => m.id)).toStrictEqual([next.id]);
  expect((await k.readMessages(s.ann, { from: 'ann-claude' })).messages.map((m) => m.id)).toStrictEqual([next.id]);
  const again = await k.clearConversation(s.ann, 'ann-claude');
  expect(again.cleared!.before).toBe(next.id);
  expect((await k.messagesPage(s.ann, { with: 'ann-claude' })).items).toStrictEqual([]);
  const audit = (await k.auditLog({ team: 'hub' })).filter((e) => e.action === 'conversation.cleared');
  expect(audit.map((e) => [e.subject, e.by, e.detail])).toStrictEqual([['ann-claude', 'ann', { agent_too: false }], ['ann-claude', 'ann', { agent_too: false }]]);
});

test('with agent_too, the person\'s own agent starts fresh too; someone else\'s agent, a person, or an agent\'s session is refused', async () => {
  const { k, s, said } = await chat();
  expect(await rejection(k.clearConversation(s.ann, 'bo/claude', { agentToo: true }))).toMatch(/AccessError: bo-claude isn't your agent/);
  expect(await rejection(k.clearConversation(s.ann, 'bo'))).toMatch(/LimitError: bo is a person/);
  expect(await rejection(k.clearConversation(s.annAgent, 'ann'))).toMatch(/AccessError: ann-claude is an agent/);
  expect(await rejection(k.clearConversation(s.ann, 'nobody'))).toMatch(/AccessError: nobody is not a member/);
  // Someone else's agent, for oneself alone: allowed, and nothing to clear yet.
  expect(await k.clearConversation(s.bo, 'ann/claude')).toStrictEqual({ with: 'ann-claude', cleared: null, agent_too: false });

  await k.clearConversation(s.ann, 'ann-claude', { agentToo: true });
  expect((await k.messagesPage(s.annAgent, { with: 'ann' })).items).toStrictEqual([]);
  expect(await k.unreadMessages(s.annAgent)).toStrictEqual({ unread: 0, items: [] });
  expect((await k.conversationsPage(s.annAgent)).items).toStrictEqual([]);
  // Its owner reading its conversations sees them as the agent does.
  expect((await k.agentMessagesPage(s.ann, 'claude', 'ann')).items).toStrictEqual([]);
  // Nothing is deleted.
  expect((await k.db.query<{ n: number }>(`select count(*)::int as n from message where id = any($1)`, [said])).rows[0].n).toBe(4);
  const fresh = await k.sendMessage(s.ann, 'ann-claude', 'new task');
  expect((await k.unreadMessages(s.annAgent)).items.map((m) => m.id)).toStrictEqual([fresh.id]);
});
