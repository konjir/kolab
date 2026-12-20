// Fewer reads for each message (docs/plans/konnect-streamline.md, 1.1 and 1.4): a conversation's
// list reads only what is newer than a message (`after`), and a message only about a person's
// agents signals their agents' resource, not their answers, which it didn't change.
import { expect, test } from '@jest/globals';
import { isInboxEvent, type InboxEvent } from '@konjir/types';
import { noticeOf, wireOf } from '@konjir/engine';
import { openKonnect, people, rejection, type TestKonnect } from '@konjir/engine/testing';

/** Ann and Bo, each with an agent (ann-kj, bo-kj), and Cy, in the test team; everyone's session. */
async function team() {
  const konnect = await openKonnect();
  await people(konnect, ['ann', 'bo', 'cy']);
  await people(konnect, 'ann-kj', { owner: 'ann' });
  await people(konnect, 'bo-kj', { owner: 'bo' });
  const s: Record<string, string> = {};
  for (const id of ['ann', 'bo', 'cy', 'ann-kj', 'bo-kj']) s[id] = await konnect.openSession(id);
  return { konnect, s };
}

/** The inbox events `konnect` tells its listeners from here on, as `<actor>` or `<actor> agents`. */
function heard(konnect: TestKonnect) {
  const events: string[] = [];
  konnect.onEvent((e) => { if (isInboxEvent(e)) events.push(`${e.actor}${e.agents ? ' agents' : ''}`); });
  return { events, take: () => events.splice(0).sort() };
}

test('after: the messages newer than an id, newest first, paged on as a newer cursor pages; none; another conversation\'s refused; never with cursor or around', async () => {
  const { konnect, s } = await team();
  const chan: string[] = [];
  const dm: string[] = [];
  for (let i = 0; i < 8; i++) {
    chan.push((await konnect.sendChannelMessage(s.ann!, 'general', `c${i}`)).id);
    dm.push((await (i % 2 ? konnect.sendMessage(s.bo!, 'ann', `d${i}`) : konnect.sendMessage(s.ann!, 'bo', `d${i}`))).id);
  }
  const ids = (items: { id: string }[]) => items.map((m) => m.id);
  const desc = (xs: string[]) => [...xs].reverse();
  type Page = { items: { id: string }[]; next: string | null; newer?: string | null };
  const lists: [string, (page: { after?: string; around?: string; cursor?: string | null; limit?: number }) => Promise<Page>, string[]][] = [
    ['channel', (page) => konnect.channelMessagesPage(s.ann!, 'general', page), chan],
    ['dm', (page) => konnect.messagesPage(s.ann!, { with: 'bo' }, page), dm],
    ['agent', async (page) => konnect.agentMessagesPage(s.bo!, 'bo-kj', 'ann-kj', page), []],
  ];
  for (let i = 0; i < 4; i++) lists[2]![2].push((await konnect.sendMessage(s['ann-kj']!, 'bo-kj', `a${i}`)).id);
  for (const [what, list, all] of lists) {
    const n = all.length;
    // Those newer than the third from the end: the last two, newest first, and no more.
    const two = await list({ after: all[n - 3] });
    expect([what, ids(two.items), two.newer]).toStrictEqual([what, desc(all.slice(n - 2)), null]);
    // Past a page, a newer cursor reads on, and next reads back from the oldest of them.
    const first = await list({ after: all[0], limit: 2 });
    expect([what, ids(first.items)]).toStrictEqual([what, desc(all.slice(1, 3))]);
    const on = await list({ cursor: first.newer, limit: 2 });
    expect([what, ids(on.items)]).toStrictEqual([what, desc(all.slice(3, 5))]);
    expect(ids((await list({ cursor: first.next, limit: 5 })).items)).toStrictEqual([all[0]]);
    // After the newest: nothing.
    const none = await list({ after: all[n - 1] });
    expect([what, none.items, none.next, none.newer]).toStrictEqual([what, [], null, null]);
    // Only a message of that conversation, and never with a cursor or around.
    const other = what === 'channel' ? dm[0] : chan[0];
    expect(await rejection(list({ after: other }))).toMatch(/LimitError: after names no message/);
    expect(await rejection(list({ after: 'a\u0000' }))).toMatch(/LimitError: after names no message/);
    expect(await rejection(list({ after: all[0], cursor: first.next }))).toMatch(/LimitError: give after or cursor, not both/);
    expect(await rejection(list({ after: all[0], around: all[1] }))).toMatch(/LimitError: give after or around, not both/);
  }
  // A direct conversation's after needs with.
  expect(await rejection(konnect.messagesPage(s.ann!, {}, { after: dm[0] }))).toMatch(/LimitError: after reads one conversation from a message: give with=<member> too/);
});

test('a message between two agents signals each owner\'s agents\' resource and neither owner\'s answers; one to an owner from their agent, their answers', async () => {
  const { konnect, s } = await team();
  const { take } = heard(konnect);
  await konnect.sendMessage(s['ann-kj']!, 'bo-kj', 'between us agents');
  expect(take()).toStrictEqual(['ann agents', 'bo agents', 'bo-kj']);
  // To its owner: her answers alone (the agents' event is in them).
  await konnect.sendMessage(s['bo-kj']!, 'bo', 'done, Bo');
  expect(take()).toStrictEqual(['bo']);
  // From its owner: the agent's answers, and hers, as her own message.
  await konnect.sendMessage(s.ann!, 'ann-kj', 'thanks');
  expect(take()).toStrictEqual(['ann', 'ann-kj']);
  // To someone else's owner: the recipient's answers, and the sender's owner's agents.
  await konnect.sendMessage(s['ann-kj']!, 'bo', 'hello Bo');
  expect(take()).toStrictEqual(['ann agents', 'bo']);
});

test('in a channel: an owner who follows it hears their agent\'s message once, on their answers; one who doesn\'t, on their agents\' resource', async () => {
  const { konnect, s } = await team();
  const { take } = heard(konnect);
  // #general, which everyone follows: everyone's answers, the owners' among them, and no agents' event.
  await konnect.sendChannelMessage(s['ann-kj']!, 'general', 'a note for all');
  expect(take()).toStrictEqual(['ann', 'ann-kj', 'bo', 'bo-kj', 'cy'].filter((x) => x !== 'ann-kj'));
  // A channel Cy made, which only Cy follows: an agent of Bo's mentioned there signals it, and Bo's agents'.
  await konnect.makeChannel(s.cy!, 'deploys');
  take();
  await konnect.sendChannelMessage(s.cy!, 'deploys', 'over to you, @bo/kj', { mentions: ['bo-kj'] });
  expect(take()).toStrictEqual(['bo agents', 'bo-kj']);
  // Ann's agent writes there: Cy, who follows it, and Ann's agents'.
  await konnect.sendChannelMessage(s['ann-kj']!, 'deploys', 'on it');
  expect(take()).toStrictEqual(['ann agents', 'cy']);
});

test('agents rides on the notice beside the team: a server from before it reads the event as the owner\'s answers, this one as their agents\'', () => {
  const event: InboxEvent = { inbox: 'actor', team: 'test', actor: 'ann', agents: true };
  const wire = wireOf({ from: 'a', event });
  expect(wire).toStrictEqual({ from: 'a', team: 'test', agents: true, event: { inbox: 'actor', actor: 'ann' } });
  expect(noticeOf(JSON.parse(JSON.stringify(wire)))).toStrictEqual({ from: 'a', event });
  // A release before it reads the notice as if `agents` weren't there (it ignores a field it doesn't know): the owner's answers.
  const { agents: _, ...older } = wire as Record<string, unknown>;
  expect(noticeOf(older)).toStrictEqual({ from: 'a', event: { inbox: 'actor', team: 'test', actor: 'ann' } });
  // Anything else of it is dropped: agents in the event, or not true.
  expect(noticeOf({ from: 'a', team: 'test', event: { inbox: 'actor', actor: 'ann', agents: true } })).toBeUndefined();
  expect(noticeOf({ from: 'a', team: 'test', agents: 'yes', event: { inbox: 'actor', actor: 'ann' } })).toBeUndefined();
  // A plain event goes as before.
  expect(wireOf({ from: 'a', event: { inbox: 'actor', team: 'test', actor: 'ann' } })).toStrictEqual({ from: 'a', team: 'test', event: { inbox: 'actor', actor: 'ann' } });
});
