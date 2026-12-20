// The pins module over the engine's own messages (a host made as the server's is, from the engine's
// verbs), so a pin points at a real message, the team's triggers and a deleted account's re-key run
// as they do in production; the host's signals and the audit log are watched. The database is a real
// one, at the newest migration (PGlite, or Postgres with KONJIR_TEST_DATABASE_URL).
import { expect, test } from '@jest/globals';
import { Settings, type Konnect } from '@konjir/engine';
import { appSignIn, openKonnect } from '@konjir/engine/testing';
import { LABEL_MAX, PinError, Pins, definePinSettings, labelOf, versionOf, type ConversationRef, type PinHost, type PinnedMessage } from '../src/index.js';

const DAY = 86_400_000;

function hostOf(konnect: Konnect) {
  const signals: string[] = [];
  const host: PinHost = {
    whoIs: (t) => konnect.whoIs(t),
    conversationTo: (t, to) => konnect.conversationTo(t, to),
    conversationAccess: (t, c, team) => konnect.conversationAccess(t, c, team),
    messagesIn: async (t, ids) => {
      const got = await konnect.messagesById(t, ids);
      return new Map([...got].map(([id, m]) => [id, { conversation: m.conversation, message: m.message as PinnedMessage }]));
    },
    audit: (e) => konnect.recordAudit(e.actor, e.action, { team: e.team, subject: e.subject, detail: e.detail }),
    signal: async (t, c: ConversationRef) => {
      signals.push('channel_id' in c ? `channel ${c.channel_id}` : `dm ${c.dm.join(' ')}`);
      await konnect.signalConversation(t, c);
    },
  };
  return { host, signals };
}

/**
 * Team hub, owned by ann, with bo, cy and ann's agent ann-rev; team other, zed's. Each a session
 * in its team, by name; ann and bo signed in as people are (appSignIn), so bo can delete his account.
 */
async function setUp(o: { now?: () => number } = {}) {
  const konnect = await openKonnect();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']] as const) await konnect.signInWith({ provider: 'github', subject, login });
  for (const id of ['cy', 'zed']) await konnect.addActor(id);
  await konnect.addActor('ann-rev', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.createTeam('other', { owner: 'zed' });
  for (const id of ['bo', 'cy', 'ann-rev']) await konnect.grant('hub', id, 'write');
  const settings = new Settings(konnect.db);
  const keys = definePinSettings(settings);
  const { host, signals } = hostOf(konnect);
  const pins = new Pins({ db: konnect.db, host, settings: { registry: settings, keys }, now: o.now });
  const ann = (await appSignIn(konnect, 'ann', 'hub')).access;
  const bo = (await appSignIn(konnect, 'bo', 'hub')).access;
  const s = {
    ann, bo,
    cy: await konnect.openSession('cy', { team: 'hub' }),
    rev: await konnect.openSession('ann-rev', { team: 'hub' }),
    zed: await konnect.openSession('zed', { team: 'other' }),
  };
  const audit = async () => (await konnect.db.query<{ action: string; subject: string; done_by: string }>(`select action, subject, done_by from audit_event where action like 'pin.%' order by id`)).rows.map((r) => `${r.done_by} ${r.action} ${r.subject}`);
  return { konnect, pins, signals, s, audit, settings, keys };
}

const said = (konnect: Konnect, token: string, channel: string, words: string) => konnect.sendChannelMessage(token, channel, words).then((m) => m.id);

test('a message is pinned with a label, listed with its message for whoever reads the conversation, relabelled and unpinned by anyone who can send there', async () => {
  const { konnect, pins, signals, s, audit } = await setUp();
  const runbook = await said(konnect, s.bo, 'general', 'ok here is the thing: deploy with make ship');
  const freeze = await said(konnect, s.cy, 'general', 'freeze until Friday');

  const pinned = await pins.pin(s.ann, { message: runbook, label: '  Deploy\nrunbook ' });
  expect(pinned).toMatchObject({ team: 'hub', conversation: '#general', message_id: runbook, label: 'Deploy runbook', pinned_by: 'ann', changed_by: null });
  expect(pinned).not.toHaveProperty('until');
  expect(pinned.message).toMatchObject({ id: runbook, from: 'bo', message: 'ok here is the thing: deploy with make ship', channel: 'general' });
  // An agent pins too.
  const second = await pins.pin(s.rev, { message: freeze, to: '#general' });
  expect(second.pinned_by).toBe('ann-rev');

  // Newest pin first, for anyone who reads #general: an agent too.
  const listed = await pins.list(s.cy, { to: '#general' });
  expect(listed).toMatchObject({ team: 'hub', conversation: '#general', to: '#general', can_pin: true, max: 50 });
  expect(listed.pins.map((p) => [p.message_id, p.label, p.pinned_by])).toStrictEqual([[freeze, null, 'ann-rev'], [runbook, 'Deploy runbook', 'ann']]);
  expect((await pins.list(s.rev, { to: '#general' })).pins).toHaveLength(2);

  // Relabelled by someone else; what is left out stays.
  const v1 = listed.version;
  const relabelled = await pins.change(s.cy, { message: runbook, label: 'How we deploy' });
  expect(relabelled).toMatchObject({ label: 'How we deploy', changed_by: 'cy', pinned_by: 'ann' });
  const v2 = (await pins.list(s.ann, { to: '#general' })).version;
  expect(v2).not.toBe(v1);
  // A label given; without one, a change is refused: a label is all a pin changes.
  expect(await pins.change(s.bo, { message: freeze, label: 'Freeze' })).toMatchObject({ label: 'Freeze' });
  await expect(pins.change(s.bo, { message: freeze })).rejects.toMatchObject({ why: 'limit', message: expect.stringMatching(/give label/) });

  // Unpinned by bo, who pinned neither: the message stays.
  expect(await pins.unpin(s.bo, { message: runbook })).toStrictEqual({ unpinned: runbook, conversation: '#general', label: 'How we deploy', pinned_by: 'ann' });
  expect((await pins.list(s.ann, { to: '#general' })).pins.map((p) => p.message_id)).toStrictEqual([freeze]);
  expect((await konnect.channelMessagesPage(s.ann, 'general')).items.some((m) => m.id === runbook)).toBe(true);
  await expect(pins.unpin(s.bo, { message: runbook })).rejects.toMatchObject({ why: 'missing' });

  expect(await audit()).toStrictEqual([
    `ann pin.added ${runbook}`, `ann-rev pin.added ${freeze}`, `cy pin.changed ${runbook}`, `bo pin.changed ${freeze}`, `bo pin.removed ${runbook}`,
  ]);
  // Their details name the channel by id and no one: an account's deletion scrubs the actor column alone.
  const general = (await konnect.db.query<{ id: string }>(`select id from channel where team_id = 'hub' and name = 'general'`)).rows[0].id;
  const details = (await konnect.db.query<{ detail: Record<string, unknown> }>(`select detail from audit_event where action like 'pin.%' order by id`)).rows.map((r) => r.detail);
  expect(details.every((d) => d.channel === general)).toBe(true);
  expect(JSON.stringify(details)).not.toMatch(/"(ann|bo|cy|ann-rev)"|#general|pinned_by|conversation/);
  // Every change told the channel's people; nothing was posted.
  expect(signals).toHaveLength(5);
  expect((await konnect.channelMessagesPage(s.ann, 'general')).items).toHaveLength(2);
});

test('pinning tells the people who read the conversation, never its agents', async () => {
  const { konnect, pins, s } = await setUp();
  const told: string[] = [];
  konnect.onEvent((e) => { if ('inbox' in e) told.push(e.actor); });
  const m = await said(konnect, s.cy, 'general', 'standup at ten');
  told.length = 0;
  await pins.pin(s.cy, { message: m });
  expect(told.sort()).toStrictEqual(['ann', 'bo', 'cy']);
  // ann's agent's DM with bo: the two in it who are people, and the agent's owner.
  const dm = (await konnect.sendMessage(s.rev, 'bo', 'here is the build log')).id;
  told.length = 0;
  await pins.pin(s.bo, { message: dm, label: 'Build log' });
  expect(told.sort()).toStrictEqual(['ann', 'bo']);
});

test('a direct conversation\'s pins are its own: read by the two in it and an agent\'s owner, pinned only by the two', async () => {
  const { konnect, pins, s } = await setUp();
  const dm = (await konnect.sendMessage(s.rev, 'bo', 'here is the build log')).id;
  const p = await pins.pin(s.bo, { message: dm, to: 'ann-rev', label: 'Build log' });
  expect(p).toMatchObject({ conversation: '@ann-rev', message: { id: dm, from: 'ann-rev', to: 'bo' } });
  expect((await pins.list(s.rev, { to: 'bo' })).pins.map((x) => x.label)).toStrictEqual(['Build log']);
  // Cy can't read it: the message and the pin are answered as none.
  await expect(pins.pin(s.cy, { message: dm })).rejects.toMatchObject({ why: 'missing' });
  await expect(pins.unpin(s.cy, { message: dm })).rejects.toMatchObject({ why: 'missing' });
  // Ann reads her agent's DMs but doesn't send in them: she sees its pin and can't change it.
  await expect(pins.change(s.ann, { message: dm, label: 'Mine' })).rejects.toMatchObject({ why: 'refused' });
  await expect(pins.unpin(s.ann, { message: dm })).rejects.toMatchObject({ why: 'refused' });
  await expect(pins.pin(s.ann, { message: (await konnect.sendMessage(s.bo, 'ann-rev', 'thanks')).id })).rejects.toMatchObject({ why: 'refused' });
});

test('a second pin of a message is refused, and so are two at once: one pin', async () => {
  const { konnect, pins, s } = await setUp();
  const m = await said(konnect, s.bo, 'general', 'the plan');
  await pins.pin(s.bo, { message: m });
  await expect(pins.pin(s.ann, { message: m, label: 'again' })).rejects.toMatchObject({ why: 'pinned' });
  const n = await said(konnect, s.bo, 'general', 'the other plan');
  const both = await Promise.allSettled([pins.pin(s.ann, { message: n, label: 'a' }), pins.pin(s.cy, { message: n, label: 'b' })]);
  expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(both.filter((r) => r.status === 'rejected').map((r) => ((r as PromiseRejectedResult).reason as PinError).why)).toStrictEqual(['pinned']);
  expect((await konnect.db.query(`select 1 from pin where channel_message_id = $1`, [n])).rows).toHaveLength(1);
});

test('a conversation holds at most pins.per_conversation pins', async () => {
  const { konnect, pins, s, settings, keys } = await setUp();
  await settings.set(keys.perConversation.key, 3);
  expect(await settings.get(keys.perConversation)).toBe(3);
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push(await said(konnect, s.bo, 'general', `point ${i}`));
  for (const id of ids.slice(0, 3)) await pins.pin(s.bo, { message: id });
  await expect(pins.pin(s.bo, { message: ids[3]! })).rejects.toMatchObject({ why: 'limit', message: expect.stringMatching(/#general holds at most 3 pins/) });
  // Another conversation counts its own.
  const dm = (await konnect.sendMessage(s.bo, 'cy', 'hello')).id;
  await pins.pin(s.bo, { message: dm });
  await pins.unpin(s.ann, { message: ids[0]! });
  await pins.pin(s.bo, { message: ids[3]! });
});

test('a message of another conversation, or of another team, is refused; and so is a label past its bounds', async () => {
  const { konnect, pins, s } = await setUp();
  await konnect.makeChannel(s.bo, 'ops');
  const m = await said(konnect, s.bo, 'general', 'hello');
  await expect(pins.pin(s.bo, { message: m, to: '#ops' })).rejects.toMatchObject({ why: 'refused', message: expect.stringMatching(/is in #general, not #ops/) });
  await expect(pins.pin(s.zed, { message: m })).rejects.toMatchObject({ why: 'missing' });
  await expect(pins.pin(s.bo, { message: 'nope' })).rejects.toMatchObject({ why: 'missing' });
  await expect(pins.list(s.zed, { to: '#ops' })).rejects.toThrow();
  await expect(pins.pin(s.bo, { message: m, label: 'x'.repeat(LABEL_MAX + 1) })).rejects.toMatchObject({ why: 'limit' });
  expect((await konnect.db.query(`select 1 from pin`)).rows).toHaveLength(0);
});

test('a pin has no end date: one made a year ago is listed, nothing sweeps it, and it goes when someone unpins it', async () => {
  let now = Date.now() - 366 * DAY;
  const { konnect, pins, s, audit } = await setUp({ now: () => now });
  const m = await said(konnect, s.bo, 'general', 'runbook');
  const pinned = await pins.pin(s.bo, { message: m, label: 'Runbook' });
  expect(Date.now() - Date.parse(pinned.pinned_at)).toBeGreaterThan(365 * DAY);
  now = Date.now();
  expect((await pins.list(s.ann, { to: '#general' })).pins.map((p) => [p.message_id, p.label])).toStrictEqual([[m, 'Runbook']]);
  expect('sweep' in pins).toBe(false);
  expect((await konnect.db.query(`select column_name from information_schema.columns where table_name = 'pin' and column_name = 'until'`)).rows).toStrictEqual([]);
  await pins.unpin(s.cy, { message: m });
  expect((await pins.list(s.ann, { to: '#general' })).pins).toStrictEqual([]);
  expect(await audit()).toStrictEqual([`bo pin.added ${m}`, `cy pin.removed ${m}`]);
});

test('in an archived team, pins are read but not changed', async () => {
  const { konnect, pins, s } = await setUp();
  const m = await said(konnect, s.bo, 'general', 'the plan');
  await pins.pin(s.bo, { message: m });
  const read = await pins.list(s.bo, { to: '#general' });
  await konnect.archive({ team: 'hub' });
  // Its sessions ended with it: what was listed stays as it was, and the database refuses a change.
  expect(read.pins).toHaveLength(1);
  const rows = (await konnect.db.query(`select id from pin`)).rows;
  expect(rows).toHaveLength(1);
  await expect(konnect.db.query(`delete from pin`)).rejects.toThrow(/team hub is archived/);
  await expect(konnect.db.query(`update pin set label = 'x'`)).rejects.toThrow(/team hub is archived/);
});

test('a deleted account\'s pins stay, re-keyed as its messages are', async () => {
  const { konnect, pins, s } = await setUp();
  const m = await said(konnect, s.bo, 'general', 'my notes');
  const dm = (await konnect.sendMessage(s.bo, 'ann', 'between us')).id;
  await pins.pin(s.bo, { message: m, label: 'Notes' });
  await pins.pin(s.ann, { message: dm, label: 'Ours' });
  await pins.change(s.bo, { message: dm, label: 'Ours, again' });
  await konnect.deleteOwnAccount(s.bo, 'bo');
  const gone = (await konnect.db.query<{ id: string }>(`select id from account where deleted_at is not null`)).rows[0]!.id;
  const general = await pins.list(s.ann, { to: '#general' });
  expect(general.pins.map((p) => [p.label, p.pinned_by, p.message.from, p.message.from_deleted])).toStrictEqual([['Notes', gone, gone, true]]);
  const row = (await konnect.db.query<{ dm_a: string; dm_b: string; changed_by: string }>(`select dm_a, dm_b, changed_by from pin where dm_message_id = $1`, [dm])).rows[0]!;
  expect([row.dm_a, row.dm_b].sort()).toStrictEqual(['ann', gone].sort());
  expect(row.changed_by).toBe(gone);
  // Still the DM's pin, ann's to change and unpin.
  expect(await pins.change(s.ann, { message: dm, label: 'Ours, again' })).toMatchObject({ label: 'Ours, again', conversation: `@${gone}`, message: { from: gone, from_deleted: true } });
  expect(await pins.unpin(s.ann, { message: dm })).toMatchObject({ unpinned: dm, pinned_by: 'ann' });
});

test('labels as they are given', () => {
  expect(labelOf(null)).toBeNull();
  expect(labelOf('   ')).toBeNull();
  expect(labelOf(' a\u202e b\n\tc ')).toBe('a b c');
  expect(labelOf('é'.repeat(LABEL_MAX))).toHaveLength(LABEL_MAX);
  expect(() => labelOf('x'.repeat(LABEL_MAX + 1))).toThrow(/at most 80/);
  expect(versionOf([])).toBe(versionOf([]));
  expect(versionOf([{ id: 'a', label: null, changed_at: null }])).not.toBe(versionOf([{ id: 'a', label: 'x', changed_at: null }]));
});
