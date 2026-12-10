// A question an agent asks its owner from where it runs, answered from another device (migration
// 0063; docs/plans/konnect-feature-gaps.md, "Answering a question from elsewhere"). The question
// and its answer are sealed with a pairing code Kolab never has, so these tests hold what Kolab
// can: that only a person's agent asks, only its person lists and answers, only the asker reads
// the answer, once; that a question lapses in an hour and its sealed text with it; the limits; the
// push, which says who asks and where and never what; and that nothing outlives the account, the
// agent or the team.
import { expect, test } from '@jest/globals';
import { MAX_OPEN_QUESTIONS, MAX_QUESTIONS_PER_AGENT_HOUR, MAX_QUESTION_PUSHES_PER_HOUR, MAX_QUESTION_SEALED, MAX_QUESTIONS_PER_HOUR, QUESTION_KEPT_S, isInboxEvent, type KolabEvent } from '@konjir/types';
import type { PushMessage } from '@konjir/engine';
import { appSignIn, openKolab, rejection, testStore, type TestKolab } from '@konjir/engine/testing';

const ref = (n: number) => n.toString(16).padStart(32, '0');
/** Text shaped as konnect seals it: a version, a nonce, a body and a tag. */
const sealed = (body = 'QUJD') => `k1.${'n'.repeat(16)}.${body}.${'t'.repeat(22)}`;
const token = (n: string) => `ExponentPushToken[${n}]`;

/**
 * Ann owns `hub`; Bo is its Admin; each has agents there. Acme is an organization with an agent of
 * its own, in a team of its own. Ann and Bo are signed in through konnect's app, with push on.
 */
async function hub(store?: Awaited<ReturnType<typeof testStore>>) {
  const k = await openKolab(store);
  for (const id of ['ann', 'bo']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.addActor('ann-codex', { owner: 'ann' });
  await k.addActor('ann-pi', { owner: 'ann' });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.addOrganization('acme');
  await k.addActor('acme-bot', { owner: 'acme' });
  await k.createKolab('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'admin');
  for (const a of ['ann-claude', 'ann-codex', 'ann-pi', 'bo-claude']) await k.grant('hub', a, 'write');
  // Ann hosts `studio` in hub, and Bo `den`.
  await hosts(k, 'hub', 'ann', 'studio');
  await hosts(k, 'hub', 'bo', 'den');
  await k.createKolab('acme-hub', { owner: 'acme' });
  await k.grant('acme-hub', 'acme-bot', 'write');
  const open = (who: string, kolab = 'hub') => k.openSession(who, 'engineer', { kolab });
  const batches: PushMessage[][] = [];
  k.push.send = async (messages) => { batches.push(messages); return messages.map(() => ({ ok: true as const })); };
  const pushed = async (listening: string[] = []) => {
    k.push.listening = () => listening;
    batches.length = 0;
    await k.drainOutbox();
    return batches.flat();
  };
  return {
    kolab: k, pushed, ann: (await appSignIn(k, 'ann', 'hub')).access, bo: (await appSignIn(k, 'bo', 'hub')).access,
    annAgent: await open('ann-claude'), annCodex: await open('ann-codex'), annPi: await open('ann-pi'), boAgent: await open('bo-claude'), orgAgent: await open('acme-bot', 'acme-hub'),
  };
}
/** `owner` hosts a machine `name` in `kolab`, as konnect host run leaves it. */
const hosts = (k: TestKolab, kolab: string, owner: string, name: string) => k.db.query(
  `insert into kolab_host(kolab_id, owner, name, instance, public_key, started_at, seen_at) values ($1, $2, $3, $4, $5, now(), now())`, [kolab, owner, name, 'a'.repeat(16), 'A'.repeat(43)]);
const age = (k: TestKolab, interval: string) => k.db.exec(`update agent_question set asked_at = asked_at - interval '${interval}'`);
const rows = async (k: TestKolab, where = 'true') => Number((await k.db.query<{ n: string }>(`select count(*) as n from agent_question where ${where}`)).rows[0].n);
const AT = expect.any(String);

test('an agent asks, its person lists and answers, and the agent reads the answer once; then the question is gone and nothing sealed is left', async () => {
  const { kolab, ann, annAgent } = await hub();
  expect(await kolab.listQuestions(ann)).toStrictEqual({ questions: [] });
  expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'gone' });
  const asked = await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed('UQ') });
  expect(asked).toStrictEqual({ asked_at: AT, expires_at: AT });
  expect(new Date(asked.expires_at).getTime() - new Date(asked.asked_at).getTime()).toBe(QUESTION_KEPT_S * 1000);
  expect(await kolab.listQuestions(ann)).toStrictEqual({ questions: [{ agent: 'ann-claude', host: 'studio', ref: ref(1), sealed: sealed('UQ'), asked_at: asked.asked_at, expires_at: asked.expires_at }] });
  expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'open' });

  expect(await kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: sealed('QQ') })).toStrictEqual({ answered: true });
  // Answered, it leaves her list; a second answer is refused.
  expect(await kolab.listQuestions(ann)).toStrictEqual({ questions: [] });
  expect(await rejection(kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: sealed('Qg') }))).toMatch(/LimitError: that question was answered already: an answer is given once/);
  expect((await kolab.db.query(`select answered_by from agent_question`)).rows).toStrictEqual([{ answered_by: 'ann' }]);
  expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'answered', sealed: sealed('QQ') });
  // Read, it is closed: nothing sealed is kept, and the row stays only for the hour's counts.
  expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'gone' });
  expect((await kolab.db.query(`select sealed, answer_sealed, closed_by from agent_question`)).rows).toStrictEqual([{ sealed: null, answer_sealed: null, closed_by: 'ann-claude' }]);
  expect(await rejection(kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: sealed() }))).toMatch(/TenancyError: there is no such question waiting in your team/);
  // Its ref isn't asked again within the hour.
  expect(await rejection(kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() }))).toMatch(/asked a question with that ref already/);
  // Another agent of hers may use the same ref: a ref is the asker's own.
  await kolab.askQuestion((await hubSession(kolab, 'ann-codex')), { host: 'studio', ref: ref(1), sealed: sealed() });
});
const hubSession = async (k: TestKolab, who: string) => { await k.endSession({ actor: who }); return k.openSession(who, 'engineer', { kolab: 'hub' }); };

test('who may: only a person\'s agent asks, reads its answer and withdraws; only that person lists and answers; nobody reaches another\'s', async () => {
  const { kolab, ann, bo, annAgent, annCodex, boAgent, orgAgent } = await hub();
  const q = { host: 'studio', ref: ref(1), sealed: sealed() };
  // A person asks nothing, and an organization's agent has no person to ask.
  expect(await rejection(kolab.askQuestion(ann, q))).toMatch(/AccessError: ann is a person: only an agent asks its owner a question/);
  expect(await rejection(kolab.askQuestion(orgAgent, q))).toMatch(/AccessError: acme-bot is an organization's agent/);
  expect(await rejection(kolab.readAnswer(ann, ref(1)))).toMatch(/AccessError: ann is a person/);
  expect(await rejection(kolab.withdrawQuestion(ann, ref(1)))).toMatch(/AccessError: ann is a person/);
  await kolab.askQuestion(annAgent, q);

  // No agent lists or answers: not the asker, not another of the same person's, not another person's.
  for (const s of [annAgent, annCodex, boAgent, orgAgent]) {
    expect(await rejection(kolab.listQuestions(s))).toMatch(/AccessError: \S+ is an agent: only its person reads the questions its agents ask/);
    expect(await rejection(kolab.answerQuestion(s, { agent: 'ann-claude', ref: ref(1), sealed: sealed() }))).toMatch(/AccessError: \S+ is an agent: only its person answers a question it asks/);
  }
  // Bo, the team's Admin, sees none of Ann's, and can't answer hers by naming it.
  expect(await kolab.listQuestions(bo)).toStrictEqual({ questions: [] });
  expect(await rejection(kolab.answerQuestion(bo, { agent: 'ann-claude', ref: ref(1), sealed: sealed() }))).toMatch(/there is no such question waiting in your team/);
  // Another agent, of the same person or another's, neither reads the answer nor withdraws it.
  await kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: sealed('QQ') });
  for (const s of [annCodex, boAgent]) {
    expect(await kolab.readAnswer(s, ref(1))).toStrictEqual({ state: 'gone' });
    expect(await kolab.withdrawQuestion(s, ref(1))).toStrictEqual({ withdrawn: false });
  }
  expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'answered', sealed: sealed('QQ') });

  // The database holds the same line, whatever the engine checked.
  const insert = (owner: string, agent: string) => kolab.db.exec(`insert into agent_question(kolab_id, owner, agent, host, ref, sealed) values ('hub', '${owner}', '${agent}', 'studio', '${ref(9)}', '${sealed()}')`);
  expect(await rejection(insert('acme', 'acme-bot'))).toMatch(/acme is no person/);
  expect(await rejection(insert('ann', 'bo-claude'))).toMatch(/bo-claude is no agent of ann/);
  expect(await rejection(insert('ann', 'ann'))).toMatch(/ann is no agent of ann/);
  expect(await rejection(kolab.db.exec(`update agent_question set owner = 'bo'`))).toMatch(/is no agent of bo/);
});

test('a question is asked in one team, and answered and read there alone', async () => {
  const { kolab, ann, annAgent } = await hub();
  await kolab.createKolab('lab', { owner: 'ann' });
  await kolab.grant('lab', 'ann-claude', 'write');
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
  const annLab = (await appSignIn(kolab, 'ann', 'lab')).access;
  expect(await kolab.listQuestions(annLab)).toStrictEqual({ questions: [] });
  expect(await rejection(kolab.answerQuestion(annLab, { agent: 'ann-claude', ref: ref(1), sealed: sealed() }))).toMatch(/there is no such question waiting in your team/);
  await kolab.endSession({ actor: 'ann-claude' });
  const agentLab = await kolab.openSession('ann-claude', 'engineer', { kolab: 'lab' });
  expect(await kolab.readAnswer(agentLab, ref(1))).toStrictEqual({ state: 'gone' });
  expect(await kolab.withdrawQuestion(agentLab, ref(1))).toStrictEqual({ withdrawn: false });
  expect((await kolab.listQuestions(ann)).questions).toHaveLength(1);
});

test('the asker withdraws its question, with an answer not yet read; its owner\'s list loses it', async () => {
  const { kolab, ann, annAgent } = await hub();
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(2), sealed: sealed() });
  await kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(2), sealed: sealed('QQ') });
  expect(await kolab.withdrawQuestion(annAgent, ref(1))).toStrictEqual({ withdrawn: true });
  expect(await kolab.withdrawQuestion(annAgent, ref(1))).toStrictEqual({ withdrawn: false });
  expect(await kolab.withdrawQuestion(annAgent, ref(2))).toStrictEqual({ withdrawn: true });
  expect(await kolab.readAnswer(annAgent, ref(2))).toStrictEqual({ state: 'gone' });
  expect(await kolab.listQuestions(ann)).toStrictEqual({ questions: [] });
  expect(await rows(kolab, 'sealed is not null or answer_sealed is not null')).toBe(0);
  expect(await rejection(kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: sealed() }))).toMatch(/there is no such question waiting/);
});

test('an hour on, a question is gone: nobody lists, answers, reads or withdraws it, and it is deleted at the next ask, anyone\'s', async () => {
  const { kolab, ann, annAgent, boAgent } = await hub();
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(2), sealed: sealed() });
  await kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(2), sealed: sealed('QQ') });
  await age(kolab, `${QUESTION_KEPT_S - 60} seconds`);
  expect((await kolab.listQuestions(ann)).questions.map((q) => q.ref)).toStrictEqual([ref(1)]);
  await age(kolab, '61 seconds');
  // Hidden from everyone, the answered one unread with it; still rows, since none of these deletes.
  expect(await kolab.listQuestions(ann)).toStrictEqual({ questions: [] });
  expect(await rejection(kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: sealed() }))).toMatch(/there is no such question waiting/);
  expect(await kolab.readAnswer(annAgent, ref(2))).toStrictEqual({ state: 'gone' });
  expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'gone' });
  expect(await kolab.withdrawQuestion(annAgent, ref(1))).toStrictEqual({ withdrawn: false });
  expect(await rows(kolab)).toBe(2);
  // Another person's agent asks: Ann's lapsed rows go with that sweep, sealed text and all.
  await kolab.askQuestion(boAgent, { host: 'den', ref: ref(3), sealed: sealed() });
  expect((await kolab.db.query(`select agent, ref from agent_question`)).rows).toStrictEqual([{ agent: 'bo-claude', ref: ref(3) }]);
  // And her own ask clears her own.
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(4), sealed: sealed() });
  await age(kolab, '2 hours');
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(5), sealed: sealed() });
  expect((await kolab.db.query(`select agent, ref from agent_question`)).rows).toStrictEqual([{ agent: 'ann-claude', ref: ref(5) }]);
});

test('reading an answer writes nothing until there is one to take: a poll leaves every row as it was', async () => {
  const { kolab, ann, annAgent } = await hub();
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
  const state = async () => (await kolab.db.query<{ xmin: string }>(`select xmin::text, ctid::text from agent_question`)).rows;
  const before = await state();
  for (let i = 0; i < 3; i++) expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'open' });
  expect(await kolab.readAnswer(annAgent, ref(9))).toStrictEqual({ state: 'gone' });
  expect(await state()).toStrictEqual(before);
  await kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: sealed('QQ') });
  expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'answered', sealed: sealed('QQ') });
  expect(await kolab.readAnswer(annAgent, ref(1))).toStrictEqual({ state: 'gone' });
});

test('a question names a machine its owner hosts in the team: any other name is refused, and pushes no one', async () => {
  const { kolab, ann, annAgent, boAgent, pushed } = await hub();
  await kolab.registerPushDevice(ann, token('a'), 'ios');
  // No machine of that name; Bo's machine, not hers; hers in another team.
  await kolab.createKolab('lab', { owner: 'ann' });
  await hosts(kolab, 'lab', 'ann', 'attic');
  for (const host of ['your-bank-says-pay', 'den', 'attic']) {
    expect(await rejection(kolab.askQuestion(annAgent, { host, ref: ref(1), sealed: sealed() }))).toMatch(new RegExp(`TenancyError: ann hosts no machine named ${host} in your team`));
  }
  expect(await rejection(kolab.askQuestion(boAgent, { host: 'studio', ref: ref(1), sealed: sealed() }))).toMatch(/bo hosts no machine named studio/);
  expect([await rows(kolab), (await kolab.db.query(`select 1 from outbox`)).rows.length, (await pushed()).length]).toStrictEqual([0, 0, 0]);
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
  expect((await pushed()).map((m) => m.title)).toStrictEqual(['ann/claude has a question on studio']);
});

test('an account deleted while its agent asks: the ask waits for the deletion, or the deletion for the ask, and nothing of theirs is left either way', async () => {
  for (const askFirst of [true, false]) {
    const { kolab, bo, boAgent } = await hub();
    await kolab.createKolab('solo', { owner: 'bo' });
    const q = { host: 'den', ref: ref(1), sealed: sealed() };
    const both = askFirst ? [kolab.askQuestion(boAgent, q), kolab.deleteOwnAccount(bo, 'bo')] : [kolab.deleteOwnAccount(bo, 'bo'), kolab.askQuestion(boAgent, q)];
    const [a, b] = await Promise.allSettled(both);
    const del = askFirst ? b : a;
    expect(del.status).toBe('fulfilled');
    expect(await rows(kolab)).toBe(0);
    expect((await kolab.db.query(`select 1 from actor where id = 'bo'`)).rows).toStrictEqual([]);
  }
}, 60_000);

test('what is kept is sealed text and nothing else, and each thing is held to its shape and its limits', async () => {
  const { kolab, ann, annAgent, annCodex, annPi, boAgent } = await hub();
  const no = async (p: Promise<unknown>, why: RegExp) => expect(await rejection(p)).toMatch(why);
  const ask = (over: Record<string, unknown>, s = annAgent) => kolab.askQuestion(s, { host: 'studio', ref: ref(1), sealed: sealed(), ...over } as never);
  for (const bad of ['Bash: rm -rf /', '', 'k1.short.QQ.tag', `k2.${'n'.repeat(16)}.QQ.${'t'.repeat(22)}`, `${sealed()}\n`, sealed('a b'), 7, null, undefined]) {
    await no(ask({ sealed: bad }), /LimitError: the question is sealed text, as konnect seals it/);
  }
  await no(ask({ sealed: sealed('A'.repeat(MAX_QUESTION_SEALED)) }), /at most 8,000 characters/);
  await ask({ sealed: sealed('A'.repeat(MAX_QUESTION_SEALED - sealed('').length)) });
  for (const bad of ['', 'A'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), 'g'.repeat(32), 5, null]) await no(ask({ ref: bad }), /LimitError: ref is the asker's own word/);
  for (const bad of ['', 'Studio', 'a b', 'x'.repeat(41), null]) await no(ask({ host: bad }), /is no host name/);
  await no(kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: 'allow' }), /LimitError: the answer is sealed text/);
  await no(kolab.answerQuestion(ann, { agent: '', ref: ref(1), sealed: sealed() }), /agent is the asking agent's name/);
  await no(kolab.readAnswer(annAgent, 'nope'), /ref is the asker's own word/);
  await no(kolab.withdrawQuestion(annAgent, 'nope'), /ref is the asker's own word/);
  // The database refuses the same, were the engine to let it by.
  await no(kolab.db.exec(`update agent_question set sealed = 'plain words'`), /agent_question_sealed_check/);
  await no(kolab.db.exec(`update agent_question set answer_sealed = 'allow', answered_at = now(), answered_by = 'ann'`), /agent_question_answer_sealed_check/);
  await no(kolab.db.exec(`update agent_question set closed_at = now(), closed_by = 'ann-claude'`), /agent_question_closed_is_empty/);
  await no(kolab.db.exec(`update agent_question set ref = 'x'`), /agent_question_ref_check/);
  await no(kolab.db.exec(`update agent_question set host = 'Bad Host'`), /agent_question_host_check/);

  // At most so many wait unanswered for one agent; another agent's are its own count.
  for (let i = 2; i <= MAX_OPEN_QUESTIONS; i++) await ask({ ref: ref(i) });
  await no(ask({ ref: ref(99) }), new RegExp(`LimitError: ann-claude has ${MAX_OPEN_QUESTIONS} questions waiting, the most one agent has at once \\(${MAX_OPEN_QUESTIONS}\\)`));
  await ask({ ref: ref(1) }, annCodex);
  // One closed makes room for one more, and so does one answered that its asker never read (a hook killed after its answer).
  await kolab.withdrawQuestion(annAgent, ref(2));
  await ask({ ref: ref(100) });
  await kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(3), sealed: sealed() });
  await ask({ ref: ref(101) });
  await no(ask({ ref: ref(102) }), /questions waiting/);

  // One agent asks so many times an hour, closed ones counted, and can't spend its owner's hour alone.
  await kolab.db.exec(`delete from agent_question`);
  const loop = async (s: string, from: number, n: number) => { for (let i = from; i < from + n; i++) { await ask({ ref: ref(i) }, s); await kolab.withdrawQuestion(s, ref(i)); } };
  await loop(annAgent, 1000, MAX_QUESTIONS_PER_AGENT_HOUR);
  await no(ask({ ref: ref(5000) }), new RegExp(`LimitError: ann-claude has asked ${MAX_QUESTIONS_PER_AGENT_HOUR} questions in the last hour, the most one agent asks \\(${MAX_QUESTIONS_PER_AGENT_HOUR}\\)`));
  await ask({ ref: ref(5000) }, annCodex);
  await kolab.withdrawQuestion(annCodex, ref(5000));
  // And a person's agents ask so many times an hour together; another person's hour is their own.
  await loop(annCodex, 2000, MAX_QUESTIONS_PER_AGENT_HOUR - 1);
  await loop(annPi, 3000, MAX_QUESTIONS_PER_AGENT_HOUR);
  expect(await rows(kolab, `owner = 'ann'`)).toBe(MAX_QUESTIONS_PER_HOUR);
  await kolab.db.exec(`delete from agent_question where agent = 'ann-pi' and ref = '${ref(3000)}'`);
  await ask({ ref: ref(3100) }, annPi);
  await kolab.db.exec(`update agent_question set agent = 'ann-codex' where agent = 'ann-pi' and ref = '${ref(3100)}'`);
  await no(ask({ ref: ref(3101) }, annPi), new RegExp(`LimitError: ann's agents have asked ${MAX_QUESTIONS_PER_HOUR} questions in the last hour, the most they ask together \\(${MAX_QUESTIONS_PER_HOUR}\\)`));
  await kolab.askQuestion(boAgent, { host: 'den', ref: ref(5000), sealed: sealed() });
  await age(kolab, '61 minutes');
  await ask({ ref: ref(5001) });
}, 120_000);

test('the owner is pushed that their agent has a question, and where: never what; under their choice for the agent, not while they listen, and a few times an hour at most', async () => {
  const { kolab, ann, bo, annAgent, annCodex, pushed } = await hub();
  await kolab.registerPushDevice(ann, token('a'), 'ios');
  await kolab.registerPushDevice(bo, token('b'), 'ios');
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed('c2VjcmV0') });
  expect((await kolab.db.query<{ payload: unknown }>(`select payload from outbox where kind = 'push'`)).rows).toStrictEqual([{ payload: { question: { agent: 'ann-claude', host: 'studio', ref: ref(1) } } }]);
  expect((await kolab.outboxJobs()).map((j) => j.subject)).toStrictEqual(['hub agent ann-claude']);
  const sent = await pushed();
  expect(sent).toStrictEqual([{
    to: token('a'), title: 'ann/claude has a question on studio', body: 'Answer it in konnect, on a device paired with that machine.', badge: 0, sound: 'default',
    data: { team: 'hub', kind: 'question', agent: 'ann-claude', host: 'studio', ref: ref(1) },
  }]);
  expect(JSON.stringify(sent)).not.toContain('c2VjcmV0');
  expect((await kolab.db.query(`select pushed from agent_question`)).rows).toStrictEqual([{ pushed: true }]);

  // Listening in the team, she sees it there: no push.
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(2), sealed: sealed() });
  expect(await pushed([(await kolab.sessionInfo(ann)).session])).toStrictEqual([]);
  // `never` for that agent sends none; her other agent's still come.
  await kolab.setNotificationPrefs(ann, { level: 'mentions_and_dms', agents: { claude: 'never' } });
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(3), sealed: sealed() });
  await kolab.askQuestion(annCodex, { host: 'studio', ref: ref(3), sealed: sealed() });
  expect((await pushed()).map((m) => m.title)).toStrictEqual(['ann/codex has a question on studio']);
  await kolab.setNotificationPrefs(ann, { level: 'mentions_and_dms', agents: { claude: 'stuck' } });
  // Level none: nothing.
  await kolab.setNotificationPrefs(ann, { level: 'none' });
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(4), sealed: sealed() });
  expect(await pushed()).toStrictEqual([]);
  await kolab.setNotificationPrefs(ann, { level: 'all' });
  // Answered or withdrawn before the job runs: nothing to tell.
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(5), sealed: sealed() });
  await kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(5), sealed: sealed() });
  expect(await pushed()).toStrictEqual([]);
  await kolab.db.exec(`delete from agent_question`);
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(6), sealed: sealed() });
  await kolab.withdrawQuestion(annAgent, ref(6));
  expect((await kolab.db.query(`select 1 from outbox where kind = 'push'`)).rows).toStrictEqual([]);

  // So many an hour for one agent, and no more: past it nothing is even queued.
  await kolab.db.exec(`delete from agent_question`);
  let n = 0;
  for (let i = 0; i < MAX_QUESTION_PUSHES_PER_HOUR + 2; i++) {
    await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(100 + i), sealed: sealed() });
    n += (await pushed()).length;
    await kolab.withdrawQuestion(annAgent, ref(100 + i));
  }
  expect(n).toBe(MAX_QUESTION_PUSHES_PER_HOUR);
  expect((await kolab.db.query(`select 1 from outbox where kind = 'push'`)).rows).toStrictEqual([]);
  // Her other agent's hour is its own.
  await kolab.askQuestion(annCodex, { host: 'studio', ref: ref(200), sealed: sealed() });
  expect(await pushed()).toHaveLength(1);
}, 120_000);

test('asking and withdrawing signal the owner, and an answer signals the asker: no one else', async () => {
  const { kolab, ann, annAgent } = await hub();
  const events: KolabEvent[] = [];
  kolab.onEvent((e) => { if (isInboxEvent(e)) events.push(e); });
  const next = () => events.splice(0);
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
  expect(next()).toStrictEqual([{ inbox: 'actor', kolab: 'hub', actor: 'ann' }]);
  await kolab.answerQuestion(ann, { agent: 'ann-claude', ref: ref(1), sealed: sealed() });
  expect(next()).toStrictEqual([{ inbox: 'actor', kolab: 'hub', actor: 'ann-claude' }]);
  await kolab.readAnswer(annAgent, ref(1));
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(2), sealed: sealed() });
  next();
  await kolab.withdrawQuestion(annAgent, ref(2));
  expect(next()).toStrictEqual([{ inbox: 'actor', kolab: 'hub', actor: 'ann' }]);
  await kolab.withdrawQuestion(annAgent, ref(2));
  expect(next()).toStrictEqual([]);
});

test('with push off nothing is queued, and the question waits all the same', async () => {
  const { kolab, ann, annAgent } = await hub();
  kolab.push.send = null;
  await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
  expect((await kolab.db.query(`select 1 from outbox`)).rows).toStrictEqual([]);
  expect((await kolab.listQuestions(ann)).questions).toHaveLength(1);
});

test('nothing outlives its agent, its owner\'s membership, its team or its owner\'s account', async () => {
  const each = async (gone: (h: Awaited<ReturnType<typeof hub>>) => Promise<unknown>, left = 0) => {
    const h = await hub();
    await h.kolab.registerPushDevice(h.ann, token('a'), 'ios');
    await h.kolab.askQuestion(h.annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
    await h.kolab.askQuestion(h.annCodex, { host: 'studio', ref: ref(2), sealed: sealed() });
    await h.kolab.askQuestion(h.boAgent, { host: 'den', ref: ref(3), sealed: sealed() });
    await gone(h);
    expect([await rows(h.kolab, `owner = 'ann' or agent like 'ann-%'`), Number((await h.kolab.db.query<{ n: string }>(
      `select count(*) as n from outbox where kind = 'push' and payload->'question'->>'agent' like 'ann-%'`)).rows[0].n)]).toStrictEqual([left, left]);
    return h;
  };
  // The agent archived: its questions, and its push, alone.
  await each((h) => h.kolab.archive({ actor: 'ann-claude' }), 1);
  // The agent removed from the team by its person.
  await each((h) => h.kolab.removeOwnAgent(h.ann, 'claude'), 1);
  // Its owner leaves the team: Bo's questions there, and their push, go; Ann's stay.
  const left = await each(async (h) => { await h.kolab.registerPushDevice(h.bo, token('b'), 'ios'); await h.kolab.askQuestion(h.boAgent, { host: 'den', ref: ref(4), sealed: sealed() }); await h.kolab.leaveKolab(h.bo); }, 2);
  expect([await rows(left.kolab, `owner = 'bo'`), (await left.kolab.db.query(`select 1 from outbox where payload->'question'->>'agent' = 'bo-claude'`)).rows.length]).toStrictEqual([0, 0]);
  // The team archived: everyone's there.
  const archived = await each((h) => h.kolab.archive({ kolab: 'hub' }));
  expect(await rows(archived.kolab)).toBe(0);
  // The team erased (it holds no documents).
  const erased = await each((h) => h.kolab.eraseOwnKolab(h.ann, 'hub'));
  expect(await rows(erased.kolab)).toBe(0);
  // The account deleted: hers go, Bo's stay.
  const h = await hub();
  await h.kolab.createKolab('solo', { owner: 'bo' });
  await h.kolab.grant('solo', 'bo-claude', 'write');
  await h.kolab.askQuestion(h.boAgent, { host: 'den', ref: ref(3), sealed: sealed() });
  await h.kolab.registerPushDevice(h.bo, token('b'), 'ios');
  await h.kolab.askQuestion((await hubSession(h.kolab, 'bo-claude')), { host: 'den', ref: ref(4), sealed: sealed() });
  await h.kolab.deleteOwnAccount(h.bo, 'bo');
  expect([await rows(h.kolab), (await h.kolab.db.query(`select 1 from outbox where kind = 'push'`)).rows.length]).toStrictEqual([0, 0]);
}, 120_000);

test('no question is left in a team that reads as archived, however it came to: the team, its owner\'s account or an organization archived; and asking elsewhere goes on', async () => {
  for (const how of ['team', 'owner', 'organization'] as const) {
    const { kolab, annAgent, boAgent } = await hub();
    // Bo has a team of his own, with a machine, to ask in after.
    await kolab.createKolab('solo', { owner: 'bo' });
    await kolab.grant('solo', 'bo-claude', 'write');
    await hosts(kolab, 'solo', 'bo', 'den');
    if (how === 'organization') {
      // An organization's team, where Ann's agent asks from her machine.
      await kolab.grant('acme-hub', 'ann', 'write');
      await kolab.grant('acme-hub', 'ann-claude', 'write');
      await hosts(kolab, 'acme-hub', 'ann', 'studio');
      await kolab.endSession({ actor: 'ann-claude' });
      await kolab.askQuestion(await kolab.openSession('ann-claude', 'engineer', { kolab: 'acme-hub' }), { host: 'studio', ref: ref(1), sealed: sealed() });
    } else {
      await kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
      await kolab.askQuestion(boAgent, { host: 'den', ref: ref(2), sealed: sealed() });
    }
    await age(kolab, '2 hours');
    await kolab.archive(how === 'team' ? { kolab: 'hub' } : how === 'owner' ? { actor: 'ann' } : { organization: 'acme' });
    expect([how, await rows(kolab)]).toStrictEqual([how, 0]);
    // The sweep of what lapsed meets nothing it can't delete.
    await kolab.endSession({ actor: 'bo-claude' });
    await kolab.askQuestion(await kolab.openSession('bo-claude', 'engineer', { kolab: 'solo' }), { host: 'den', ref: ref(3), sealed: sealed() });
    expect(await rows(kolab)).toBe(1);
  }
}, 60_000);

test('a lapsed question that is in an archived team all the same is passed over: nobody else\'s ask fails for it, nor its own person\'s elsewhere', async () => {
  const { kolab, annCodex, boAgent } = await hub();
  // Put there past the trigger that refuses it, as an ask under way while its team was archived once could.
  await kolab.createKolab('old', { owner: 'ann' });
  await kolab.archive({ kolab: 'old' });
  await kolab.db.exec(`alter table agent_question disable trigger kolab_writable_insert`);
  await kolab.db.query(`insert into agent_question(kolab_id, owner, agent, host, ref, sealed, asked_at) values ('old', 'ann', 'ann-claude', 'studio', $1, $2, now() - interval '2 hours')`, [ref(1), sealed()]);
  await kolab.db.exec(`alter table agent_question enable trigger kolab_writable_insert`);
  await kolab.askQuestion(boAgent, { host: 'den', ref: ref(2), sealed: sealed() });
  await kolab.askQuestion(annCodex, { host: 'studio', ref: ref(3), sealed: sealed() });
  expect(await rows(kolab, `kolab_id = 'hub'`)).toBe(2);
  // Once the team takes a change again, the next ask takes it.
  await kolab.unarchive({ kolab: 'old' });
  await kolab.askQuestion(boAgent, { host: 'den', ref: ref(4), sealed: sealed() });
  expect(await rows(kolab, `kolab_id = 'old'`)).toBe(0);
}, 60_000);

test('a team archived while an agent asks there: whichever is first, no question is left in it', async () => {
  for (const askFirst of [true, false]) for (let i = 0; i < 4; i++) {
    const { kolab, annAgent } = await hub();
    const ask = () => kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() });
    const archive = () => kolab.archive({ kolab: 'hub' });
    const both = await Promise.allSettled(askFirst ? [ask(), archive()] : [archive(), ask()]);
    expect(both[askFirst ? 1 : 0].status).toBe('fulfilled');
    expect(await rows(kolab)).toBe(0);
  }
}, 120_000);

(process.env.KONJIR_TEST_DATABASE_URL ? test : test.skip)('on Postgres: an ask waits for an archive under way, and is refused once the team is archived', async () => {
  const store = await testStore();
  const { kolab, annAgent } = await hub(store);
  const pg = (await import('pg')).default;
  const other = new pg.Client({ connectionString: store.databaseUrl });
  await other.connect();
  try {
    // Another process archives the team, as setArchived does: the access lock first, then the team.
    await other.query('begin');
    await other.query('select pg_advisory_xact_lock($1)', [0x4b4a0006]);
    let done = false;
    const asked = rejection(kolab.askQuestion(annAgent, { host: 'studio', ref: ref(1), sealed: sealed() })).finally(() => { done = true; });
    await new Promise((r) => setTimeout(r, 300));
    expect(done).toBe(false);
    await other.query(`update kolab set archived_at = now() where id = 'hub'`);
    await other.query('commit');
    expect(await asked).toMatch(/archived/);
    expect(await rows(kolab)).toBe(0);
  } finally {
    await other.end();
  }
}, 60_000);
