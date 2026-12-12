// Links, more closely (migration 0066; docs/plans/kolab-rethink.md, step 1): a link names the
// version of the doc its maker read, so a statement that moved before the link was said is marked
// at once; one write counts each mark once; a mark says where under its statement the change was;
// and the limits, the paging, two writers at once, and what goes with an agent, a kolab and an
// account.
import { expect, test } from '@jest/globals';
import { MAX_RELIES_ON, MAX_STATEMENTS, MAX_STATEMENTS_EVER, MAX_WRITE_RELIES, type DocOp } from '@konjir/types';
import { applyOps, checkOps, type StatementState } from '@konjir/engine';
import { appSignIn, openKolab, rejection } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo writes there; each has an agent there (ann-claude, bo-claude). */
async function hub() {
  const k = await openKolab();
  for (const id of ['ann', 'bo']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createKolab('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'write');
  await k.grant('hub', 'ann-claude', 'write');
  await k.grant('hub', 'bo-claude', 'write');
  const ann = await k.openSession('ann', 'product', { kolab: 'hub' });
  const bo = await k.openSession('bo', 'engineer', { kolab: 'hub' });
  const annAgent = await k.openSession('ann-claude', 'product', { kolab: 'hub' });
  const boAgent = await k.openSession('bo-claude', 'engineer', { kolab: 'hub' });
  return { kolab: k, ann, bo, annAgent, boAgent };
}

const R1 = 'A member exports their orders as CSV.';
const R2 = 'Exported dates are ISO 8601.';
const DAYS = (n: number) => `An export is kept for ${n} days.`;

/** `hub` with a doc `export` of three statements: R1, R2 and R3. */
async function withExport() {
  const h = await hub();
  await h.kolab.writeDoc(h.ann, 'export', { ops: [{ op: 'add', id: 'R1', text: R1 }, { op: 'add', id: 'R2', text: R2 }, { op: 'add', id: 'R3', text: DAYS(30) }] });
  return h;
}

test('a link names the version its maker read: a statement that moved since is marked at once, and saying the link at the version now read settles it', async () => {
  const { kolab, ann, bo, boAgent } = await withExport();
  // Bo's agent read the doc at version 1; Ann edits R3 before the agent says what it relies on.
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R3', text: DAYS(90) }] });
  expect(await kolab.rely(boAgent, { on: 'kj:export@1#R3', as: 'branch purge' })).toMatchObject({
    link: { on: 'kj:export#R3', pinned: 1, marked: 'changed' }, repinned: false, settled: false, now: { version: 2, text: DAYS(90) },
  });
  expect((await kolab.listMarks(bo, { mine: true })).items).toMatchObject([{ reason: 'changed', as: 'branch purge', was: { version: 1, text: DAYS(30) }, now: { version: 2, text: DAYS(90) } }]);
  // A statement that hasn't moved since the version named takes the link unmarked.
  expect(await kolab.rely(boAgent, { on: 'kj:export@1#R1', as: 'branch purge' })).toMatchObject({ link: { pinned: 1, marked: null }, now: { version: 2, text: R1 } });
  // It changes again before the agent answers: said at the version the agent read, the link keeps its mark, against that version.
  await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'edit', id: 'R3', text: DAYS(60) }] });
  expect(await kolab.rely(boAgent, { on: 'kj:export@2#R3', as: 'branch purge' })).toMatchObject({ link: { pinned: 2, marked: 'changed' }, repinned: true, settled: false, now: { version: 3, text: DAYS(60) } });
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ was: { version: 2, text: DAYS(90) }, now: { version: 3, text: DAYS(60) } }]);
  // At the version it reads now, the mark is settled.
  expect(await kolab.rely(boAgent, { on: 'kj:export@3#R3', as: 'branch purge' })).toMatchObject({ link: { pinned: 3, marked: null }, repinned: true, settled: true });
  expect((await kolab.db.query(`select reason, settled_how, settled_by from doc_mark`)).rows).toStrictEqual([{ reason: 'changed', settled_how: 'repinned', settled_by: 'bo-claude' }]);
  // Said again with nothing to change, nothing is written: the link is as its agent pinned it.
  const pin = () => kolab.db.query(`select pinned_at, pinned_seq, pinned_by from doc_link where ref = 'branch purge' and target_statement = 'R3'`).then((r) => r.rows[0]);
  const before = await pin();
  expect(await kolab.rely(bo, { on: 'kj:export#R3', as: 'branch purge', of: 'claude' })).toMatchObject({ repinned: true, settled: false });
  expect(await pin()).toStrictEqual(before);
  expect(before).toMatchObject({ pinned_seq: 3, pinned_by: 'bo-claude' });
  // A version the doc never had, and one the statement wasn't in.
  await kolab.writeDoc(ann, 'export', { version: 3, ops: [{ op: 'add', id: 'R4', text: 'It has a header row.' }] });
  expect(await rejection(kolab.rely(boAgent, { on: 'kj:export@9#R3', as: 'x' }))).toMatch(/^TenancyError: on: doc export has no version 9: its versions run from 1 to 4/);
  expect(await rejection(kolab.rely(boAgent, { on: 'kj:export@0#R3', as: 'x' }))).toMatch(/^TenancyError: on: doc export has no version 0/);
  expect(await rejection(kolab.rely(boAgent, { on: 'kj:export@1#R4', as: 'x' }))).toMatch(/^TenancyError: on: kj:export#R4 wasn't in doc export at version 1: name the version you read it at, or none/);
});

test('relies_on names the version its writer read, in another doc or the doc being written, and one write counts each mark once', async () => {
  const { kolab, ann, bo } = await withExport();
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', text: `${R2} In UTC.` }] });
  // Bo read export at version 1: what he writes relies on R2 as it read then, and is marked for it.
  expect(await kolab.writeDoc(bo, 'decisions', { ops: [{ op: 'add', id: 'D1', text: 'Dates are formatted by the database.', relies_on: ['kj:export@1#R2', 'kj:export@1#R1'] }] }))
    .toMatchObject({ changed: true, marked: 1, doc: { marks: 1 } });
  expect((await kolab.listMarks(ann)).items).toMatchObject([{ on: 'kj:export#R2', from: 'kj:decisions#D1', was: { version: 1, text: R2 }, now: { version: 2, text: `${R2} In UTC.` } }]);
  // In the doc being written: D2 relies on D1 as version 1 had it, and this write edits D1, which says R2 again as it now reads.
  expect(await kolab.writeDoc(bo, 'decisions', {
    version: 1,
    ops: [
      { op: 'add', id: 'D2', text: 'Dates are shown in the viewer\'s zone.', relies_on: ['kj:decisions@1#D1'] },
      { op: 'edit', id: 'D1', text: 'Dates are formatted by the application.', relies_on: ['kj:export@2#R2', 'kj:export#R1'] },
    ],
  })).toMatchObject({ marked: 1, doc: { marks: 1 } });
  expect((await kolab.listMarks(ann)).items).toMatchObject([{
    on: 'kj:decisions#D1', from: 'kj:decisions#D2', was: { version: 1, text: 'Dates are formatted by the database.' }, now: { version: 2, text: 'Dates are formatted by the application.' },
  }]);
  expect((await kolab.db.query(`select settled_how, settled_by from doc_mark order by id`)).rows).toStrictEqual([{ settled_how: 'repinned', settled_by: 'bo' }, { settled_how: null, settled_by: null }]);
  // One write edits a statement, says one link to it again and drops another: neither is marked, and who dropped the one is kept.
  await kolab.writeDoc(ann, 'three', { ops: [{ op: 'add', id: 'A', text: 'A.' }, { op: 'add', id: 'B', text: 'B.', relies_on: ['kj:three#A'] }, { op: 'add', id: 'C', text: 'C.', relies_on: ['kj:three#A'] }] });
  const marks = async () => (await kolab.db.query<{ n: number }>(`select count(*)::int as n from doc_mark`)).rows[0].n;
  const had = await marks();
  expect(await kolab.writeDoc(bo, 'three', { version: 1, ops: [{ op: 'edit', id: 'A', text: 'A, said better.' }, { op: 'edit', id: 'B', relies_on: ['kj:three#A'] }, { op: 'edit', id: 'C', relies_on: [] }] }))
    .toMatchObject({ changed: true, edited: ['A'], marked: 0, doc: { marks: 0 } });
  expect(await marks()).toBe(had);
  expect((await kolab.listLinks(ann, { on: 'three' })).items).toMatchObject([{ from: 'kj:three#B', pinned: 2, marked: null }]);
  expect((await kolab.db.query(`select holder_statement, target_statement, removed_by from doc_link_removal`)).rows).toStrictEqual([{ holder_statement: 'C', target_statement: 'A', removed_by: 'bo' }]);
  // A write that changes no statement still says what one relies on: no version, and the link names who pinned it.
  expect(await kolab.writeDoc(ann, 'three', { version: 2, ops: [{ op: 'edit', id: 'C', relies_on: ['kj:three#B'] }] })).toMatchObject({ changed: false, doc: { version: 2 } });
  expect((await kolab.db.query(`select made_by, pinned_by from doc_link where holder_statement = 'C'`)).rows).toStrictEqual([{ made_by: 'ann', pinned_by: 'ann' }]);
  // What is refused: a version of the doc being made, one it never had, and a statement that wasn't in it then.
  expect(await rejection(kolab.writeDoc(ann, 'new', { ops: [{ op: 'add', id: 'N1', text: 'One.' }, { op: 'add', id: 'N2', text: 'Two.', relies_on: ['kj:new@1#N1'] }] }))).toMatch(/^TenancyError: statement N2's relies_on kj:new@1#N1: doc new has no version 1 yet\. Leave the version out/);
  expect(await rejection(kolab.writeDoc(ann, 'three', { version: 2, ops: [{ op: 'edit', id: 'C', relies_on: ['kj:three@7#A'] }] }))).toMatch(/doc three has no version 7: its versions run from 1 to 2/);
  expect(await rejection(kolab.writeDoc(ann, 'three', { version: 2, ops: [{ op: 'add', id: 'D', text: 'D.' }, { op: 'edit', id: 'C', relies_on: ['kj:three@2#D'] }] }))).toMatch(/kj:three#D wasn't in doc three at version 2/);
  expect(await rejection(kolab.writeDoc(ann, 'three', { version: 2, ops: [{ op: 'edit', id: 'C', relies_on: ['kj:three@1#A', 'kj:three#A'] }] }))).toMatch(/^LimitError: statement C's relies_on names one statement twice/);
});

test('a mark says where under its statement the change was, a statement moved out among them; it settles when all under it reads as pinned again, and says retired once its statement is', async () => {
  const { kolab, ann, bo } = await hub();
  await kolab.writeDoc(ann, 'plan', { ops: [{ op: 'add', id: 'P', text: 'Export.' }, { op: 'add', id: 'C1', text: 'As CSV.', parent: 'P' }, { op: 'add', id: 'C2', text: 'As JSON.', parent: 'P' }, { op: 'add', id: 'Q', text: 'Import.' }] });
  await kolab.rely(bo, { on: 'kj:plan#P', as: 'pr 1' });
  // C2 moves out from under P: P's own words stand, and the mark names C2.
  expect(await kolab.writeDoc(ann, 'plan', { version: 1, ops: [{ op: 'edit', id: 'C2', parent: 'Q' }] })).toMatchObject({ edited: ['C2'], marked: 1 });
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ reason: 'changed', was: { version: 1, text: 'Export.' }, now: { version: 2, text: 'Export.' }, under: ['C2'] }]);
  // An address written down at version 1 says so too, though P's own words are the same.
  expect((await kolab.readStatement(bo, 'kj:plan@1#P')).at).toMatchObject({ text: 'Export.', changed_since: true });
  expect((await kolab.readStatement(bo, 'kj:plan@1#Q')).at).toMatchObject({ changed_since: true });
  expect((await kolab.readStatement(bo, 'kj:plan@1#C1')).at).toMatchObject({ changed_since: false });
  // Moved back, all under P reads as it was pinned: the mark settles by itself.
  expect(await kolab.writeDoc(ann, 'plan', { version: 2, ops: [{ op: 'edit', id: 'C2', parent: 'P' }] })).toMatchObject({ marked: 0 });
  expect((await kolab.listMarks(bo)).items).toStrictEqual([]);
  expect((await kolab.db.query(`select settled_how from doc_mark`)).rows).toStrictEqual([{ settled_how: 'restored' }]);
  expect((await kolab.readStatement(bo, 'kj:plan@1#P')).at).toMatchObject({ changed_since: false });
  // Changed beneath, then retired: one mark, which comes to say retired.
  expect(await kolab.writeDoc(ann, 'plan', { version: 3, ops: [{ op: 'edit', id: 'C1', text: 'As CSV, with a header row.' }, { op: 'add', id: 'C3', text: 'As XML.', parent: 'P' }] })).toMatchObject({ marked: 1 });
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ reason: 'changed', under: ['C1', 'C3'] }]);
  // One that came under P and went again since the pin was never there for it, and isn't now.
  await kolab.writeDoc(ann, 'plan', { version: 4, ops: [{ op: 'add', id: 'C4', text: 'As YAML.', parent: 'P' }] });
  await kolab.writeDoc(ann, 'plan', { version: 5, ops: [{ op: 'retire', id: 'C4' }] });
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ reason: 'changed', now: { version: 6 }, under: ['C1', 'C3'] }]);
  expect(await kolab.writeDoc(ann, 'plan', { version: 6, ops: ['P', 'C1', 'C2', 'C3'].map((id) => ({ op: 'retire' as const, id })) })).toMatchObject({ marked: 0 });
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ reason: 'retired', was: { version: 1, text: 'Export.' }, now: { version: 7, text: null } }]);
  expect((await kolab.db.query<{ n: number }>(`select count(*)::int as n from doc_mark where settled_at is null`)).rows[0].n).toBe(1);
});

test('a kolab holds so many docs at once and ever, a member so many references, a statement relies on so many, and link changes are held to so many an hour', async () => {
  const { kolab, ann, bo, boAgent } = await withExport();
  const one: DocOp[] = [{ op: 'add', text: 'One.' }];
  Object.assign(kolab.docLimits, { docs: 2, docsEver: 3 });
  await kolab.writeDoc(ann, 'two', { ops: one });
  expect(await rejection(kolab.writeDoc(boAgent, 'three', { ops: one }))).toMatch(/^LimitError: kolab hub holds 2 docs, the most a kolab holds at once \(2\): add to one that is there \(konjir_list_docs\), or have a person remove one/);
  // A removed doc frees a place, and its name is still kept: in all, so many.
  await kolab.removeDoc(ann, 'two');
  await kolab.writeDoc(boAgent, 'three', { ops: one });
  await kolab.removeDoc(ann, 'three');
  expect(await rejection(kolab.writeDoc(ann, 'four', { ops: one }))).toMatch(/^LimitError: kolab hub has held 3 docs, removed ones included, the most a kolab ever holds \(3\)/);
  Object.assign(kolab.docLimits, { docs: 200, docsEver: 2000, references: 2 });
  // References: a member's own count, and saying one again is no new one.
  await kolab.rely(bo, { on: 'kj:export#R1', as: 'a' });
  await kolab.rely(bo, { on: 'kj:export#R1', as: 'b' });
  expect(await rejection(kolab.rely(bo, { on: 'kj:export#R1', as: 'c' }))).toMatch(/^LimitError: bo holds 2 links by reference in kolab hub, the most a member holds \(2\): remove those whose work is done/);
  expect(await kolab.rely(bo, { on: 'kj:export#R1', as: 'a' })).toMatchObject({ repinned: true });
  expect(await kolab.rely(boAgent, { on: 'kj:export#R1', as: 'c' })).toMatchObject({ repinned: false });
  // A statement relies on at most MAX_RELIES_ON.
  const targets = Array.from({ length: MAX_RELIES_ON + 1 }, (_, i) => `T${i}`);
  await kolab.writeDoc(ann, 'many', { ops: [...targets.map((id) => ({ op: 'add' as const, id, text: `${id}.` })), { op: 'add', id: 'H', text: 'Holder.', relies_on: targets.slice(0, MAX_RELIES_ON).map((t) => `kj:many#${t}`) }] });
  expect(await rejection(kolab.rely(ann, { on: `kj:many#T${MAX_RELIES_ON}`, from: 'kj:many#H' }))).toMatch(/^LimitError: kj:many#H relies on 50 statements, the most one does \(50\)/);
  expect(await kolab.rely(ann, { on: 'kj:many#T0', from: 'kj:many#H' })).toMatchObject({ repinned: true });
  expect(await rejection(kolab.writeDoc(ann, 'many', { version: 1, ops: [{ op: 'edit', id: 'H', relies_on: targets.map((t) => `kj:many#${t}`) }] }))).toMatch(/^LimitError: change 1's relies_on names 51; the limit is 50/);
  // Link changes in an hour, pins and removals together, a person's and their agents' between them.
  const spent = async () => (await kolab.db.query<{ n: number }>(
    `select (select count(*) from doc_link where pinned_by in ('bo', 'bo-claude'))::int + (select count(*) from doc_link_removal where removed_by in ('bo', 'bo-claude'))::int as n`)).rows[0].n;
  expect(await spent()).toBe(3);
  Object.assign(kolab.docLimits, { references: 500, linkChanges: 5 });
  await kolab.unrely(bo, { on: 'kj:export#R1', as: 'a' });
  await kolab.rely(boAgent, { on: 'kj:export#R2', as: 'd' });
  await kolab.rely(bo, { on: 'kj:export#R2', as: 'e' });
  expect(await spent()).toBe(5);
  expect(await rejection(kolab.rely(bo, { on: 'kj:export#R3', as: 'f' }))).toMatch(/^LimitError: bo and bo's agents would have pinned, settled and removed links 6 times in the last hour, more than they do together \(5\): try again in a while/);
  expect(await rejection(kolab.writeDoc(bo, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', relies_on: ['kj:export#R2'] }] }))).toMatch(/would have pinned, settled and removed links 6 times in the last hour/);
  // Nothing of a refused change is kept; removing a link pinned this hour is no more than it was; a link said again that changes nothing costs none; and Ann's hour is her own, with the fifty links she pinned in it.
  expect(await spent()).toBe(5);
  expect(await kolab.unrely(boAgent, { on: 'kj:export#R2', as: 'd' })).toMatchObject({ removed: true });
  expect(await spent()).toBe(5);
  expect(await kolab.rely(bo, { on: 'kj:export#R2', as: 'e' })).toMatchObject({ repinned: true });
  // One link pinned back and forth, at a version it has moved from and as it reads now, settles a mark each round: each is counted.
  Object.assign(kolab.docLimits, { linkChanges: 8 });
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', text: `${R2} In UTC.` }] });
  const round = async () => { await kolab.rely(bo, { on: 'kj:export@1#R2', as: 'e' }); await kolab.rely(bo, { on: 'kj:export#R2', as: 'e' }); };
  await round();
  await round();
  await round();
  expect(await rejection(round())).toMatch(/^LimitError: bo and bo's agents would have pinned, settled and removed links 9 times in the last hour/);
  expect((await kolab.db.query<{ n: number }>(`select count(*)::int as n from doc_mark where settled_by = 'bo'`)).rows[0].n).toBe(3);
  expect(await rejection(kolab.rely(ann, { on: 'kj:export#R3', as: 'f' }))).toMatch(/^LimitError: ann and ann's agents would have pinned, settled and removed links 51 times in the last hour/);
});

test('a doc holds so many statements at once and ever, and one write names so many statements relied on', () => {
  const st = (i: number, retired = false): StatementState => ({ id: `x${i}`, text: 'One.', parent: null, ord: i, retired, became: null, seq: 1, fingerprint: 'f', tree: 'f' });
  const more: DocOp[] = [{ op: 'add', text: 'One more.' }];
  expect(() => applyOps('d', Array.from({ length: MAX_STATEMENTS }, (_, i) => st(i)), more, 2)).toThrow(/^d would hold 1,001 statements; the limit is 1,000\. Put some in another doc/);
  expect(applyOps('d', Array.from({ length: MAX_STATEMENTS - 1 }, (_, i) => st(i)), more, 2).added).toStrictEqual(['s1']);
  expect(() => applyOps('d', Array.from({ length: MAX_STATEMENTS_EVER }, (_, i) => st(i, true)), more, 2)).toThrow(/^d would have held 5,001 statements in all, retired ones included; the limit is 5,000/);
  const relying = (n: number): DocOp[] => Array.from({ length: n }, (_, i) => ({ op: 'add' as const, text: 'One.', relies_on: Array.from({ length: MAX_RELIES_ON }, (_, j) => `kj:d#t${i}-${j}`) }));
  expect(() => checkOps(relying(MAX_WRITE_RELIES / MAX_RELIES_ON))).not.toThrow();
  expect(() => checkOps(relying(MAX_WRITE_RELIES / MAX_RELIES_ON + 1))).toThrow(/^that write's relies_on name 2,050 statements in all; the limit is 2,000/);
});

test('links, marks and a doc\'s history are read a page at a time; a doc\'s pages read on at the version the first read, whatever is written meanwhile', async () => {
  const { kolab, ann, bo } = await withExport();
  for (const [i, r] of ['R1', 'R2', 'R3'].entries()) await kolab.rely(bo, { on: `kj:export#${r}`, as: `pr ${i}` });
  const links = await kolab.listLinks(ann, {}, { limit: 2 });
  expect(links.items.map((l) => l.as)).toStrictEqual(['pr 2', 'pr 1']);
  const moreLinks = await kolab.listLinks(ann, {}, { limit: 2, cursor: links.next });
  expect([moreLinks.items.map((l) => l.as), moreLinks.next]).toStrictEqual([['pr 0'], null]);
  expect(await rejection(kolab.listLinks(ann, { mine: true }, { cursor: links.next }))).toMatch(/^LimitError: invalid cursor/);
  // One page, read before the doc is written again.
  const one = await kolab.readDoc(ann, 'export', { limit: 2 });
  expect([one.version, one.items.map((i) => [i.address, i.text]), !!one.items[0].fingerprint]).toStrictEqual([1, [['kj:export#R1', R1], ['kj:export#R2', R2]], true]);
  expect(await kolab.writeDoc(ann, 'export', { version: 1, note: 'ninety', ops: [{ op: 'edit', id: 'R1', text: `${R1} Again.` }, { op: 'edit', id: 'R2', text: `${R2} Again.` }, { op: 'edit', id: 'R3', text: DAYS(90) }, { op: 'add', id: 'R4', text: 'It has a header row.' }] }))
    .toMatchObject({ marked: 3 });
  // The next page is the doc as the first page read it: R3 as version 1 had it, and no R4.
  const two = await kolab.readDoc(ann, 'export', { limit: 2, cursor: one.next });
  expect([two.version, two.items.map((i) => [i.address, i.text, i.fingerprint]), two.next]).toStrictEqual([1, [['kj:export@1#R3', DAYS(30), undefined]], null]);
  expect((await kolab.readDoc(ann, 'export', { limit: 2, cursor: one.next, version: 1 })).items).toStrictEqual(two.items);
  expect(await rejection(kolab.readDoc(ann, 'export', { cursor: one.next, version: 2 }))).toMatch(/^LimitError: invalid cursor/);
  // A cursor that isn't one the list gave: its place among the statements is no number.
  const forged = (change: (parts: unknown[]) => void) => { const parts = JSON.parse(Buffer.from(one.next!, 'base64url').toString('utf8')) as unknown[]; change(parts); return Buffer.from(JSON.stringify(parts)).toString('base64url'); };
  for (const bad of ['', ' ', 'x', '1; drop table doc']) expect(await rejection(kolab.readDoc(ann, 'export', { cursor: forged((p) => { p[2] = bad; }) }))).toMatch(/^LimitError: invalid cursor/);
  expect(await rejection(kolab.readDoc(ann, 'export', { cursor: forged((p) => { p[1] = 9; }) }))).toMatch(/^TenancyError: doc export has no version 9/);
  // An earlier version, a page at a time.
  const then = await kolab.readDoc(ann, 'export', { version: 1, limit: 2 });
  expect(then.items.map((i) => i.text)).toStrictEqual([R1, R2]);
  expect((await kolab.readDoc(ann, 'export', { version: 1, limit: 2, cursor: then.next })).items.map((i) => i.text)).toStrictEqual([DAYS(30)]);
  expect((await kolab.readDoc(ann, 'export', { limit: 10 })).items.map((i) => i.id)).toStrictEqual(['R1', 'R2', 'R3', 'R4']);
  // A write that puts a statement the doc held in another place: a cursor from before it would skip or repeat, so it is refused.
  const first = await kolab.readDoc(ann, 'export', { limit: 2 });
  expect(await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'add', id: 'R0', text: 'Orders are exported.', after: null }] })).toMatchObject({ added: ['R0'] });
  expect((await kolab.readDoc(ann, 'export', { limit: 2, cursor: first.next })).items.map((i) => i.id)).toStrictEqual(['R3', 'R4']);
  await kolab.writeDoc(ann, 'export', { version: 3, ops: [{ op: 'edit', id: 'R4', after: null }] });
  expect(await rejection(kolab.readDoc(ann, 'export', { limit: 2, cursor: first.next }))).toMatch(/^LimitError: doc export's statements were put in another order in version 4, after the version this cursor reads \(2\), so its pages no longer line up: leave cursor out and read it again/);
  expect((await kolab.readDoc(ann, 'export', { limit: 10 })).items.map((i) => i.id)).toStrictEqual(['R4', 'R0', 'R1', 'R2', 'R3']);
  expect(await rejection(kolab.readDoc(ann, 'export', { version: 0 }))).toMatch(/^TenancyError: doc export has no version 0: its versions run from 1 to 4/);
  // Marks, newest first, and the doc's history.
  const marks = await kolab.listMarks(ann, {}, { limit: 2 });
  expect(marks.items.map((m) => m.as)).toStrictEqual(['pr 2', 'pr 1']);
  const moreMarks = await kolab.listMarks(ann, {}, { limit: 2, cursor: marks.next });
  expect([moreMarks.items.map((m) => m.as), moreMarks.next]).toStrictEqual([['pr 0'], null]);
  const history = await kolab.docHistory(ann, 'export', { limit: 3 });
  expect(history.items).toMatchObject([{ version: 4, added: [], edited: [], retired: [] }, { version: 3, added: ['R0'] }, { version: 2, by: 'ann', note: 'ninety', added: ['R4'], edited: ['R1', 'R2', 'R3'], retired: [] }]);
  const earlier = await kolab.docHistory(ann, 'export', { limit: 3, cursor: history.next });
  expect([earlier.items.map((v) => [v.version, v.added]), earlier.next]).toStrictEqual([[[1, ['R1', 'R2', 'R3']]], null]);
});

test('of two writes of one version one lands and the other is refused; a link said while its statement is written is marked, whichever came first', async () => {
  const { kolab, ann, bo, boAgent } = await withExport();
  const both = await Promise.allSettled([
    kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: 'Ann\'s.' }] }),
    kolab.writeDoc(bo, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: 'Bo\'s.' }] }),
  ]);
  expect(both.map((r) => r.status).sort()).toStrictEqual(['fulfilled', 'rejected']);
  expect(String((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/^TenancyError: doc export is at version 2, not 1: it was written since you read it/);
  expect((await kolab.docHistory(ann, 'export')).items.map((v) => v.version)).toStrictEqual([2, 1]);
  // The link is pinned before the write, which then marks it, or after it, marked at once for the version its maker read: never unmarked.
  const [said, wrote] = await Promise.all([
    kolab.rely(boAgent, { on: 'kj:export@2#R3', as: 'pr 1' }),
    kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'edit', id: 'R3', text: DAYS(90) }] }),
  ]);
  expect(wrote.marked + (said.link.marked ? 1 : 0)).toBe(1);
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ as: 'pr 1', was: { version: 2, text: DAYS(30) }, now: { version: 3, text: DAYS(90) } }]);
  // Many links said at once to one statement: each is one link.
  await Promise.all(Array.from({ length: 8 }, () => kolab.rely(bo, { on: 'kj:export#R2', as: 'pr 2' })));
  expect((await kolab.listLinks(ann, { as: 'pr 2' })).items).toHaveLength(1);
});

test('an agent removed takes its references; of= names a member; a note is kept, changed or cleared; a removed doc is read at a version it had', async () => {
  const { kolab, ann, bo, boAgent } = await withExport();
  await kolab.rely(boAgent, { on: 'kj:export#R1', as: 'branch a' });
  await kolab.rely(bo, { on: 'kj:export#R1', as: 'branch a', note: 'the exporter' });
  // An agent of Bo's that holds nothing in hub is none to act for there.
  await kolab.addActor('bo-scout', { owner: 'bo' });
  expect(await rejection(kolab.rely(bo, { on: 'kj:export#R2', as: 'x', of: 'scout' }))).toMatch(/^AccessError: scout names no one whose references are yours to act on in kolab hub/);
  // A note stays when the link is said again without one, changes with one, and is cleared with null.
  const note = async () => (await kolab.listLinks(bo, { mine: true, as: 'branch a' })).items.filter((l) => l.by === 'bo').map((l) => l.note);
  await kolab.rely(bo, { on: 'kj:export#R1', as: 'branch a' });
  expect(await note()).toStrictEqual(['the exporter']);
  await kolab.rely(bo, { on: 'kj:export#R1', as: 'branch a', note: 'the CSV exporter' });
  expect(await note()).toStrictEqual(['the CSV exporter']);
  await kolab.rely(bo, { on: 'kj:export#R1', as: 'branch a', note: null });
  expect(await note()).toStrictEqual([null]);
  // Bo removes his agent from hub: its references go, his own stay.
  await kolab.removeOwnAgent(bo, 'claude');
  expect((await kolab.listLinks(ann)).items.map((l) => l.by)).toStrictEqual(['bo']);
  // A name that would read as an address is no doc's.
  expect(await rejection(kolab.writeDoc(ann, 'kj:export', { ops: [{ op: 'add', text: 'One.' }] }))).toMatch(/^LimitError: "kj:export" is no doc name/);
  // Half a character is kept nowhere: not in a name, an id, a reference, a note or a title.
  const half = 'x\ud800';
  expect(await rejection(kolab.writeDoc(ann, half, { ops: [{ op: 'add', text: 'One.' }] }))).toMatch(/is no doc name/);
  expect(await rejection(kolab.writeDoc(ann, 'halves', { ops: [{ op: 'add', id: half, text: 'One.' }] }))).toMatch(/^LimitError: change 1's id .* is no statement id/);
  expect(await rejection(kolab.writeDoc(ann, 'halves', { title: half, ops: [{ op: 'add', text: 'One.' }] }))).toMatch(/^LimitError: title holds half of a character/);
  expect(await rejection(kolab.writeDoc(ann, 'halves', { note: half, ops: [{ op: 'add', text: 'One.' }] }))).toMatch(/^LimitError: note holds half of a character/);
  expect(await rejection(kolab.rely(bo, { on: 'kj:export#R1', as: half }))).toMatch(/^LimitError: as holds half of a character/);
  expect(await rejection(kolab.rely(bo, { on: 'kj:export#R1', as: 'branch a', note: half }))).toMatch(/^LimitError: note holds half of a character/);
  expect(await rejection(kolab.listDocs(ann).then((l) => { if (l.docs.some((d) => d.name === 'halves')) return; throw new Error('no doc was made'); }))).toMatch(/no doc was made/);
  // A removed doc is read as a version it had, and not as it is now.
  await kolab.writeDoc(ann, 'gone', { ops: [{ op: 'add', id: 'G1', text: 'Gone soon.' }] });
  await kolab.removeDoc(ann, 'gone');
  expect(await rejection(kolab.readDoc(ann, 'gone'))).toMatch(/^TenancyError: doc gone of kolab hub was removed/);
  expect(await kolab.readDoc(ann, 'gone', { version: 1 })).toMatchObject({ version: 1, items: [{ id: 'G1', address: 'kj:gone@1#G1', text: 'Gone soon.' }], next: null });
  expect((await kolab.readDoc(ann, 'gone', { version: 2 })).items).toStrictEqual([]);
});

test('an organization\'s agent\'s doc is its own, and its marks are its own to act on', async () => {
  const kolab = await openKolab();
  await kolab.addOrganization('acme');
  await kolab.addActor('ann');
  await kolab.addMember('acme', 'ann', 'owner');
  await kolab.createKolab('shop', { owner: 'acme' });
  await kolab.addActor('acme-bot', { owner: 'acme' });
  await kolab.grant('shop', 'acme-bot', 'write');
  const ann = await kolab.openSession('ann', 'product', { kolab: 'shop' });
  const bot = await kolab.openSession('acme-bot', 'engineer', { kolab: 'shop' });
  expect((await kolab.writeDoc(bot, 'export', { ops: [{ op: 'add', id: 'R1', text: R1 }, { op: 'add', id: 'R2', text: R2, relies_on: ['kj:export#R1'] }] })).doc).toMatchObject({ owner: 'acme-bot', made_by: 'acme-bot' });
  await kolab.rely(bot, { on: 'kj:export#R1', as: 'the nightly job' });
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: `${R1} Theirs alone.` }] });
  expect((await kolab.listMarks(bot, { mine: true })).items.map((m) => [m.whose, m.from ?? m.as])).toStrictEqual([['acme-bot', 'the nightly job'], ['acme-bot', 'kj:export#R2']]);
  expect((await kolab.listMarks(ann, { mine: true })).items).toStrictEqual([]);
});

test('a person who deletes their account is re-keyed in an archived kolab\'s docs and links too, which stay as they were', async () => {
  const k = await openKolab();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']]) await k.signInWith({ provider: 'github', subject, login });
  await k.addActor('bo-claude', { owner: 'bo' });
  for (const name of ['old', 'now']) {
    await k.createKolab(name, { owner: 'ann' });
    await k.grant(name, 'bo', 'write');
  }
  await k.grant('old', 'bo-claude', 'write');
  const ann = await k.openSession('ann', 'product', { kolab: 'old' });
  const bo = await k.openSession('bo', 'engineer', { kolab: 'old' });
  const agent = await k.openSession('bo-claude', 'engineer', { kolab: 'old' });
  await k.writeDoc(agent, 'export', { ops: [{ op: 'add', id: 'R1', text: R1 }, { op: 'add', id: 'R2', text: R2, relies_on: ['kj:export#R1'] }] });
  await k.rely(bo, { on: 'kj:export#R1', as: 'pr 4' });
  await k.rely(agent, { on: 'kj:export#R2', as: 'pr 5' });
  await k.unrely(agent, { on: 'kj:export#R2', as: 'pr 5' });
  await k.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: `${R1} Theirs alone.` }] });
  await k.rely(bo, { on: 'kj:export#R1', from: 'kj:export#R2' });
  await k.archive({ kolab: 'old' });
  const signedIn = await appSignIn(k, 'bo', 'now');
  await k.deleteOwnAccount(signedIn.access, 'bo');
  const gone = /^deleted-[0-9a-f]{12}(-1)?$/;
  const names = async (sql: string) => (await k.db.query<{ who: string }>(sql)).rows.map((r) => r.who);
  for (const sql of [
    `select owner as who from doc`, `select made_by as who from doc`, `select by as who from doc_version where seq = 1`, `select made_by as who from doc_link`,
    `select pinned_by as who from doc_link`, `select removed_by as who from doc_link_removal`, `select settled_by as who from doc_mark where settled_by is not null`,
  ]) {
    const who = await names(sql);
    expect([sql, who.length > 0, who.every((w) => gone.test(w))]).toStrictEqual([sql, true, true]);
  }
  // In an archived kolab nothing goes: Bo's reference is kept, under the id he was re-keyed to, and its mark with it.
  expect((await k.db.query(`select l.ref, m.reason from doc_link l left join doc_mark m on m.link_id = l.id and m.settled_at is null order by l.id`)).rows).toStrictEqual([{ ref: null, reason: null }, { ref: 'pr 4', reason: 'changed' }]);
});
