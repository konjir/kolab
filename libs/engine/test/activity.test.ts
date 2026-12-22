// Activity (docs/plans/konnect-activity-grid.md; migration 0077): one row for each moment a member
// was addressed, newest first, read or not. A channel message that mentions them, one answering
// theirs, and a direct conversation's turn since they last wrote; a burst of one sender's messages,
// each addressed to them, is one row; each row may carry its conversation's messages around it, with
// that conversation's own cursors. Nothing is marked read.
import { expect, test } from '@jest/globals';
import { ACTIVITY_CONTEXT_MAX, type ActivityRow } from '@konjir/types';
import { ACTIVITY_SQL } from '@konjir/engine';
import { openKonnect, rejection } from '@konjir/engine/testing';

/** Ann owns hub; Bo and Cy write there; Ann has an agent, ann-claude. */
async function hub() {
  const k = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'ann-claude']) await k.grant('hub', id, 'write');
  return {
    konnect: k,
    ann: await k.openSession('ann', { team: 'hub' }),
    bo: await k.openSession('bo', { team: 'hub' }),
    cy: await k.openSession('cy', { team: 'hub' }),
    claude: await k.openSession('ann-claude', { team: 'hub' }),
  };
}

/** Each row as `<kind> <where> <by>: <marked messages' words>`. */
const shown = (rows: ActivityRow[], words: Map<string, string>) => rows.map((r) =>
  `${r.kind} ${r.conversation.kind === 'channel' ? `#${r.conversation.name}` : `@${r.conversation.with}`} ${r.by}: ${r.marked.map((id) => words.get(id)).join(' | ')}`);

test('a row for each mention, reply and turn, newest first; a burst is one row, a turn ends where the person wrote, and a channel mentioned twice is two rows', async () => {
  const { konnect, ann, bo, cy, claude } = await hub();
  await konnect.makeChannel(bo, 'deploy');
  const words = new Map<string, string>();
  const say = async (s: string, channel: string, text: string, opts: { mentions?: string[]; replyTo?: string } = {}) => {
    const m = await konnect.sendChannelMessage(s, channel, text, opts);
    words.set(m.id, text);
    return m;
  };
  const dm = async (s: string, to: string, text: string) => {
    const m = await konnect.sendMessage(s, to, text);
    words.set(m.id, text);
    return m;
  };

  await say(bo, 'deploy', 'ann can you look', { mentions: ['ann'] });
  await say(bo, 'deploy', 'ann also the logs', { mentions: ['ann'] });
  await say(cy, 'deploy', 'main is red');
  const mine = await say(ann, 'deploy', 'on it');
  await say(cy, 'deploy', 'thanks ann', { replyTo: mine.id });
  // Both a mention and a reply: one row, a mention.
  await say(bo, 'deploy', 'ann, done?', { mentions: ['ann'], replyTo: mine.id });
  // Not to Ann: her own message, her agent's mention, and a mention of someone else.
  await say(ann, 'general', 'cy ping', { mentions: ['cy'] });
  await say(bo, 'general', 'claude, run it', { mentions: ['ann-claude'] });
  // Bo's turn of two, Ann answers, then a turn of one.
  await dm(bo, 'ann', 'lunch?');
  await dm(bo, 'ann', 'at noon');
  await dm(ann, 'bo', 'yes');
  await dm(bo, 'ann', 'see you');
  // Her own agent writes to her: a conversation of its own.
  await dm(claude, 'ann', 'done the deploy');

  const { rows, next } = await konnect.activityPage(ann);
  expect(next).toBeNull();
  expect(shown(rows, words)).toStrictEqual([
    'turn @ann-claude ann-claude: done the deploy',
    'turn @bo bo: see you',
    'turn @bo bo: lunch? | at noon',
    'mention #deploy bo: ann, done?',
    'reply #deploy cy: thanks ann',
    'mention #deploy bo: ann can you look | ann also the logs',
  ]);
  for (const r of rows) {
    expect(r.id).toBe(r.anchor);
    expect(r.marked[0]).toBe(r.id);
    expect(r.message.id).toBe(r.id);
    expect(r.at).toBe(r.message.sent_at);
    expect(r.window).toBeUndefined();
  }
  expect(rows[3].message).toMatchObject({ channel: 'deploy', from: 'bo', message: 'ann, done?', mentions: ['ann'], reply_to: mine.id });
  expect(rows[1].message).toMatchObject({ from: 'bo', to: 'ann', message: 'see you', read_at: null });

  // Bo's: a mention in general, her agent's left out; Cy's: none.
  expect((await konnect.activityPage(cy)).rows.map((r) => r.kind)).toStrictEqual(['mention']);
  expect(shown((await konnect.activityPage(bo)).rows, words)).toStrictEqual(['turn @ann ann: yes']);
});

test('a burst ends at another sender, at a message not to the person, and at a mention of someone else', async () => {
  const { konnect, ann, bo, cy } = await hub();
  const words = new Map<string, string>();
  const say = async (s: string, text: string, mentions?: string[]) => {
    const m = await konnect.sendChannelMessage(s, 'general', text, mentions ? { mentions } : {});
    words.set(m.id, text);
  };
  await say(bo, 'a', ['ann']);
  await say(bo, 'b', ['ann', 'cy']);
  await say(bo, 'c', ['cy']);
  await say(bo, 'd', ['ann']);
  await say(cy, 'e', ['ann']);
  await say(bo, 'f', ['ann']);
  await say(bo, 'g');
  await say(bo, 'h', ['ann']);
  expect(shown((await konnect.activityPage(ann)).rows, words)).toStrictEqual([
    'mention #general bo: h', 'mention #general bo: f', 'mention #general cy: e', 'mention #general bo: d', 'mention #general bo: a | b',
  ]);
});

test('a row\'s window is its conversation around it, as the conversation\'s list gives it, with that list\'s cursors, right at both ends', async () => {
  const { konnect, ann, bo } = await hub();
  const ids: string[] = [];
  for (let i = 0; i < 10; i++) ids.push((await konnect.sendChannelMessage(bo, 'general', `m${i}`, i === 2 || i === 8 ? { mentions: ['ann'] } : {})).id);
  const { rows } = await konnect.activityPage(ann, {}, { newer: 3, older: 3 });
  expect(rows.map((r) => r.id)).toStrictEqual([ids[8], ids[2]]);
  const [late, early] = rows;
  // Near the newest end: one newer, three older, and no newer cursor.
  expect(late.window!.messages.map((m) => m.message)).toStrictEqual(['m9', 'm8', 'm7', 'm6', 'm5']);
  expect(late.window!.newer).toBeNull();
  // Near the oldest end: three newer, two older, and no next.
  expect(early.window!.messages.map((m) => m.message)).toStrictEqual(['m5', 'm4', 'm3', 'm2', 'm1', 'm0']);
  expect(early.window!.next).toBeNull();
  // As konjir_list_channel_messages gives them, and read on with its cursors.
  const page = await konnect.channelMessagesPage(ann, 'general', { around: ids[8], limit: 1 });
  expect(late.window!.messages[1]).toStrictEqual(page.items[0]);
  expect((await konnect.channelMessagesPage(ann, 'general', { cursor: late.window!.next!, limit: 2 })).items.map((m) => m.message)).toStrictEqual(['m4', 'm3']);
  const newer = await konnect.channelMessagesPage(ann, 'general', { cursor: early.window!.newer!, limit: 2 });
  expect(newer.items.map((m) => m.message)).toStrictEqual(['m7', 'm6']);

  // A DM's window: konjir_list_messages's shape and cursors; none either way, the whole of it.
  await konnect.sendMessage(bo, 'ann', 'hi');
  const reply = await konnect.sendMessage(ann, 'bo', 'hello');
  await konnect.sendMessage(bo, 'ann', 'how are you');
  const dmRows = (await konnect.activityPage(ann, { limit: 2 }, { newer: 1, older: 1 })).rows;
  expect(dmRows.map((r) => r.message.message)).toStrictEqual(['how are you', 'hi']);
  expect(dmRows[0].window).toStrictEqual({
    messages: [expect.objectContaining({ message: 'how are you' }), expect.objectContaining({ id: reply.id, from: 'ann', to: 'bo', read_at: null })],
    next: expect.any(String), newer: null,
  });
  expect((await konnect.messagesPage(ann, { with: 'bo' }, { cursor: dmRows[0].window!.next! })).items.map((m) => m.message)).toStrictEqual(['hi']);
  expect(dmRows[1].window).toMatchObject({ messages: [{ message: 'hello' }, { message: 'hi' }], next: null, newer: expect.any(String) });

  expect(await rejection(konnect.activityPage(ann, {}, { newer: ACTIVITY_CONTEXT_MAX + 1 }))).toMatch(/context.newer is a whole number from 0 to/);
  expect(await rejection(konnect.activityPage(ann, {}, { older: -1 }))).toMatch(/context.older is a whole number/);
  expect(await rejection(konnect.activityPage(ann, { cursor: 'nope' }))).toMatch(/invalid cursor/);
});

test('paging is stable while messages arrive: a new mention is a row at the top, one continuing the newest burst marks it, and no page repeats or skips a row', async () => {
  const { konnect, ann, bo, cy } = await hub();
  const want: string[] = [];
  for (let i = 0; i < 7; i++) {
    want.unshift((await konnect.sendChannelMessage(i % 2 ? bo : cy, 'general', `x${i}`, { mentions: ['ann'] })).id);
  }
  const seen: string[] = [];
  let cursor: string | null = null;
  let arrived = 0;
  do {
    const page: { rows: ActivityRow[]; next: string | null } = await konnect.activityPage(ann, { limit: 2, cursor });
    seen.push(...page.rows.map((r) => r.id));
    cursor = page.next;
    // Between pages: a new row, and a message that continues it.
    await konnect.sendChannelMessage(cy, 'general', `new ${arrived++}`, { mentions: ['ann'] });
  } while (cursor);
  expect(seen).toStrictEqual(want);
  // x6 was Cy's, so all that arrived continues its row: no new row, and every one marked.
  const top = (await konnect.activityPage(ann, { limit: 1 })).rows[0];
  expect(top.id).toBe(want[0]);
  expect(top.marked).toHaveLength(1 + arrived);
});

test('nothing is marked read, and an agent\'s Activity is its own', async () => {
  const { konnect, ann, bo, claude } = await hub();
  await konnect.sendChannelMessage(bo, 'general', 'ann?', { mentions: ['ann'] });
  const dm = await konnect.sendMessage(bo, 'ann', 'hello');
  await konnect.activityPage(ann, {}, { newer: 5, older: 5 });
  const general = (await konnect.channelsPage(ann)).items.find((c) => c.channel === 'general')!;
  expect(general).toMatchObject({ unread: 1, mentions: 1 });
  expect((await konnect.conversationsPage(ann)).items[0]).toMatchObject({ with: 'bo', unread: 1, last: { id: dm.id, read_at: null } });
  // An agent's Activity is its own: Ann's are none of its.
  expect((await konnect.activityPage(claude)).rows).toStrictEqual([]);
});

test('a deleted channel\'s mentions and replies leave Activity, at once and from every page, and come back when it is restored', async () => {
  const { konnect, ann, bo, cy } = await hub();
  await konnect.makeChannel(bo, 'deploy');
  const words = new Map<string, string>();
  const mine = await konnect.sendChannelMessage(ann, 'deploy', 'on it');
  const said: [string, string, string, { mentions?: string[]; replyTo?: string }][] = [
    [bo, 'general', 'ann, general', { mentions: ['ann'] }],
    [bo, 'deploy', 'ann, deploy', { mentions: ['ann'] }],
    [cy, 'deploy', 'thanks', { replyTo: mine.id }],
    [cy, 'general', 'ann, general again', { mentions: ['ann'] }],
  ];
  for (const [s, channel, text, opts] of said) words.set((await konnect.sendChannelMessage(s, channel, text, opts)).id, text);
  const all = ['mention #general cy: ann, general again', 'reply #deploy cy: thanks', 'mention #deploy bo: ann, deploy', 'mention #general bo: ann, general'];
  expect(shown((await konnect.activityPage(ann)).rows, words)).toStrictEqual(all);

  await konnect.deleteChannel(ann, 'deploy', 'deploy');
  expect(shown((await konnect.activityPage(ann)).rows, words)).toStrictEqual([all[0], all[3]]);
  // Pages are never short of it: a page of one, then the next, is the two left.
  const first = await konnect.activityPage(ann, { limit: 1 }, { newer: 2, older: 2 });
  expect(shown(first.rows, words)).toStrictEqual([all[0]]);
  expect(shown((await konnect.activityPage(ann, { limit: 1, cursor: first.next })).rows, words)).toStrictEqual([all[3]]);

  await konnect.restoreChannel(ann, 'deploy');
  expect(shown((await konnect.activityPage(ann)).rows, words)).toStrictEqual(all);
});

test('a conversation the person cleared: its earlier turns leave Activity, a turn after the mark starts a row of its own, and windows stop at the mark', async () => {
  const { konnect, ann, claude } = await hub();
  const words = new Map<string, string>();
  const dm = async (s: string, to: string, text: string) => { words.set((await konnect.sendMessage(s, to, text)).id, text); };
  await dm(claude, 'ann', 'a1');
  await dm(claude, 'ann', 'a2');
  await dm(ann, 'ann-claude', 'ok');
  await dm(claude, 'ann', 'a3');
  expect(shown((await konnect.activityPage(ann)).rows, words)).toStrictEqual(['turn @ann-claude ann-claude: a3', 'turn @ann-claude ann-claude: a1 | a2']);

  await konnect.clearConversation(ann, 'ann-claude');
  expect((await konnect.activityPage(ann)).rows).toStrictEqual([]);
  // b1 follows a3, Claude's own, with nothing of Ann's between: it would continue a3's turn, but a3 is cleared.
  await dm(claude, 'ann', 'b1');
  await dm(claude, 'ann', 'b2');
  const { rows } = await konnect.activityPage(ann, {}, { newer: 5, older: 5 });
  expect(shown(rows, words)).toStrictEqual(['turn @ann-claude ann-claude: b1 | b2']);
  expect(rows[0].window!.messages.map((m) => m.message)).toStrictEqual(['b2', 'b1']);
  expect(rows[0].window!.next).toBeNull();
  // As konjir_list_messages reads it after the mark.
  expect((await konnect.messagesPage(ann, { with: 'ann-claude' })).items.map((m) => m.message)).toStrictEqual(['b2', 'b1']);
  // Ann's agent never cleared its side: its Activity still has Ann's turn.
  expect(shown((await konnect.activityPage(claude)).rows, words)).toStrictEqual(['turn @ann ann: ok']);
});

test('a row whose anchor went between the page\'s queries is left out, not refused: a channel deleted, a conversation cleared, a message gone', async () => {
  const { konnect, ann, bo, claude } = await hub();
  await konnect.makeChannel(bo, 'deploy');
  const mention = await konnect.sendChannelMessage(bo, 'deploy', 'ann look', { mentions: ['ann'] });
  const turn = await konnect.sendMessage(claude, 'ann', 'done');
  // As activityPage reads its rows, after ACTIVITY_SQL found them.
  const inside = konnect as unknown as {
    session(t: string): Promise<unknown>;
    activityChannelRows(s: unknown, ids: string[], ctx?: { newer: number; older: number }): Promise<Map<string, unknown>>;
    activityTurnRows(s: unknown, ids: string[], ctx?: { newer: number; older: number }): Promise<Map<string, unknown>>;
  };
  const s = await inside.session(ann);
  expect([...(await inside.activityChannelRows(s, [mention.id, 'nope'], { newer: 1, older: 1 })).keys()]).toStrictEqual([mention.id]);
  expect([...(await inside.activityTurnRows(s, [turn.id, 'nope'], { newer: 1, older: 1 })).keys()]).toStrictEqual([turn.id]);
  await konnect.deleteChannel(ann, 'deploy', 'deploy');
  await konnect.clearConversation(ann, 'ann/claude');
  expect((await inside.activityChannelRows(s, [mention.id])).size).toBe(0);
  expect((await inside.activityTurnRows(s, [turn.id])).size).toBe(0);
  // Activity, read whole, likewise has neither.
  expect((await konnect.activityPage(ann)).rows).toStrictEqual([]);
});

// On live data the planner once joined the mentions to every message of the team's channels, each
// checked for starting a row, to find a page of 21 (150 ms, against 5). Nested loops off, it would
// choose that way round here too, were it free to.
test('the messages mentioning someone are looked up by id, one for each mention read, never found among the channels\' own', async () => {
  const { konnect } = await hub();
  const plan = await konnect.db.transaction(async (tx) => {
    await tx.exec('set local enable_nestloop = off; set local enable_seqscan = off');
    return (await tx.query<{ 'QUERY PLAN': { Plan: Node }[] }>(`explain (format json) ${ACTIVITY_SQL}`, ['hub', 'ann', null, 21])).rows[0]['QUERY PLAN'][0].Plan;
  });
  type Node = { 'Relation Name'?: string; 'Index Cond'?: string; Plans?: Node[] };
  const nodes: Node[] = [];
  const walk = (n: Node) => { nodes.push(n); n.Plans?.forEach(walk); };
  walk(plan);
  expect(nodes.filter((n) => n['Relation Name'] === 'channel_message').map((n) => n['Index Cond'])).toContain('(id = x.message_id)');
});

test('a page of rows with windows takes the same few queries whatever its size', async () => {
  const { konnect, ann, bo, cy } = await hub();
  for (let i = 0; i < 12; i++) {
    await konnect.sendChannelMessage(i % 2 ? bo : cy, 'general', `ann ${i}`, { mentions: ['ann'] });
    await konnect.sendChannelMessage(ann, 'general', `ok ${i}`);
    await konnect.sendMessage(i % 2 ? bo : cy, 'ann', `dm ${i}`);
    await konnect.sendMessage(ann, i % 2 ? 'bo' : 'cy', `re ${i}`);
  }
  const count = async (limit: number) => {
    let n = 0;
    const db = konnect.db as unknown as { query: (...a: unknown[]) => Promise<unknown> };
    const query = db.query.bind(db);
    db.query = (...a: unknown[]) => { n++; return query(...a); };
    try {
      const page = await konnect.activityPage(ann, { limit }, { newer: 3, older: 3 });
      return { n, rows: page.rows.length };
    } finally { db.query = query; }
  };
  const small = await count(2);
  const big = await count(24);
  expect(big.rows).toBe(24);
  expect(big.n).toBe(small.n);
});
