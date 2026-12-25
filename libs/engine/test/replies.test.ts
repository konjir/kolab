// A message's replies (konjir_list_replies): the messages whose reply_to is it, oldest first, of any
// message the caller reads where it was said, and of no other; and has_replies, which each list of a
// conversation and Activity's rows give a message that has some.
import { expect, test } from '@jest/globals';
import { openKonnect, rejection } from '@konjir/engine/testing';

/** Ann owns hub; Bo and Cy write there; Ann has an agent, ann-claude. */
async function hub() {
  const k = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'ann-claude']) await k.grant('hub', id, 'write');
  const open = (id: string) => k.openSession(id, { team: 'hub' });
  return { konnect: k, ann: await open('ann'), bo: await open('bo'), cy: await open('cy'), claude: await open('ann-claude') };
}
const MISSING = /names no message you read in team hub/;
/** The ids of the messages of a list that say they have replies. */
const flagged = (items: { id: string; has_replies?: true }[]) => items.filter((m) => m.has_replies).map((m) => m.id);

test('a channel message\'s replies, oldest first, a page at a time, not the replies to them; and the lists and Activity flag what has some', async () => {
  const { konnect, ann, bo, cy } = await hub();
  const asked = await konnect.sendChannelMessage(ann, 'general', 'ship it?');
  const other = await konnect.sendChannelMessage(bo, 'general', 'lunch?');
  const yes = await konnect.sendChannelMessage(bo, 'general', 'yes', { replyTo: asked.id });
  const no = await konnect.sendChannelMessage(cy, 'general', 'no', { replyTo: asked.id });
  const why = await konnect.sendChannelMessage(bo, 'general', 'why not?', { replyTo: no.id });
  const red = await konnect.sendChannelMessage(cy, 'general', 'main is red', { replyTo: asked.id });

  expect(await konnect.repliesPage(ann, asked.id)).toStrictEqual({ message: asked.id, items: [yes, { ...no, has_replies: true }, red], next: null });
  expect((await konnect.repliesPage(ann, no.id)).items).toStrictEqual([why]);
  expect(await konnect.repliesPage(ann, other.id)).toStrictEqual({ message: other.id, items: [], next: null });

  const first = await konnect.repliesPage(ann, asked.id, { limit: 2 });
  expect(first.items.map((m) => m.id)).toStrictEqual([yes.id, no.id]);
  const late = await konnect.sendChannelMessage(bo, 'general', 'green now', { replyTo: asked.id });
  const second = await konnect.repliesPage(ann, asked.id, { limit: 2, cursor: first.next });
  expect([second.items.map((m) => m.id), second.next]).toStrictEqual([[red.id, late.id], null]);
  expect(await rejection(konnect.repliesPage(ann, no.id, { cursor: first.next }))).toMatch(/invalid cursor/);

  // The channel's list, read each way, and Activity's rows with their windows.
  expect(flagged((await konnect.channelMessagesPage(ann, 'general')).items)).toStrictEqual([no.id, asked.id]);
  expect(flagged((await konnect.channelMessagesPage(ann, 'general', { around: no.id, limit: 3 })).items)).toStrictEqual([no.id]);
  const { rows } = await konnect.activityPage(ann, {}, { newer: 0, older: 12 });
  const row = rows.find((r) => r.marked.includes(no.id))!;
  expect(flagged([row.message])).toStrictEqual([no.id]);
  expect(flagged(row.window!.messages)).toStrictEqual([no.id, asked.id]);
  // Nothing was read by looking.
  expect((await konnect.channelsPage(ann)).items.find((c) => c.channel === 'general')).toMatchObject({ unread: 6 });
});

test('a direct message\'s replies are for the two in it and an agent\'s owner; to anyone else it is no message at all', async () => {
  const { konnect, ann, bo, cy, claude } = await hub();
  const asked = await konnect.sendMessage(bo, 'ann', 'lunch?');
  const noon = await konnect.sendMessage(ann, 'bo', 'at noon', { replyTo: asked.id });
  for (const s of [ann, bo]) expect((await konnect.repliesPage(s, asked.id)).items).toStrictEqual([noon]);
  for (const id of [asked.id, 'nope', '', 'a\u0000b']) expect(await rejection(konnect.repliesPage(cy, id))).toMatch(MISSING);
  expect(await rejection(konnect.repliesPage(claude, asked.id))).toMatch(MISSING);
  expect(flagged((await konnect.messagesPage(ann, { with: 'bo' })).items)).toStrictEqual([asked.id]);
  const { rows } = await konnect.activityPage(ann, {}, { newer: 2, older: 2 });
  expect([flagged([rows[0].message]), flagged(rows[0].window!.messages)]).toStrictEqual([[asked.id], [asked.id]]);

  // Ann reads her agent's with Bo; Cy, and the agent's own reading of hers, don't.
  const task = await konnect.sendMessage(bo, 'ann-claude', 'run it');
  const done = await konnect.sendMessage(claude, 'bo', 'done', { replyTo: task.id });
  for (const s of [ann, bo, claude]) expect((await konnect.repliesPage(s, task.id)).items).toStrictEqual([{ ...done, readable_by: ['ann'] }]);
  expect(await rejection(konnect.repliesPage(cy, task.id))).toMatch(MISSING);
  expect(flagged((await konnect.agentMessagesPage(ann, 'claude', 'bo')).items)).toStrictEqual([task.id]);
});

test('what a person cleared has no replies for them unless asked for, and keeps them for the other; a deleted channel\'s are refused, and another team\'s unknown', async () => {
  const { konnect, ann, bo, claude } = await hub();
  const old = await konnect.sendMessage(ann, 'ann-claude', 'old');
  const oldReply = await konnect.sendMessage(claude, 'ann', 'old answer', { replyTo: old.id });
  await konnect.clearConversation(ann, 'ann-claude');
  const late = await konnect.sendMessage(claude, 'ann', 'and one more thing', { replyTo: old.id });
  expect(await rejection(konnect.repliesPage(ann, old.id))).toMatch(MISSING);
  expect((await konnect.repliesPage(ann, old.id, {}, { cleared: true })).items.map((m) => m.id)).toStrictEqual([oldReply.id, late.id]);
  expect((await konnect.repliesPage(claude, old.id)).items.map((m) => m.id)).toStrictEqual([oldReply.id, late.id]);
  // Said since, it has its replies as any.
  const again = await konnect.sendMessage(claude, 'ann', 'really?', { replyTo: late.id });
  expect((await konnect.repliesPage(ann, late.id)).items.map((m) => m.id)).toStrictEqual([again.id]);

  await konnect.makeChannel(ann, 'deploy');
  const said = await konnect.sendChannelMessage(ann, 'deploy', 'here');
  await konnect.sendChannelMessage(bo, 'deploy', 'seen', { replyTo: said.id });
  await konnect.deleteChannel(ann, 'deploy', 'deploy');
  expect(await rejection(konnect.repliesPage(ann, said.id))).toMatch(/#deploy was deleted/);

  await konnect.addActor('di');
  await konnect.createTeam('ops', { owner: 'di' });
  const ops = await konnect.openSession('di', { team: 'ops' });
  const there = await konnect.sendChannelMessage(ops, 'general', 'in ops');
  expect(await rejection(konnect.repliesPage(bo, there.id))).toMatch(MISSING);
});
