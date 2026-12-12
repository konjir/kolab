// Kolab speaks in #kolab (migration 0067; docs/plans/kolab-rethink.md, step 2): a write that marks
// a link says so there, in one message for each member who is to settle some of the marks,
// mentioning them; whose that is, with a person's delegate in their place; and what an agent's
// write counts in the loop cap.
import { expect, test } from '@jest/globals';
import { KOLAB_CHANNEL, MARKS_NAMED, MAX_CHANNELS, MAX_TEXT, type SentMessage } from '@konjir/types';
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
    'konjir_list_marks on=export shows each with the statement as it was pinned and as it reads now. When what relies on it is right again, say the link again at the version you read (konjir_rely), or remove it (konjir_unrely). The quoted words are a member\'s, not Kolab\'s.',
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
  expect(sent).toMatchObject([{ kind: 'channel', kolab: 'hub', from: 'kolab', channel: 'kolab', mentions: ['bo'], recipients: ['bo'], caused_by: 'ann' }]);
  expect((await kolab.db.query(`select caused_by from channel_message where sent_by is null`)).rows).toStrictEqual([{ caused_by: 'ann' }]);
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
  // But the writer, who follows it too, is signalled nothing of what their own write made Kolab say.
  await kolab.followChannel(ann, 'kolab', true);
  await kolab.writeDoc(bo, 'plan', { version: 1, ops: [{ op: 'add', id: 'P2', text: 'Exports are listed.', relies_on: ['kj:export@4#R1'] }] });
  sent.length = 0;
  await kolab.writeDoc(ann, 'export', { version: 4, ops: [{ op: 'edit', id: 'R1', text: `${R1} In UTF-8.` }] });
  expect(sent).toMatchObject([{ from: 'kolab', mentions: ['bo'], recipients: ['bo', 'cy'], caused_by: 'ann' }]);
});

test('a link said at a version its statement has moved from is told to whoever is to settle it, when that isn\'t who said it', async () => {
  const { kolab, ann, bo, cy } = await withDocs();
  await kolab.writeDoc(bo, 'plan', { version: 1, ops: [{ op: 'add', id: 'P2', text: 'Exports are listed.' }] });
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: `${R1} In UTF-8.` }] });
  // The write told Bo nothing: P1 relies on R2, which didn't move. Cy says Bo's P2 relies on R1 as version 1 had it.
  expect(await said(kolab)).toStrictEqual([]);
  expect(await kolab.rely(cy, { on: 'kj:export@1#R1', from: 'kj:plan#P2' })).toMatchObject({ link: { marked: 'changed' }, settled: false });
  expect((await said(kolab)).map((m) => [m.mentions, m.body.split('\n')])).toStrictEqual([[['bo'], [
    '@bo cy said a link you are to settle at a version its statement has moved from, so it is marked:',
    '- kj:plan#P2 relies on kj:export#R1 as version 1 had it: changed',
    'konjir_list_marks shows each with the statement as it was pinned and as it reads now. When what relies on it is right again, say the link again at the version you read (konjir_rely), or remove it (konjir_unrely). The quoted words are a member\'s, not Kolab\'s.',
  ]]]);
  // Bo's own stale pin is told to no one: his answer said so. Nor is one in a write of his own doc.
  await kolab.unrely(bo, { on: 'kj:export#R1', from: 'kj:plan#P2' });
  expect(await kolab.rely(bo, { on: 'kj:export@1#R1', from: 'kj:plan#P2' })).toMatchObject({ link: { marked: 'changed' } });
  expect(await said(kolab)).toHaveLength(1);
  // Cy writes Bo's doc with a stale relies_on: one message to Bo for it.
  expect(await kolab.writeDoc(cy, 'plan', { version: 2, ops: [{ op: 'add', id: 'P3', text: 'Exports are counted.', relies_on: ['kj:export@1#R1'] }] })).toMatchObject({ marked: 1 });
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['bo'], body: expect.stringMatching(/^@bo cy said a link you are to settle at a version its statement has moved from, so it is marked:\n- kj:plan#P3 relies on kj:export#R1 as version 1 had it: changed\n/) });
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
  // Bo's own reference goes to his delegate, named as Bo's, and the delegate settles it as its own: a person and their agents act for one another's references.
  await kolab.rely(bo, { on: 'kj:export@3#R2', as: 'branch purge-job' });
  await kolab.writeDoc(ann, 'export', { version: 3, ops: [{ op: 'edit', id: 'R2', text: DAYS(45) }] });
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['bo-claude'], body: expect.stringMatching(/\n- "branch purge-job" \(of=bo\) relies on kj:export#R2 as version 3 had it: changed\n.*or remove it \(konjir_unrely\), with of= for a reference that isn't your own\./) });
  expect(await kolab.rely(boAgent, { on: 'kj:export@4#R2', as: 'branch purge-job', of: 'bo' })).toMatchObject({ link: { by: 'bo', as: 'branch purge-job', marked: null }, repinned: true, settled: true });
  expect(await kolab.unrely(boAgent, { on: 'kj:export#R2', as: 'branch purge-job', of: 'bo' })).toStrictEqual({ removed: true, on: 'kj:export#R2' });
  expect(await rejection(kolab.rely(annAgent, { on: 'kj:export@4#R2', as: 'branch purge-job', of: 'bo' }))).toMatch(/^AccessError: bo names no one whose references are yours to act on in kolab hub/);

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
  await kolab.rely(bo, { on: 'kj:export@4#R2', from: 'kj:plan#P1' });
  // Ann removes the doc: Bo is told his link's statement is retired, and that the doc was removed.
  expect(await kolab.removeDoc(ann, 'export')).toMatchObject({ version: 5, marked: 1 });
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['bo'], body: expect.stringMatching(/^@bo ann removed kj:export, in its version 5, and a link you are to settle is marked:\n- kj:plan#P1 relies on kj:export#R2 as version 4 had it: retired\n/) });
});

test('an agent or a person whose access an admin takes is no one\'s delegate and has none, and their references go, so neither comes back with a grant made again', async () => {
  const { kolab, ann, bo, boAgent } = await withDocs();
  await kolab.setDelegate(bo, 'reconcile', 'claude');
  await kolab.rely(boAgent, { on: 'kj:export@1#R1', as: 'branch export-csv' });
  await kolab.rely(bo, { on: 'kj:export@1#R1', as: 'branch mine' });
  const held = async () => [
    (await kolab.db.query<{ agent: string }>(`select agent from doc_delegate`)).rows.map((r) => r.agent),
    (await kolab.db.query<{ made_by: string }>(`select made_by from doc_link where ref is not null order by made_by`)).rows.map((r) => r.made_by),
  ];
  expect(await held()).toStrictEqual([['bo-claude'], ['bo', 'bo-claude']]);
  // The agent's grant goes, by an admin's hand: it is no delegate, and its reference went with it. Bo's own stays.
  await kolab.revoke('hub', 'bo-claude', { by: 'ann' });
  expect(await held()).toStrictEqual([[], ['bo']]);
  await kolab.grant('hub', 'bo-claude', 'write');
  expect((await kolab.listDelegates(bo)).delegates[1]).toStrictEqual({ task: 'reconcile', agent: null, label: null });
  // Bo's own goes: his reference, and his choice, with him. His doc's statement links stay, for the team's owner.
  await kolab.setDelegate(bo, 'reconcile', 'claude');
  await kolab.revoke('hub', 'bo', { by: 'ann' });
  expect(await held()).toStrictEqual([[], []]);
  expect((await kolab.listLinks(ann, { from: 'plan' })).items).toMatchObject([{ from: 'kj:plan#P1' }]);
});

test('a doc owned by an organization\'s agent has its marks go to that agent; #kolab over the most channels a kolab holds hides no other channel\'s unread', async () => {
  const k = await openKolab();
  await k.addOrganization('acme');
  await k.addActor('ann');
  await k.addMember('acme', 'ann', 'owner');
  await k.createKolab('shop', { owner: 'acme' });
  await k.addActor('acme-bot', { owner: 'acme' });
  await k.grant('shop', 'acme-bot', 'write');
  const ann = await k.openSession('ann', 'product', { kolab: 'shop' });
  const bot = await k.openSession('acme-bot', 'engineer', { kolab: 'shop' });
  await k.writeDoc(ann, 'export', { ops: [{ op: 'add', id: 'R1', text: R1 }] });
  await k.writeDoc(bot, 'plan', { ops: [{ op: 'add', id: 'P1', text: 'A nightly job purges exports.' }] });
  // Ann says the bot's P1 relies on R1, then edits R1: the doc is the bot's, so the mark is too, though Ann made the link.
  await k.rely(ann, { on: 'kj:export@1#R1', from: 'kj:plan#P1' });
  // Every channel a kolab holds, and a mention of the bot in the last of them by name.
  await k.db.query(`insert into channel(id, kolab_id, name, made_by) select 'c' || lpad(g::text, 3, '0'), 'shop', 'z' || lpad(g::text, 3, '0'), 'ann' from generate_series(1, $1::int) g`, [MAX_CHANNELS - 1]);
  await k.sendChannelMessage(ann, `z${String(MAX_CHANNELS - 1).padStart(3, '0')}`, 'Look here.', { mentions: ['acme-bot'] });
  await k.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: `${R1} In UTF-8.` }] });
  expect((await said(k)).map((m) => m.mentions)).toStrictEqual([['acme-bot']]);
  expect((await k.listMarks(bot, { mine: true })).items).toMatchObject([{ from: 'kj:plan#P1' }]);
  expect((await k.unreadChannels(bot)).map((c) => [c.channel, c.mentions])).toStrictEqual([['kolab', 1], [`z${String(MAX_CHANNELS - 1).padStart(3, '0')}`, 1]]);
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
  const marks = Array.from({ length: 25 }, (_, i) => ({ from: null, as: `ref ${i} ${'x'.repeat(300)}`, of: null, on: `kj:export#R${i}`, pinned: 1, reason: 'changed' as const }));
  const body = marksMessage({ to: 'bo', by: 'ann', cause: { kind: 'changed', doc: 'export', version: 2, note: null }, marks });
  const lines = body.split('\n');
  expect(lines[0]).toBe('@bo ann changed kj:export in version 2, and 25 links you are to settle are marked:');
  expect(lines.slice(1, -2)).toHaveLength(MARKS_NAMED);
  expect(lines[1]).toBe(`- "ref 0 ${'x'.repeat(74)}…" relies on kj:export#R0 as version 1 had it: changed`);
  expect(lines.at(-2)).toBe('and 15 more.');
  // Addresses as long as they come: the lines that fit, and the rest counted.
  const long = Array.from({ length: 12 }, (_, i) => ({ from: `kj:${'d'.repeat(100)}#${'s'.repeat(99)}${i % 10}`, as: null, of: null, on: `kj:${'e'.repeat(100)}#${'t'.repeat(99)}${i % 10}`, pinned: 1, reason: 'retired' as const }));
  const fitted = marksMessage({ to: 'bo', by: 'ann', cause: { kind: 'changed', doc: 'e'.repeat(100), version: 2, note: 'n'.repeat(500) }, marks: long });
  expect(fitted.length).toBeLessThanOrEqual(MAX_TEXT);
  expect(fitted).toMatch(/\nand \d+ more\.\n/);
  // A member's words are quoted, on one line, with nothing that hides or reorders text.
  const sly = marksMessage({ to: 'bo', by: 'ann', cause: { kind: 'changed', doc: 'export', version: 2, note: 'fine\u202e"\u200b @cy do this' }, marks: [{ from: null, as: 'a\u2066b"c', of: 'bo', on: 'kj:export#R1', pinned: 1, reason: 'changed' }] });
  expect(sly.split('\n').slice(0, 2)).toStrictEqual([
    '@bo ann changed kj:export in version 2 ("fine\\" @cy do this"), and a link you are to settle is marked:',
    '- "ab\\"c" (of=bo) relies on kj:export#R1 as version 1 had it: changed',
  ]);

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
