// Kolab speaks in #kolab (migration 0067; docs/plans/kolab-rethink.md, step 2): a write that marks
// a link says so there, in one message for each member who is to settle some of the marks,
// mentioning them; whose that is, with a person's delegate in their place; and what an agent's
// write counts in the loop cap.
import { expect, test } from '@jest/globals';
import { KOLAB_CHANNEL, MARKS_NAMED, MAX_TEXT, type SentMessage } from '@konjir/types';
import { marksMessage } from '@konjir/engine';
import type { PushMessage } from '@konjir/engine';
import { appSignIn, openKolab, rejection } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo and Cy write there; Ann and Bo each have an agent there (ann-claude, bo-claude). */
async function hub() {
  const k = await openKolab();
  for (const id of ['ann', 'bo', 'cy']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.addActor('bo-review', { owner: 'bo' });
  await k.createKolab('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'ann-claude', 'bo-claude']) await k.grant('hub', id, 'write');
  const ann = await k.openSession('ann', 'product', { kolab: 'hub' });
  const bo = await k.openSession('bo', 'engineer', { kolab: 'hub' });
  const cy = await k.openSession('cy', 'engineer', { kolab: 'hub' });
  const annAgent = await k.openSession('ann-claude', 'product', { kolab: 'hub' });
  const boAgent = await k.openSession('bo-claude', 'engineer', { kolab: 'hub' });
  const sent: SentMessage[] = [];
  k.onMessageSent((m) => sent.push(m));
  return { kolab: k, ann, bo, cy, annAgent, boAgent, sent };
}

const R1 = 'A member exports their orders as CSV.';
const DAYS = (n: number) => `An export is kept for ${n} days.`;

/** `hub` with Ann's doc `export` (R1, R2) and Bo's doc `plan` (P1 relying on R2). */
async function withDocs() {
  const h = await hub();
  await h.kolab.writeDoc(h.ann, 'export', { ops: [{ op: 'add', id: 'R1', text: R1 }, { op: 'add', id: 'R2', text: DAYS(30) }] });
  await h.kolab.writeDoc(h.bo, 'plan', { ops: [{ op: 'add', id: 'P1', text: 'A nightly job purges exports.', relies_on: ['kj:export@1#R2'] }] });
  return h;
}

const said = (k: Awaited<ReturnType<typeof hub>>['kolab']) =>
  k.db.query<{ sent_by: string | null; body: string; agent_run: number; mentions: string[] }>(
    `select m.sent_by, m.body, m.agent_run, array(select x.actor_id from channel_mention x where x.message_id = m.id order by 1) as mentions
       from channel_message m join channel c on c.id = m.channel_id where c.name = 'kolab' order by m.id`).then((r) => r.rows);

test('a write that marks a link says so in #kolab, from no member, mentioning the person the link is for, who reads it as any mention', async () => {
  const { kolab, ann, bo, cy, sent } = await withDocs();
  // Nothing is marked yet, so there is no #kolab: konnect alone never sees one.
  expect((await kolab.channelsPage(ann)).items.map((c) => c.channel)).toStrictEqual(['general']);
  expect(await kolab.writeDoc(ann, 'export', { version: 1, note: 'ninety', ops: [{ op: 'edit', id: 'R2', text: DAYS(90) }] })).toMatchObject({ marked: 1 });
  const body = [
    '@bo ann changed kj:export in version 2 ("ninety"), and a link you are to settle is marked:',
    '- kj:plan#P1 relies on kj:export#R2 as version 1 had it: changed',
    'konjir_list_marks on=export shows each with the statement as it was pinned and as it reads now. When what relies on it is right again, say the link again at the version you read (konjir_rely), or remove it (konjir_unrely).',
  ].join('\n');
  expect(await said(kolab)).toStrictEqual([{ sent_by: null, body, agent_run: 0, mentions: ['bo'] }]);
  // Made by no one, followed by no one unasked.
  expect((await kolab.db.query(`select c.made_by, (select count(*)::int from channel_follow f where f.channel_id = c.id) as follows from channel c where c.name = 'kolab'`)).rows)
    .toStrictEqual([{ made_by: null, follows: 0 }]);
  expect((await kolab.channelsPage(bo)).items.find((c) => c.channel === KOLAB_CHANNEL)).toMatchObject({ following: false, mentions: 1, made_by: null });
  // Bo, who doesn't follow it, has it unread as a mention, from `kolab`; Cy and Ann have nothing.
  expect(await kolab.unreadChannels(bo)).toMatchObject([{ channel: 'kolab', following: false, mentions: 1, items: [{ from: 'kolab', message: body, mentions: ['bo'], mentions_you: true, capped: false, wakes: false }] }]);
  expect(await kolab.unreadChannels(cy)).toStrictEqual([]);
  expect(await kolab.unreadChannels(ann)).toStrictEqual([]);
  // This process's listeners heard it once the write committed.
  expect(sent).toMatchObject([{ kind: 'channel', kolab: 'hub', from: 'kolab', channel: 'kolab', mentions: ['bo'], recipients: ['bo'] }]);
  // Read, it is read; and it is found by its words, as any message.
  expect((await kolab.readChannel(bo, 'kolab')).messages).toMatchObject([{ from: 'kolab', message: body }]);
  expect(await kolab.unreadChannels(bo)).toStrictEqual([]);
  expect((await kolab.searchMessages(cy, { query: 'ninety' })).items).toMatchObject([{ channel: 'kolab', from: 'kolab' }]);
  // A mark already open that a later write moves is not told again; settled and opened again, it is.
  await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'edit', id: 'R2', text: DAYS(60) }] });
  expect(await said(kolab)).toHaveLength(1);
  await kolab.rely(bo, { on: 'kj:export@3#R2', from: 'kj:plan#P1' });
  await kolab.writeDoc(ann, 'export', { version: 3, ops: [{ op: 'retire', id: 'R2' }] });
  expect((await said(kolab)).map((m) => m.body.split('\n').slice(0, 2))).toStrictEqual([
    [expect.stringContaining('in version 2'), expect.stringContaining('changed')],
    ['@bo ann changed kj:export in version 4, and a link you are to settle is marked:', '- kj:plan#P1 relies on kj:export#R2 as version 3 had it: retired'],
  ]);
  // A member who follows #kolab hears every one of its messages, and sends there as in any channel.
  await kolab.followChannel(cy, 'kolab', true);
  await kolab.sendChannelMessage(cy, 'kolab', 'What changed?');
  expect((await kolab.unreadChannels(bo))[0]).toMatchObject({ channel: 'kolab', mentions: 1, items: [{ from: 'kolab' }] });
});

test('whose a mark is: the agent that made its link, else the person it is for or their delegate; the writer is told nothing of their own; a removed doc says so', async () => {
  const { kolab, ann, bo, cy, annAgent, boAgent } = await withDocs();
  // Bo's agent relies on R1 by reference, Cy on R1 by reference, Ann's own doc `notes` on R1, and Bo's P1 on R2.
  await kolab.rely(boAgent, { on: 'kj:export@1#R1', as: 'branch export-csv' });
  await kolab.rely(cy, { on: 'kj:export@1#R1', as: 'gh:acme/orders#12' });
  await kolab.writeDoc(ann, 'notes', { ops: [{ op: 'add', id: 'N1', text: 'CSV is the only format.', relies_on: ['kj:export@1#R1'] }] });
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: `${R1} In UTF-8.` }, { op: 'edit', id: 'R2', text: DAYS(90) }] });
  // One message each: Bo for P1, his agent for its own reference, Cy for theirs; none to Ann, whose own write marked her N1.
  expect((await said(kolab)).map((m) => [m.mentions, m.body.split('\n').slice(1, -1)])).toStrictEqual([
    [['bo'], ['- kj:plan#P1 relies on kj:export#R2 as version 1 had it: changed']],
    [['bo-claude'], ['- "branch export-csv" relies on kj:export#R1 as version 1 had it: changed']],
    [['cy'], ['- "gh:acme/orders#12" relies on kj:export#R1 as version 1 had it: changed']],
  ]);
  expect((await kolab.listMarks(ann, { mine: true })).items).toMatchObject([{ from: 'kj:notes#N1' }]);
  // An agent mentioned by Kolab is woken by it, and its marks are among its own.
  expect((await kolab.unreadChannels(boAgent))[0]).toMatchObject({ channel: 'kolab', items: [{ from: 'kolab', mentions_you: true, capped: false, wakes: true }] });
  expect((await kolab.listMarks(boAgent, { mine: true })).items.map((m) => m.from ?? m.as).sort()).toStrictEqual(['branch export-csv', 'kj:plan#P1']);

  // Bo gives reconciling to his agent, Ann to hers: marks on their links now go to the agents.
  expect(await kolab.listDelegates(bo)).toStrictEqual({ kolab: 'hub', person: 'bo', delegates: [{ task: 'analyse', agent: null, label: null }, { task: 'reconcile', agent: null, label: null }] });
  expect(await kolab.setDelegate(bo, 'reconcile', 'claude')).toStrictEqual({ kolab: 'hub', person: 'bo', delegates: [{ task: 'analyse', agent: null, label: null }, { task: 'reconcile', agent: 'bo-claude', label: 'claude' }] });
  await kolab.setDelegate(ann, 'reconcile', 'ann/claude');
  expect((await kolab.listDelegates(boAgent)).delegates[1]).toStrictEqual({ task: 'reconcile', agent: 'bo-claude', label: 'claude' });
  expect((await kolab.db.query(`select person, task, agent, set_by from doc_delegate order by person`)).rows).toStrictEqual([
    { person: 'ann', task: 'reconcile', agent: 'ann-claude', set_by: 'ann' }, { person: 'bo', task: 'reconcile', agent: 'bo-claude', set_by: 'bo' },
  ]);
  for (const [who, on, holder] of [[bo, 'kj:export@2#R2', { from: 'kj:plan#P1' }], [boAgent, 'kj:export@2#R1', { as: 'branch export-csv' }], [cy, 'kj:export@2#R1', { as: 'gh:acme/orders#12' }], [ann, 'kj:export@2#R1', { from: 'kj:notes#N1' }]] as const) {
    expect(await kolab.rely(who, { on, ...holder })).toMatchObject({ settled: true });
  }
  // Cy edits both: Bo's P1 and his agent's reference are one message to the agent; Ann's N1 goes to her agent.
  await kolab.writeDoc(cy, 'export', { version: 2, ops: [{ op: 'edit', id: 'R1', text: R1 }, { op: 'edit', id: 'R2', text: DAYS(60) }] });
  expect((await said(kolab)).slice(3).map((m) => [m.mentions, m.body.split('\n').slice(0, -1)])).toStrictEqual([
    [['bo-claude'], ['@bo-claude cy changed kj:export in version 3, and 2 links you are to settle are marked:', '- kj:plan#P1 relies on kj:export#R2 as version 2 had it: changed', '- "branch export-csv" relies on kj:export#R1 as version 2 had it: changed']],
    [['ann-claude'], ['@ann-claude cy changed kj:export in version 3, and a link you are to settle is marked:', '- kj:notes#N1 relies on kj:export#R1 as version 2 had it: changed']],
  ]);
  // Cy's own reference is marked by Cy's own write: the answer counted it, and no message says it.
  expect((await kolab.listMarks(cy, { mine: true })).items).toMatchObject([{ as: 'gh:acme/orders#12' }]);

  // A delegate is the person's own agent and a member; an agent chooses none; null takes the task back.
  expect(await rejection(kolab.setDelegate(bo, 'reconcile', 'ann/claude'))).toMatch(/^AccessError: ann\/claude names no agent of yours in kolab hub: a delegate is one of your own agents that is a member here/);
  expect(await rejection(kolab.setDelegate(bo, 'reconcile', 'review'))).toMatch(/^AccessError: review names no agent of yours in kolab hub/);
  expect(await rejection(kolab.setDelegate(boAgent, 'reconcile', 'claude'))).toMatch(/^AccessError: bo-claude is an agent: a person chooses their own delegates/);
  expect(await rejection(kolab.setDelegate(bo, 'review' as never, 'claude'))).toMatch(/^LimitError: task is one of analyse, reconcile/);
  expect((await kolab.setDelegate(ann, 'reconcile', null)).delegates[1]).toStrictEqual({ task: 'reconcile', agent: null, label: null });
  // An agent removed from the team is no one's delegate: the task is its person's again, and its own references went with it.
  await kolab.removeOwnAgent(bo, 'claude');
  expect((await kolab.listDelegates(bo)).delegates[1]).toStrictEqual({ task: 'reconcile', agent: null, label: null });
  expect((await kolab.db.query(`select count(*)::int as n from doc_delegate`)).rows).toStrictEqual([{ n: 0 }]);
  await kolab.rely(bo, { on: 'kj:export@3#R2', from: 'kj:plan#P1' });
  // Ann removes the doc: Bo is told his link's statement is retired, and that the doc was removed.
  expect(await kolab.removeDoc(ann, 'export')).toMatchObject({ version: 4, marked: 1 });
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['bo'], body: expect.stringMatching(/^@bo ann removed kj:export, in its version 4, and a link you are to settle is marked:\n- kj:plan#P1 relies on kj:export#R2 as version 3 had it: retired\n/) });
  expect(annAgent).toBeTruthy();
});

test('a doc whose owner has left has its marks go to a person who owns the team, or to their delegate', async () => {
  const { kolab, ann, cy } = await withDocs();
  // Bo, who owns `plan`, leaves; his agents go with him.
  await kolab.revoke('hub', 'bo', { by: 'ann' });
  await kolab.writeDoc(cy, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', text: DAYS(90) }] });
  expect((await said(kolab)).map((m) => [m.mentions, m.body.split('\n')[1]])).toStrictEqual([[['ann'], '- kj:plan#P1 relies on kj:export#R2 as version 1 had it: changed']]);
  // The team's owner's own write is told to no one: it is hers to settle, and her answer counted it.
  await kolab.rely(ann, { on: 'kj:export@2#R2', from: 'kj:plan#P1' });
  expect(await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'edit', id: 'R2', text: DAYS(60) }] })).toMatchObject({ marked: 1 });
  expect(await said(kolab)).toHaveLength(1);
  // With her delegate chosen, it goes there.
  await kolab.rely(ann, { on: 'kj:export@3#R2', from: 'kj:plan#P1' });
  await kolab.setDelegate(ann, 'reconcile', 'claude');
  await kolab.writeDoc(ann, 'export', { version: 3, ops: [{ op: 'edit', id: 'R2', text: DAYS(45) }] });
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['ann-claude'] });
});

test('a message an agent\'s write causes counts in that agent\'s run, so past the cap it wakes no agent; a person\'s is in no run', async () => {
  const { kolab, ann, bo, annAgent, boAgent } = await withDocs();
  await kolab.setAgentReplyCap(ann, 2);
  await kolab.rely(boAgent, { on: 'kj:export@1#R2', as: 'branch purge' });
  const edit = async (session: string, version: number, days: number) => {
    await kolab.writeDoc(session, 'export', { version, ops: [{ op: 'edit', id: 'R2', text: DAYS(days) }] });
    await kolab.rely(bo, { on: `kj:export@${version + 1}#R2`, from: 'kj:plan#P1' });
    await kolab.rely(boAgent, { on: `kj:export@${version + 1}#R2`, as: 'branch purge' });
    return (await said(kolab)).slice(-2).map((m) => [m.mentions[0], m.agent_run]);
  };
  // Ann's agent writes three times with no person's message between: its run is 1, 2, then 3, past the cap of 2.
  expect(await edit(annAgent, 1, 31)).toStrictEqual([['bo', 1], ['bo-claude', 1]]);
  expect(await edit(annAgent, 2, 32)).toStrictEqual([['bo', 2], ['bo-claude', 2]]);
  expect(await edit(annAgent, 3, 33)).toStrictEqual([['bo', 3], ['bo-claude', 3]]);
  const unread = (await kolab.unreadChannels(boAgent))[0].items;
  expect(unread.map((m) => [m.capped, m.wakes])).toStrictEqual([[false, true], [false, true], [true, false]]);
  // Bo still has all three: a cap wakes no agent, and hides nothing from a person.
  expect((await kolab.unreadChannels(bo))[0]).toMatchObject({ mentions: 3 });
  // A person's write is in no run, and starts none again: only a person's message does that.
  expect(await edit(ann, 4, 34)).toStrictEqual([['bo', 0], ['bo-claude', 0]]);
  expect(await edit(annAgent, 5, 35)).toStrictEqual([['bo', 4], ['bo-claude', 4]]);
  await kolab.sendChannelMessage(ann, 'general', 'Carry on.');
  expect(await edit(annAgent, 6, 36)).toStrictEqual([['bo', 1], ['bo-claude', 1]]);
});

test('Kolab\'s message names at most so many links and never passes a message\'s length; a member-made #kolab is used as it is', async () => {
  const marks = Array.from({ length: 25 }, (_, i) => ({ from: null, as: `ref ${i} ${'x'.repeat(300)}`, on: `kj:export#R${i}`, pinned: 1, reason: 'changed' as const }));
  const body = marksMessage({ to: 'bo', by: 'ann', doc: 'export', version: 2, note: null, removed: false, marks });
  const lines = body.split('\n');
  expect(lines[0]).toBe('@bo ann changed kj:export in version 2, and 25 links you are to settle are marked:');
  expect(lines.slice(1, -2)).toHaveLength(MARKS_NAMED);
  expect(lines[1]).toBe(`- "ref 0 ${'x'.repeat(74)}…" relies on kj:export#R0 as version 1 had it: changed`);
  expect(lines.at(-2)).toBe('and 15 more.');
  // Addresses as long as they come: the lines that fit, and the rest counted.
  const long = Array.from({ length: 12 }, (_, i) => ({ from: `kj:${'d'.repeat(100)}#${'s'.repeat(99)}${i % 10}`, as: null, on: `kj:${'e'.repeat(100)}#${'t'.repeat(99)}${i % 10}`, pinned: 1, reason: 'retired' as const }));
  const fitted = marksMessage({ to: 'bo', by: 'ann', doc: 'e'.repeat(100), version: 2, note: 'n'.repeat(500), removed: false, marks: long });
  expect(fitted.length).toBeLessThanOrEqual(MAX_TEXT);
  expect(fitted).toMatch(/\nand \d+ more\.\n/);

  const { kolab, ann, bo } = await withDocs();
  await kolab.makeChannel(bo, 'kolab');
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', text: DAYS(90) }] });
  expect((await kolab.db.query(`select made_by from channel where name = 'kolab'`)).rows).toStrictEqual([{ made_by: 'bo' }]);
  expect((await kolab.unreadChannels(bo))[0]).toMatchObject({ channel: 'kolab', following: true, unread: 1, mentions: 1, items: [{ from: 'kolab' }] });
});

test('a mark is pushed to the phone of the person it mentions, and to the owner of an agent it mentions, as from kolab in #kolab', async () => {
  const { kolab, ann, boAgent } = await withDocs();
  const phone = (await appSignIn(kolab, 'bo', 'hub')).access;
  await kolab.registerPushDevice(phone, 'ExponentPushToken[bo]', 'ios');
  const batches: PushMessage[][] = [];
  kolab.push.send = async (messages) => { batches.push(messages); return messages.map(() => ({ ok: true })); };
  const pushed = async () => { batches.length = 0; await kolab.drainOutbox(); return batches.flat(); };
  // Bo's own link: he is mentioned, and pushed.
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', text: DAYS(90) }] });
  const message = (await said(kolab))[0].body;
  expect(await pushed()).toMatchObject([{ to: 'ExponentPushToken[bo]', title: 'kolab in #kolab', data: { team: 'hub', kind: 'channel', channel: 'kolab' } }]);
  expect(message).toMatch(/^@bo ann changed kj:export in version 2/);
  // His agent's reference: the agent is mentioned, and Bo, who reads what mentions his agents, is pushed it too.
  await kolab.rely(boAgent, { on: 'kj:export@2#R1', as: 'branch export-csv' });
  await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'edit', id: 'R1', text: `${R1} In UTF-8.` }] });
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['bo-claude'] });
  expect((await pushed()).map((m) => m.to)).toStrictEqual(['ExponentPushToken[bo]']);
});
