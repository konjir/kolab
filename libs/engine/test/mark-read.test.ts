// "Read up to here" (konnect's app, S2): a member moves their own read position in a channel
// forward to a message, never back, and marks read the direct messages a member sent them up to a
// message of their conversation, without reading either. Each id must belong to that channel or
// that conversation; each signals the caller's own answers, so their other clients update.
import { expect, test } from '@jest/globals';
import { isInboxEvent, type KonnectEvent } from '@konjir/types';
import { openKonnect, rejection } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo writes there, with an agent of his own; Sam has no access. */
async function hub() {
  const k = await openKonnect();
  for (const id of ['ann', 'bo', 'sam']) await k.addActor(id);
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'write');
  await k.grant('hub', 'bo-claude', 'write');
  const ann = await k.openSession('ann', 'product', { team: 'hub' });
  const bo = await k.openSession('bo', 'engineer', { team: 'hub' });
  const boAgent = await k.openSession('bo-claude', 'engineer', { team: 'hub' });
  await k.unreadChannels(boAgent);
  const events: KonnectEvent[] = [];
  k.onEvent((e) => { if (isInboxEvent(e)) events.push(e); });
  return { konnect: k, ann, bo, boAgent, events };
}

test('mark_channel_read moves the caller\'s position forward to up_to, never back, and signals only the caller', async () => {
  const { konnect, ann, bo, events } = await hub();
  const m = [];
  for (let i = 0; i < 4; i++) m.push(await konnect.sendChannelMessage(ann, 'general', `m${i}`));
  expect((await konnect.channelsPage(bo)).items[0]).toMatchObject({ channel: 'general', unread: 4 });

  events.length = 0;
  expect(await konnect.markChannelRead(bo, '#general', m[2].id)).toStrictEqual({ channel: 'general', read_to: m[2].id, moved: true });
  expect(events).toStrictEqual([{ inbox: 'actor', team: 'hub', actor: 'bo' }]);
  expect((await konnect.channelsPage(bo)).items[0]).toMatchObject({ unread: 1 });
  // Ann's position is her own, untouched.
  expect((await konnect.channelsPage(ann)).items[0]).toMatchObject({ unread: 0 });

  // Back, or to where it is, does nothing and signals nothing.
  events.length = 0;
  expect(await konnect.markChannelRead(bo, 'general', m[0].id)).toStrictEqual({ channel: 'general', read_to: m[2].id, moved: false });
  expect(await konnect.markChannelRead(bo, 'general', m[2].id)).toStrictEqual({ channel: 'general', read_to: m[2].id, moved: false });
  expect(events).toStrictEqual([]);
  // Reading goes on from there: only the last is unread.
  expect((await konnect.readChannel(bo, 'general')).messages.map((x) => x.id)).toStrictEqual([m[3].id]);
});

test('mark_channel_read starts a position for one who had none, a person who never followed the channel or an agent', async () => {
  const { konnect, ann, bo, boAgent } = await hub();
  await konnect.makeChannel(ann, 'deploys');
  const a = await konnect.sendChannelMessage(ann, 'deploys', 'one');
  const b = await konnect.sendChannelMessage(ann, 'deploys', 'two');
  expect(await konnect.markChannelRead(bo, 'deploys', a.id)).toMatchObject({ read_to: a.id, moved: true });
  expect((await konnect.readChannel(bo, 'deploys')).messages.map((x) => x.id)).toStrictEqual([b.id]);
  expect(await konnect.markChannelRead(boAgent, 'deploys', b.id)).toMatchObject({ read_to: b.id, moved: true });
  expect((await konnect.readChannel(boAgent, 'deploys')).messages).toStrictEqual([]);
});

test('mark_channel_read refuses an id of another channel, a direct message\'s, an unknown one, a channel that doesn\'t exist, and a non-member; nothing moves', async () => {
  const { konnect, ann, bo } = await hub();
  await konnect.makeChannel(ann, 'deploys');
  const other = await konnect.sendChannelMessage(ann, 'deploys', 'elsewhere');
  const dm = await konnect.sendMessage(ann, 'bo', 'direct');
  await konnect.sendChannelMessage(ann, 'general', 'here');
  for (const id of [other.id, dm.id, '01JZZZZZZZZZZZZZZZZZZZZZZZ', '']) {
    expect(await rejection(konnect.markChannelRead(bo, 'general', id))).toMatch(/LimitError: up_to (names no message of #general in team hub|is the id of a message of the channel)/);
  }
  expect(await rejection(konnect.markChannelRead(bo, 'nope', other.id))).toMatch(/LimitError: team hub has no channel #nope/);
  expect((await konnect.channelsPage(bo)).items.find((c) => c.channel === 'general')).toMatchObject({ unread: 1 });

  // A reader of a public team is no member, and moves no position there.
  const k = await openKonnect();
  for (const id of ['ann', 'sam']) await k.addActor(id);
  await k.createTeam('open', { owner: 'ann', visibility: 'public' });
  const said = await k.sendChannelMessage(await k.openSession('ann', 'product', { team: 'open' }), 'general', 'public words');
  const sam = await k.openSession('sam', 'product', { team: 'open' });
  expect(await rejection(k.markChannelRead(sam, 'general', said.id))).toMatch(/AccessError: sam is not a member of kolab open/);
});

test('mark_messages_read marks theirs to the caller up to and including up_to, which may be either\'s; only the caller\'s receipts, and only theirs', async () => {
  const { konnect, ann, bo, boAgent, events } = await hub();
  const a1 = await konnect.sendMessage(ann, 'bo', 'one');
  const b1 = await konnect.sendMessage(bo, 'ann', 'mine');
  const a2 = await konnect.sendMessage(ann, 'bo', 'two');
  const a3 = await konnect.sendMessage(ann, 'bo', 'three');
  const x = await konnect.sendMessage(boAgent, 'bo', 'from my agent');
  expect((await konnect.unreadMessages(bo)).unread).toBe(4);

  events.length = 0;
  expect(await konnect.markMessagesRead(bo, 'ann', a2.id)).toStrictEqual({ with: 'ann', up_to: a2.id, marked: 2 });
  expect(events).toStrictEqual([{ inbox: 'actor', team: 'hub', actor: 'bo' }]);
  expect((await konnect.unreadMessages(bo)).items.map((m) => m.id)).toStrictEqual([a3.id, x.id]);
  // Ann's own message to Bo stays unread to Bo's agent and Ann; Bo's to Ann stays unread to her.
  expect((await konnect.unreadMessages(ann)).items.map((m) => m.id)).toStrictEqual([b1.id]);

  // up_to may be the caller's own message: theirs before it are marked. Again marks nothing, and signals nothing.
  const b2 = await konnect.sendMessage(bo, 'ann', 'mine again');
  events.length = 0;
  const before = (await konnect.messagesPage(bo, { with: 'ann' })).items.find((m) => m.id === a1.id)!.read_at;
  expect(await konnect.markMessagesRead(bo, '@ann', b2.id)).toStrictEqual({ with: 'ann', up_to: b2.id, marked: 1 });
  expect(await konnect.markMessagesRead(bo, 'ann', b2.id)).toStrictEqual({ with: 'ann', up_to: b2.id, marked: 0 });
  expect(events).toStrictEqual([{ inbox: 'actor', team: 'hub', actor: 'bo' }]);
  // A message read already keeps when it was read.
  expect((await konnect.messagesPage(bo, { with: 'ann' })).items.find((m) => m.id === a1.id)!.read_at).toBe(before);
  // An agent by <owner>/<label>.
  expect(await konnect.markMessagesRead(bo, 'bo/claude', x.id)).toStrictEqual({ with: 'bo-claude', up_to: x.id, marked: 1 });
  expect((await konnect.unreadMessages(bo)).unread).toBe(0);
});

test('mark_messages_read refuses an id outside the conversation: someone else\'s, a channel message\'s, unknown; and an archived team', async () => {
  const { konnect, ann, bo, boAgent } = await hub();
  const toAgent = await konnect.sendMessage(ann, 'bo-claude', 'for the agent');
  const toBo = await konnect.sendMessage(ann, 'bo', 'for bo');
  const ch = await konnect.sendChannelMessage(ann, 'general', 'room');
  // Ann's message to Bo's agent is not Bo's conversation with Ann.
  for (const id of [toAgent.id, ch.id, '01JZZZZZZZZZZZZZZZZZZZZZZZ']) {
    expect(await rejection(konnect.markMessagesRead(bo, 'ann', id))).toMatch(/LimitError: up_to names no message between you and ann in team hub/);
  }
  // Nor is a message to Bo his conversation with his agent.
  expect(await rejection(konnect.markMessagesRead(bo, 'bo-claude', toBo.id))).toMatch(/LimitError: up_to names no message between you and bo-claude/);
  expect(await rejection(konnect.markMessagesRead(bo, '', toBo.id))).toMatch(/LimitError: name the member/);
  expect((await konnect.unreadMessages(bo)).unread).toBe(1);
  expect((await konnect.unreadMessages(boAgent)).unread).toBe(1);

  await konnect.archive({ team: 'hub' }, { by: 'admin' });
  expect(await rejection(konnect.markMessagesRead(bo, 'ann', toBo.id))).toMatch(/no open session|archived/);
});
