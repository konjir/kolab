// Docs of statements, links and marks (migration 0066; docs/plans/kolab-rethink.md, step 1). A doc
// is a named set of statements in a kolab, each with an address that never comes to mean another.
// A link says something relies on a statement and pins it as it read then; when the statement
// moves, the link is marked, and saying the link again settles it. Any member writes any doc, with
// no kind, layer, role or review, and nothing here blocks anything.
import { expect, test } from '@jest/globals';
import { MAX_DOC_OPS, MAX_STATEMENT_TEXT } from '@konjir/types';
import { applyOps, treeFingerprints, type StatementState } from '@konjir/engine';
import { appSignIn, openKolab, rejection, TestKolab } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo writes there; each has an agent there (ann-claude, bo-claude). Sam has nothing. */
async function hub(kolab?: TestKolab) {
  const k = kolab ?? await openKolab();
  for (const id of ['ann', 'bo', 'sam']) await k.addActor(id);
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

/** `hub` with a doc `export` of three statements: R1, R2 and R3. */
async function withExport() {
  const h = await hub();
  await h.kolab.writeDoc(h.ann, 'export', {
    title: 'CSV export',
    ops: [
      { op: 'add', id: 'R1', text: 'A member exports their orders as CSV.' },
      { op: 'add', id: 'R2', text: 'Exported dates are ISO 8601.' },
      { op: 'add', id: 'R3', text: 'An export is kept for 30 days.' },
    ],
  });
  return h;
}

test('a write makes a doc and its statements, at once; it is read back in order, each with its address and fingerprint', async () => {
  const { kolab, ann, bo, boAgent } = await hub();
  const made = await kolab.writeDoc(boAgent, 'export', {
    title: 'CSV export', note: 'from PROJ-123',
    ops: [{ op: 'add', id: 'R1', text: 'A member exports their orders as CSV.' }, { op: 'add', text: 'Exported dates are ISO 8601.' }, { op: 'add', text: 'It has a header row.', parent: 'R1' }],
  });
  expect(made).toStrictEqual({
    doc: { name: 'export', title: 'CSV export', owner: 'bo', version: 1, statements: 3, marks: 0, made_by: 'bo-claude', made_at: expect.any(String), changed_at: expect.any(String) },
    changed: true, added: ['R1', 's1', 's2'], edited: [], retired: [], marked: 0,
  });
  const read = await kolab.readDoc(ann, 'export');
  expect(read.version).toBe(1);
  expect(read.next).toBeNull();
  expect(read.items).toStrictEqual([
    { id: 'R1', address: 'kj:export#R1', text: 'A member exports their orders as CSV.', parent: null, version: 1, fingerprint: expect.any(String), retired: false },
    { id: 's1', address: 'kj:export#s1', text: 'Exported dates are ISO 8601.', parent: null, version: 1, fingerprint: expect.any(String), retired: false },
    { id: 's2', address: 'kj:export#s2', text: 'It has a header row.', parent: 'R1', version: 1, fingerprint: expect.any(String), retired: false },
  ]);
  expect(await kolab.listDocs(bo)).toStrictEqual({ kolab: 'hub', docs: [made.doc] });
  // An empty doc is a doc: a place to write to.
  expect(await kolab.writeDoc(ann, 'decisions')).toMatchObject({ doc: { name: 'decisions', title: null, owner: 'ann', version: 1, statements: 0 }, changed: true });
  expect((await kolab.listDocs(bo)).docs.map((d) => d.name)).toStrictEqual(['decisions', 'export']);
  expect(await kolab.docHistory(ann, 'export')).toStrictEqual({
    doc: 'export', items: [{ version: 1, by: 'bo-claude', at: expect.any(String), note: 'from PROJ-123', added: ['R1', 's1', 's2'], edited: [], retired: [] }], next: null,
  });
});

test('a change names the version it read: one written since is refused, and so is one that names none', async () => {
  const { kolab, ann, bo } = await withExport();
  expect(await rejection(kolab.writeDoc(bo, 'export', { ops: [{ op: 'add', text: 'x' }] }))).toMatch(/^TenancyError: doc export is there already, at version 1: a change names the version it read \(version=1\)/);
  await kolab.writeDoc(bo, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', text: 'Exported dates are ISO 8601, in UTC.' }] });
  expect(await rejection(kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'retire', id: 'R2' }] }))).toMatch(/^TenancyError: doc export is at version 2, not 1: it was written since you read it/);
  expect(await rejection(kolab.writeDoc(ann, 'nothing', { version: 3, ops: [] }))).toMatch(/^TenancyError: kolab hub has no doc nothing, so there is no version 3 of it to change/);
  expect(await rejection(kolab.writeDoc(ann, 'export', { version: 2 }))).toMatch(/^LimitError: nothing to write to doc export/);
  // The same text again changes nothing, and writes no version.
  expect(await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'edit', id: 'R2', text: 'Exported dates are ISO 8601, in UTC.' }] })).toMatchObject({ changed: false, edited: [], doc: { version: 2 } });
  // A title alone is a version.
  expect(await kolab.writeDoc(ann, 'export', { version: 2, title: 'Exports' })).toMatchObject({ changed: true, doc: { version: 3, title: 'Exports' } });
  expect((await kolab.docHistory(ann, 'export')).items.map((v) => [v.version, v.by, v.edited])).toStrictEqual([[3, 'ann', []], [2, 'bo', ['R2']], [1, 'ann', []]]);
});

test('a statement edited marks what relies on it, with what it was and is; saying the link again settles the mark', async () => {
  const { kolab, ann, bo, boAgent } = await withExport();
  const made = await kolab.rely(boAgent, { on: 'kj:export#R3', as: 'gh:acme/orders#251', note: 'the purge job' });
  expect(made).toStrictEqual({
    link: { on: 'kj:export#R3', pinned: 1, pinned_at: expect.any(String), as: 'gh:acme/orders#251', by: 'bo-claude', made_at: expect.any(String), note: 'the purge job', marked: null },
    repinned: false, settled: false, now: { version: 1, text: 'An export is kept for 30 days.' },
  });
  expect(await kolab.listMarks(bo)).toStrictEqual({ kolab: 'hub', items: [], next: null });
  // An edit elsewhere marks nothing.
  expect(await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', text: 'Exported dates are ISO 8601, in UTC.' }] })).toMatchObject({ marked: 0 });
  expect(await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'edit', id: 'R3', text: 'An export is kept for 90 days.' }] })).toMatchObject({ edited: ['R3'], marked: 1 });
  const marks = await kolab.listMarks(bo);
  expect(marks.items).toStrictEqual([{
    id: expect.any(String), reason: 'changed', on: 'kj:export#R3', as: 'gh:acme/orders#251', by: 'bo-claude', whose: 'bo',
    was: { version: 1, text: 'An export is kept for 30 days.' }, now: { version: 3, text: 'An export is kept for 90 days.' }, opened_at: expect.any(String),
  }]);
  // It is Bo's to act on, his agent having made the link: mine, for either of them, and not for Ann.
  expect((await kolab.listMarks(bo, { mine: true })).items).toHaveLength(1);
  expect((await kolab.listMarks(boAgent, { mine: true })).items).toHaveLength(1);
  expect((await kolab.listMarks(ann, { mine: true })).items).toHaveLength(0);
  expect((await kolab.listLinks(ann, { marked: true })).items).toMatchObject([{ on: 'kj:export#R3', marked: 'changed' }]);
  // Changed again while marked: still one mark, and it says the newest.
  expect(await kolab.writeDoc(ann, 'export', { version: 3, ops: [{ op: 'edit', id: 'R3', text: 'An export is kept for 60 days.' }] })).toMatchObject({ marked: 0 });
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ was: { version: 1, text: 'An export is kept for 30 days.' }, now: { version: 4, text: 'An export is kept for 60 days.' } }]);
  // Said again, the link is pinned to the statement as it reads now, and the mark is settled.
  expect(await kolab.rely(boAgent, { on: 'kj:export#R3', as: 'gh:acme/orders#251' })).toMatchObject({ link: { pinned: 4, note: 'the purge job', marked: null }, repinned: true, settled: true });
  expect((await kolab.listMarks(bo)).items).toStrictEqual([]);
  expect((await kolab.db.query(`select reason, settled_how, settled_by from doc_mark`)).rows).toStrictEqual([{ reason: 'changed', settled_how: 'repinned', settled_by: 'bo-claude' }]);
});

test('a statement put back as it was pinned settles the mark by itself', async () => {
  const { kolab, ann, bo } = await withExport();
  await kolab.rely(bo, { on: 'kj:export#R3', as: 'branch purge' });
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R3', text: 'An export is kept for 90 days.' }] });
  expect((await kolab.listMarks(bo)).items).toHaveLength(1);
  // Whitespace is no change: a fingerprint is of the words.
  expect(await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'edit', id: 'R3', text: 'An export   is kept for\n30 days.' }] })).toMatchObject({ edited: ['R3'], marked: 0 });
  expect((await kolab.listMarks(bo)).items).toStrictEqual([]);
  expect((await kolab.db.query(`select settled_how, settled_by from doc_mark`)).rows).toStrictEqual([{ settled_how: 'restored', settled_by: null }]);
  expect((await kolab.listLinks(bo)).items).toMatchObject([{ on: 'kj:export#R3', pinned: 1, marked: null }]);
});

test('a retired statement keeps its id and address for good, marks what relied on it, and says what it became', async () => {
  const { kolab, ann, bo, boAgent } = await withExport();
  await kolab.rely(boAgent, { on: 'kj:export#R1', as: 'work in hand' });
  await kolab.writeDoc(bo, 'decisions', { ops: [{ op: 'add', id: 'D1', text: 'Stream the CSV rather than build it in memory.', relies_on: ['kj:export#R1'] }] });
  const split = await kolab.writeDoc(ann, 'export', {
    version: 1, note: 'split R1',
    ops: [
      { op: 'add', id: 'R1a', text: 'A member exports their own orders as CSV.' },
      { op: 'add', id: 'R1b', text: 'An admin exports any member\'s orders as CSV.' },
      { op: 'retire', id: 'R1', became: ['R1a', 'R1b'] },
    ],
  });
  expect(split).toMatchObject({ added: ['R1a', 'R1b'], retired: ['R1'], marked: 2, doc: { statements: 4 } });
  const marks = (await kolab.listMarks(ann)).items;
  expect(marks.map((m) => [m.reason, m.from ?? m.as, m.whose, m.now.text, m.became])).toStrictEqual([
    ['retired', 'kj:decisions#D1', 'bo', null, ['kj:export#R1a', 'kj:export#R1b']],
    ['retired', 'work in hand', 'bo', null, ['kj:export#R1a', 'kj:export#R1b']],
  ]);
  // It reads no more in the doc, but still by its address; its id is never another statement's; nothing new relies on it.
  expect((await kolab.readDoc(ann, 'export')).items.map((i) => i.id)).toStrictEqual(['R2', 'R3', 'R1a', 'R1b']);
  expect(await kolab.readStatement(ann, 'kj:export#R1')).toMatchObject({ statement: { id: 'R1', retired: true, became: ['R1a', 'R1b'], version: 2 } });
  expect(await rejection(kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'add', id: 'R1', text: 'Another thing.' }] }))).toMatch(/^LimitError: change 1 \(add\): export had a statement R1 already: an id is never given to another statement/);
  expect(await rejection(kolab.rely(bo, { on: 'kj:export#R1', as: 'branch x' }))).toMatch(/^TenancyError: on: kj:export#R1 is retired, and lives on as kj:export#R1a, kj:export#R1b: nothing new relies on it/);
  // The holder says what it relies on now: the old link goes with its mark, and the new ones are pinned.
  expect(await kolab.writeDoc(bo, 'decisions', { version: 1, ops: [{ op: 'edit', id: 'D1', relies_on: ['kj:export#R1a', 'kj:export#R1b'] }] })).toMatchObject({ changed: false, doc: { marks: 0 } });
  expect((await kolab.listMarks(ann)).items.map((m) => m.as)).toStrictEqual(['work in hand']);
  expect(await kolab.unrely(boAgent, { on: 'kj:export#R1', as: 'work in hand' })).toStrictEqual({ removed: true, on: 'kj:export#R1' });
  expect((await kolab.listMarks(ann)).items).toStrictEqual([]);
  // What a retired statement relied on, it relies on no more.
  await kolab.writeDoc(bo, 'decisions', { version: 1, ops: [{ op: 'retire', id: 'D1' }] });
  expect((await kolab.listLinks(ann)).items).toStrictEqual([]);
});

test('a link to a statement covers what sits under it: a change beneath marks it, naming where; a change of order marks nothing', async () => {
  const { kolab, ann, bo } = await hub();
  await kolab.writeDoc(ann, 'spec', {
    ops: [
      { op: 'add', id: 'EXP', text: 'Export' },
      { op: 'add', id: 'EXP1', text: 'Dates are ISO 8601.', parent: 'EXP' },
      { op: 'add', id: 'EXP2', text: 'It has a header row.', parent: 'EXP' },
      { op: 'add', id: 'IMP', text: 'Import' },
    ],
  });
  await kolab.rely(bo, { on: 'kj:spec#EXP', as: 'the exporter' });
  await kolab.rely(bo, { on: 'kj:spec#EXP2', as: 'the exporter' });
  // Order alone: EXP2 before EXP1.
  expect(await kolab.writeDoc(ann, 'spec', { version: 1, ops: [{ op: 'edit', id: 'EXP2', after: 'EXP' }] })).toMatchObject({ changed: true, edited: [], marked: 0, doc: { version: 2 } });
  expect((await kolab.readDoc(ann, 'spec')).items.map((i) => i.id)).toStrictEqual(['EXP', 'EXP2', 'EXP1', 'IMP']);
  // A child edited: the section's link is marked, the sibling's isn't.
  expect(await kolab.writeDoc(ann, 'spec', { version: 2, ops: [{ op: 'edit', id: 'EXP1', text: 'Dates are ISO 8601, in UTC.' }] })).toMatchObject({ edited: ['EXP1'], marked: 1 });
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ reason: 'changed', on: 'kj:spec#EXP', was: { version: 1, text: 'Export' }, now: { version: 3, text: 'Export' }, under: ['EXP1'] }]);
  await kolab.rely(bo, { on: 'kj:spec#EXP', as: 'the exporter' });
  // A child added under it, and one moved out from under it, each mark it again.
  expect(await kolab.writeDoc(ann, 'spec', { version: 3, ops: [{ op: 'add', id: 'EXP3', text: 'It is UTF-8.', parent: 'EXP' }] })).toMatchObject({ marked: 1 });
  expect((await kolab.listMarks(bo)).items).toMatchObject([{ on: 'kj:spec#EXP', under: ['EXP3'] }]);
  await kolab.rely(bo, { on: 'kj:spec#EXP', as: 'the exporter' });
  expect(await kolab.writeDoc(ann, 'spec', { version: 4, ops: [{ op: 'edit', id: 'EXP3', parent: 'IMP' }] })).toMatchObject({ edited: ['EXP3'], marked: 1 });
  // A parent with something under it isn't retired alone.
  expect(await rejection(kolab.writeDoc(ann, 'spec', { version: 5, ops: [{ op: 'retire', id: 'EXP' }] }))).toMatch(/^LimitError: statement EXP2 sits under EXP, which this write retires: retire EXP2 too, or move it/);
  expect(await rejection(kolab.writeDoc(ann, 'spec', { version: 5, ops: [{ op: 'edit', id: 'EXP', parent: 'EXP1' }] }))).toMatch(/would sit under itself/);
});

test('relies_on sets what a statement relies on, exactly, across docs; a statement or a reference holds a link, never both', async () => {
  const { kolab, ann, bo } = await withExport();
  const made = await kolab.writeDoc(bo, 'decisions', {
    ops: [
      { op: 'add', id: 'D1', text: 'Dates are formatted by the database.', relies_on: ['kj:export#R2'] },
      { op: 'add', id: 'D2', text: 'A nightly job purges exports.', relies_on: ['kj:hub/export#R3', 'kj:decisions#D1'] },
    ],
  });
  expect(made).toMatchObject({ added: ['D1', 'D2'], doc: { marks: 0 } });
  expect((await kolab.readDoc(ann, 'decisions')).items.map((i) => [i.id, i.relies_on])).toStrictEqual([
    ['D1', [{ on: 'kj:export#R2', pinned: 1, marked: null }]],
    ['D2', [{ on: 'kj:decisions#D1', pinned: 1, marked: null }, { on: 'kj:export#R3', pinned: 1, marked: null }]],
  ]);
  // A change to R3 marks D2, which is Bo's, the doc being his; the doc says a mark waits in it.
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R3', text: 'An export is kept for 90 days.' }] });
  expect((await kolab.listDocs(ann)).docs.map((d) => [d.name, d.marks])).toStrictEqual([['decisions', 1], ['export', 0]]);
  expect((await kolab.listMarks(ann, { from: 'decisions' })).items).toMatchObject([{ on: 'kj:export#R3', from: 'kj:decisions#D2', whose: 'bo' }]);
  // Ann, a member, may answer it: she edits D2 and says what it relies on, which pins each again.
  expect(await kolab.writeDoc(ann, 'decisions', { version: 1, ops: [{ op: 'edit', id: 'D2', text: 'A nightly job purges exports after 90 days.', relies_on: ['kj:export#R3'] }] })).toMatchObject({ edited: ['D2'], doc: { marks: 0, version: 2 } });
  expect((await kolab.readStatement(ann, 'kj:decisions#D2')).relies_on).toMatchObject([{ on: 'kj:export#R3', pinned: 2, from: 'kj:decisions#D2', by: 'bo', marked: null }]);
  expect((await kolab.readStatement(ann, 'kj:export#R3')).relied_on_by).toMatchObject([{ from: 'kj:decisions#D2' }]);
  // konjir_rely from a statement is the same link; unrely removes it.
  expect(await kolab.rely(ann, { on: 'kj:export#R1', from: 'kj:decisions#D2' })).toMatchObject({ link: { on: 'kj:export#R1', from: 'kj:decisions#D2', by: 'ann' }, repinned: false });
  expect(await kolab.unrely(bo, { on: 'kj:export#R1', from: 'kj:decisions#D2' })).toStrictEqual({ removed: true, on: 'kj:export#R1' });
  expect(await kolab.unrely(bo, { on: 'kj:export#R1', from: 'kj:decisions#D2' })).toStrictEqual({ removed: false, on: 'kj:export#R1' });
  // Who removed a link is kept, with what it relied on and what held it: Ann's relies_on dropped D2's link to D1, and Bo removed its link to R1.
  expect((await kolab.db.query(`select r.target_statement, r.holder_statement, r.removed_by from doc_link_removal r order by r.removed_at`)).rows).toStrictEqual([
    { target_statement: 'D1', holder_statement: 'D2', removed_by: 'ann' }, { target_statement: 'R1', holder_statement: 'D2', removed_by: 'bo' },
  ]);
  // What is refused.
  expect(await rejection(kolab.rely(ann, { on: 'kj:export#R1' }))).toMatch(/^LimitError: say what relies on it/);
  expect(await rejection(kolab.rely(ann, { on: 'kj:export#R1', from: 'kj:decisions#D1', as: 'x' }))).toMatch(/^LimitError: give from or as, not both/);
  expect(await rejection(kolab.rely(ann, { on: 'kj:export#R1', from: 'kj:export#R1' }))).toMatch(/^LimitError: a statement doesn't rely on itself/);
  expect(await rejection(kolab.rely(ann, { on: 'kj:export', as: 'x' }))).toMatch(/^LimitError: on names the doc export and no statement of it/);
  expect(await rejection(kolab.unrely(ann, { on: 'kj:export@1#R1', as: 'x' }))).toMatch(/^LimitError: on names version 1: leave the version out here, kj:export#R1/);
  expect(await rejection(kolab.listLinks(ann, { from: 'kj:decisions@1#D1' }))).toMatch(/^LimitError: from names version 1: leave the version out here/);
  expect(await rejection(kolab.rely(ann, { on: 'kj:other/export#R1', as: 'x' }))).toMatch(/^LimitError: on names kolab other/);
  expect(await rejection(kolab.rely(ann, { on: 'kj:export#R9', as: 'x' }))).toMatch(/^TenancyError: on: doc export has no statement R9/);
  expect(await rejection(kolab.rely(ann, { on: 'kj:nope#R1', as: 'x' }))).toMatch(/^TenancyError: on: kolab hub has no doc nope/);
  expect(await rejection(kolab.writeDoc(bo, 'decisions', { version: 2, ops: [{ op: 'edit', id: 'D1', relies_on: ['kj:decisions#D1'] }] }))).toMatch(/a statement doesn't rely on itself/);
  expect(await rejection(kolab.writeDoc(bo, 'decisions', { version: 2, ops: [{ op: 'edit', id: 'D1', relies_on: ['kj:export#R9'] }] }))).toMatch(/doc export has no statement R9/);
});

test('a reference is its maker\'s alone; a person acts for their own agent\'s; a member who goes takes theirs', async () => {
  const { kolab, ann, bo, annAgent, boAgent } = await withExport();
  await kolab.rely(boAgent, { on: 'kj:export#R1', as: 'branch export-csv' });
  await kolab.rely(annAgent, { on: 'kj:export#R1', as: 'branch export-csv' });
  expect((await kolab.listLinks(ann, { on: 'kj:export#R1' })).items.map((l) => l.by)).toStrictEqual(['ann-claude', 'bo-claude']);
  expect((await kolab.listLinks(ann, { mine: true })).items.map((l) => l.by)).toStrictEqual(['ann-claude']);
  expect((await kolab.listLinks(ann, { as: 'branch export-csv', on: 'export' })).items).toHaveLength(2);
  // Ann's own reference of the same words is another link; neither she nor her agent can remove Bo's agent's, and Bo can.
  expect(await kolab.unrely(ann, { on: 'kj:export#R1', as: 'branch export-csv' })).toStrictEqual({ removed: false, on: 'kj:export#R1' });
  expect(await rejection(kolab.unrely(ann, { on: 'kj:export#R1', as: 'branch export-csv', of: 'bo-claude' }))).toMatch(/^AccessError: bo-claude names no one whose references are yours to act on in kolab hub/);
  expect(await rejection(kolab.unrely(annAgent, { on: 'kj:export#R1', as: 'branch export-csv', of: 'bo' }))).toMatch(/^AccessError: bo names no one whose references are yours to act on/);
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: 'A member exports their own orders as CSV.' }] });
  expect(await kolab.rely(bo, { on: 'kj:export#R1', as: 'branch export-csv', of: 'claude' })).toMatchObject({ link: { by: 'bo-claude', pinned: 2 }, repinned: true, settled: true });
  expect(await kolab.unrely(bo, { on: 'kj:export#R1', as: 'branch export-csv', of: 'bo/claude' })).toStrictEqual({ removed: true, on: 'kj:export#R1' });
  // The removal names the person who removed their agent's reference, and none of its words.
  expect((await kolab.db.query(`select to_jsonb(r) - 'id' - 'removed_at' - 'target_doc' as r from doc_link_removal r where r.removed_by = 'bo'`)).rows.map((x) => (x as { r: unknown }).r))
    .toStrictEqual([{ kolab_id: expect.any(String), target_statement: 'R1', holder_doc: null, holder_statement: null, removed_by: 'bo' }]);
  // Bo is removed: his references there go, and his agents'; a statement's links stay, being the doc's.
  await kolab.rely(boAgent, { on: 'kj:export#R2', as: 'pr 9' });
  await kolab.rely(bo, { on: 'kj:export#R2', as: 'pr 9' });
  await kolab.writeDoc(bo, 'decisions', { ops: [{ op: 'add', id: 'D1', text: 'Dates are formatted by the database.', relies_on: ['kj:export#R2'] }] });
  await kolab.removeKolabMember(ann, 'bo');
  expect((await kolab.listLinks(ann)).items.map((l) => [l.by, l.from ?? l.as])).toStrictEqual([['bo', 'kj:decisions#D1'], ['ann-claude', 'branch export-csv']]);
});

test('docs are their kolab\'s members\': no one else reads or writes one; only a person removes one, and its addresses still read', async () => {
  const { kolab, ann, bo, boAgent } = await withExport();
  await kolab.createKolab('open', { owner: 'ann', visibility: 'public' });
  const sam = await kolab.openSession('sam', 'product', { kolab: 'open' });
  for (const call of [kolab.listDocs(sam), kolab.readDoc(sam, 'export'), kolab.writeDoc(sam, 'export'), kolab.rely(sam, { on: 'kj:export#R1', as: 'x' }), kolab.listMarks(sam), kolab.listLinks(sam), kolab.readStatement(sam, 'kj:export#R1'), kolab.docHistory(sam, 'export')]) {
    expect(await rejection(call)).toMatch(/^AccessError: sam is not a member of kolab open: docs are for those who hold access there/);
  }
  // An address is read in its own kolab: a session in hub reads nothing of another's by naming it.
  expect(await rejection(kolab.readStatement(boAgent, 'kj:open/export#R1'))).toMatch(/^LimitError: address names kolab open: a statement is read and relied on in its own kolab, hub/);
  await kolab.rely(bo, { on: 'kj:export#R2', as: 'pr 9' });
  await kolab.writeDoc(bo, 'decisions', { ops: [{ op: 'add', id: 'D1', text: 'x', relies_on: ['kj:export#R1'] }, { op: 'add', id: 'D2', text: 'y' }] });
  await kolab.rely(bo, { on: 'kj:decisions#D2', from: 'kj:export#R1' });
  expect(await rejection(kolab.removeDoc(boAgent, 'export'))).toMatch(/^AccessError: bo-claude is an agent: only a person removes a doc/);
  expect(await kolab.removeDoc(bo, 'export')).toStrictEqual({ removed: true, doc: 'export', version: 2, retired: 3, marked: 2 });
  expect((await kolab.listDocs(ann)).docs.map((d) => d.name)).toStrictEqual(['decisions']);
  expect(await rejection(kolab.readDoc(ann, 'export'))).toMatch(/^TenancyError: doc export of kolab hub was removed/);
  expect(await rejection(kolab.writeDoc(ann, 'export'))).toMatch(/^TenancyError: doc export of kolab hub was removed, and its name is kept/);
  expect(await kolab.readStatement(ann, 'kj:export#R1')).toMatchObject({ doc_removed: true, statement: { retired: true, text: 'A member exports their orders as CSV.' } });
  expect((await kolab.listMarks(ann)).items.map((m) => [m.reason, m.from ?? m.as])).toStrictEqual([['retired', 'kj:decisions#D1'], ['retired', 'pr 9']]);
  // What its statements relied on went with it.
  expect((await kolab.listLinks(ann, { on: 'decisions' })).items).toStrictEqual([]);
  expect((await kolab.docHistory(ann, 'export')).items[0]).toMatchObject({ version: 2, note: 'removed', retired: ['R1', 'R2', 'R3'] });
});

test('a statement is read as an earlier version had it, and says whether it reads otherwise now', async () => {
  const { kolab, ann } = await withExport();
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R3', text: 'An export is kept for 90 days.' }, { op: 'add', id: 'R4', text: 'It is UTF-8.' }] });
  await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'retire', id: 'R2' }] });
  expect(await kolab.readStatement(ann, 'kj:export@1#R3')).toMatchObject({
    statement: { id: 'R3', text: 'An export is kept for 90 days.', version: 2, children: [] },
    at: { version: 1, text: 'An export is kept for 30 days.', parent: null, retired: false, changed_since: true },
    history: [{ version: 2, by: 'ann', text: 'An export is kept for 90 days.' }, { version: 1, by: 'ann', text: 'An export is kept for 30 days.' }],
  });
  expect((await kolab.readStatement(ann, 'kj:export@2#R3')).at).toMatchObject({ version: 2, changed_since: false });
  expect((await kolab.readStatement(ann, 'kj:export@1#R1')).at).toMatchObject({ changed_since: false });
  expect((await kolab.readStatement(ann, 'kj:export@2#R2')).at).toMatchObject({ retired: false, changed_since: true });
  expect(await rejection(kolab.readStatement(ann, 'kj:export@1#R4'))).toMatch(/^TenancyError: kj:export#R4 wasn't in doc export at version 1: it came in version 2 \(konjir_doc_history\)/);
  expect(await rejection(kolab.readStatement(ann, 'kj:export@9#R1'))).toMatch(/^TenancyError: doc export has no version 9: its versions run from 1 to 3/);
  // The doc as version 1 left it: R2 still in it, R3 as it read then, R4 not yet; no fingerprints, since a link pins what reads now.
  const then = await kolab.readDoc(ann, 'export', { version: 1 });
  expect(then.items).toStrictEqual([
    { id: 'R1', address: 'kj:export@1#R1', text: 'A member exports their orders as CSV.', parent: null, version: 1, retired: false },
    { id: 'R2', address: 'kj:export@1#R2', text: 'Exported dates are ISO 8601.', parent: null, version: 1, retired: false },
    { id: 'R3', address: 'kj:export@1#R3', text: 'An export is kept for 30 days.', parent: null, version: 1, retired: false },
  ]);
  expect((await kolab.readDoc(ann, 'export')).items.map((i) => i.id)).toStrictEqual(['R1', 'R3', 'R4']);
  expect(await rejection(kolab.readDoc(ann, 'export', { version: 4 }))).toMatch(/^TenancyError: doc export has no version 4/);
});

test('a doc is read a page at a time, in its order, and a statement is placed after another, first, or last', async () => {
  const { kolab, ann } = await hub();
  await kolab.writeDoc(ann, 'list', { ops: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ op: 'add' as const, id, text: `statement ${id}` })) });
  await kolab.writeDoc(ann, 'list', { version: 1, ops: [{ op: 'add', id: 'first', text: 'first', after: null }, { op: 'add', id: 'b2', text: 'after b', after: 'b' }, { op: 'edit', id: 'a', after: 'e' }] });
  const one = await kolab.readDoc(ann, 'list', { limit: 3 });
  expect(one.items.map((i) => i.id)).toStrictEqual(['first', 'b', 'b2']);
  const two = await kolab.readDoc(ann, 'list', { limit: 3, cursor: one.next });
  expect(two.items.map((i) => i.id)).toStrictEqual(['c', 'd', 'e']);
  const three = await kolab.readDoc(ann, 'list', { limit: 3, cursor: two.next });
  expect([three.items.map((i) => i.id), three.next]).toStrictEqual([['a'], null]);
  expect(await rejection(kolab.readDoc(ann, 'list', { cursor: one.next, version: 1 }))).toMatch(/^LimitError: invalid cursor: that isn't one this list gave. Pass the next it returned, unchanged, with the version it was read with or none/);
  // Placed between the same two again and again, until no number is left between them: the doc takes whole places again.
  let version = 2;
  for (let i = 0; i < 70; i++) await kolab.writeDoc(ann, 'list', { version: version++, ops: [{ op: 'add', id: `n${i}`, text: `n${i}`, after: 'first' }] });
  const ids = (await kolab.readDoc(ann, 'list', { limit: 200 })).items.map((i) => i.id);
  expect(ids.slice(0, 3)).toStrictEqual(['first', 'n69', 'n68']);
  expect(ids.slice(-7)).toStrictEqual(['n0', 'b', 'b2', 'c', 'd', 'e', 'a']);
  expect(new Set((await kolab.db.query<{ ord: number }>(`select ord from doc_statement`)).rows.map((r) => Number(r.ord))).size).toBe(77);
});

test('a write is checked whole before anything is written', async () => {
  const { kolab, ann } = await withExport();
  const refused: [unknown, RegExp][] = [
    [{ ops: 'x' }, /^LimitError: ops is the list of changes/],
    [{ ops: [{ op: 'move', id: 'R1' }] }, /^LimitError: change 1 has op "move": an op is add, edit or retire/],
    [{ ops: [{ op: 'add', text: 'x', became: [] }] }, /^LimitError: change 1 \(add\) takes id, text, parent, after, relies_on, not became/],
    [{ ops: [{ op: 'add', id: 'a b', text: 'x' }] }, /^LimitError: change 1's id "a b" is no statement id/],
    [{ ops: [{ op: 'add', text: '   ' }] }, /^LimitError: statement s1 has no text/],
    [{ ops: [{ op: 'add', text: 'x'.repeat(MAX_STATEMENT_TEXT + 1) }] }, /^LimitError: statement s1's text is 8,001 characters; the limit is 8,000/],
    [{ ops: [{ op: 'add', text: 'x', parent: 'R9' }] }, /^LimitError: change 1 \(add\)'s parent: export has no statement R9/],
    [{ ops: [{ op: 'edit', id: 'R1' }] }, /^LimitError: change 1 \(edit\): nothing of statement R1 is changed/],
    [{ ops: [{ op: 'edit', id: 'R1', text: 'a' }, { op: 'retire', id: 'R1' }] }, /^LimitError: change 2 \(retire\): statement R1 is changed twice in this write/],
    [{ ops: [{ op: 'retire', id: 'R1', became: ['R1'] }] }, /^LimitError: statement R1's became names R1, which is itself/],
    [{ ops: [{ op: 'retire', id: 'R1', became: ['R2'] }, { op: 'retire', id: 'R2' }] }, /^LimitError: statement R1's became names R2, which is retired/],
    [{ ops: [{ op: 'edit', id: 'R1', after: 'R1' }] }, /a statement can't come after itself/],
    [{ ops: Array.from({ length: MAX_DOC_OPS + 1 }, () => ({ op: 'add', text: 'x' })) }, /^LimitError: that is 501 changes in one write; the limit is 500/],
    [{ ops: [{ op: 'add', text: 'ok' }], title: 'two\nlines' }, /^LimitError: title is one line/],
    [{ ops: [{ op: 'add', text: 'ok' }], note: 'x'.repeat(501) }, /^LimitError: note is 501 characters; the limit is 500/],
  ];
  for (const [input, why] of refused) expect(await rejection(kolab.writeDoc(ann, 'export', { version: 1, ...(input as object) }))).toMatch(why);
  expect(await rejection(kolab.writeDoc(ann, 'bad name'))).toMatch(/^LimitError: "bad name" is no doc name/);
  // A good change after a bad one in the same write: none of it is there.
  expect(await rejection(kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'add', id: 'R4', text: 'fine' }, { op: 'edit', id: 'R9', text: 'x' }] }))).toMatch(/export has no statement R9/);
  expect((await kolab.readDoc(ann, 'export'))).toMatchObject({ version: 1, items: [{ id: 'R1' }, { id: 'R2' }, { id: 'R3' }] });
});

test('a person and their agents write docs at most so many times an hour between them', async () => {
  const { kolab, ann, annAgent, bo } = await withExport();
  kolab.docWrites.max = 3;
  await kolab.writeDoc(annAgent, 'export', { version: 1, ops: [{ op: 'add', text: 'two' }] });
  await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'add', text: 'three' }] });
  expect(await rejection(kolab.writeDoc(annAgent, 'export', { version: 3, ops: [{ op: 'add', text: 'four' }] }))).toMatch(/^LimitError: ann and ann's agents have written docs 3 times in the last hour, the most they do together \(3\): try again after \S+, and put several changes in one write/);
  // Bo's hour is his own, and a write that changes nothing spends none.
  expect(await kolab.writeDoc(bo, 'export', { version: 3, ops: [{ op: 'add', text: 'four' }] })).toMatchObject({ changed: true });
  expect(await kolab.writeDoc(ann, 'export', { version: 4, ops: [{ op: 'edit', id: 'R1', text: 'A member exports their orders as CSV.' }] })).toMatchObject({ changed: false });
});

test('an archived kolab\'s docs change no more, and an erased kolab\'s go with it', async () => {
  const { kolab, ann, bo } = await withExport();
  await kolab.rely(bo, { on: 'kj:export#R1', as: 'pr 1' });
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'edit', id: 'R1', text: 'changed' }] });
  await kolab.archive({ kolab: 'hub' });
  expect(await rejection(kolab.db.query(`update doc set title = 'x'`))).toMatch(/archived/);
  expect(await rejection(kolab.db.query(`delete from doc_mark`))).toMatch(/archived/);
  await kolab.unarchive({ kolab: 'hub' });
  const again = await kolab.openSession('ann', 'product', { kolab: 'hub' });
  await kolab.rely(again, { on: 'kj:export#R2', as: 'pr 2' });
  await kolab.unrely(again, { on: 'kj:export#R2', as: 'pr 2' });
  expect((await kolab.db.query<{ n: number }>(`select count(*)::int as n from doc_link_removal`)).rows[0].n).toBe(1);
  await kolab.eraseOwnKolab(again, 'hub');
  for (const t of ['doc', 'doc_version', 'doc_statement', 'doc_statement_rev', 'doc_link', 'doc_mark', 'doc_link_removal']) {
    expect((await kolab.db.query<{ n: number }>(`select count(*)::int as n from ${t}`)).rows[0].n).toBe(0);
  }
});

test('a person who deletes their account leaves their docs and statements, under the id the account was re-keyed to; their references go', async () => {
  const k = await openKolab();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']]) await k.signInWith({ provider: 'github', subject, login });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createKolab('anns', { owner: 'ann' });
  await k.grant('anns', 'bo', 'write');
  await k.grant('anns', 'bo-claude', 'write');
  const ann = await appSignIn(k, 'ann', 'anns');
  const bo = await appSignIn(k, 'bo', 'anns');
  const agent = await k.openSession('bo-claude', 'engineer', { kolab: 'anns' });
  await k.writeDoc(agent, 'export', { ops: [{ op: 'add', id: 'R1', text: 'A member exports their orders as CSV.' }] });
  await k.writeDoc(ann.access, 'decisions', { ops: [{ op: 'add', id: 'D1', text: 'Stream it.', relies_on: ['kj:export#R1'] }] });
  await k.rely(agent, { on: 'kj:export#R1', as: 'branch export-csv' });
  await k.rely(bo.access, { on: 'kj:decisions#D1', as: 'pr 4' });
  await k.deleteOwnAccount(bo.access, 'bo');
  const docs = (await k.listDocs(ann.access)).docs;
  expect(docs.map((d) => d.name)).toStrictEqual(['decisions', 'export']);
  expect(docs[1].owner).toMatch(/^deleted-[0-9a-f]{12}$/);
  expect(docs[1].made_by).toBe(`${docs[1].owner}-1`);
  expect((await k.docHistory(ann.access, 'export')).items.map((v) => v.by)).toStrictEqual([docs[1].made_by]);
  expect((await k.listLinks(ann.access)).items.map((l) => [l.by, l.from ?? l.as])).toStrictEqual([['ann', 'kj:decisions#D1']]);
  expect((await k.readDoc(ann.access, 'export')).items).toMatchObject([{ id: 'R1', text: 'A member exports their orders as CSV.' }]);
});

test('a tree fingerprint moves with the statement\'s words and with what is under it, and not with order', () => {
  const s = (id: string, text: string, parent: string | null = null): StatementState => ({ id, text, parent, ord: 0, retired: false, became: null, seq: 1, fingerprint: text, tree: text });
  const base = treeFingerprints([s('a', 'A'), s('b', 'B', 'a'), s('c', 'C', 'a'), s('d', 'D')]);
  expect(base.get('b')).toBe('B');
  expect(base.get('d')).toBe('D');
  expect(base.get('a')).not.toBe('A');
  expect(treeFingerprints([s('c', 'C', 'a'), s('a', 'A'), s('b', 'B', 'a')]).get('a')).toBe(base.get('a'));
  expect(treeFingerprints([s('a', 'A'), s('b', 'B2', 'a'), s('c', 'C', 'a')]).get('a')).not.toBe(base.get('a'));
  expect(treeFingerprints([s('a', 'A'), s('b', 'B', 'a')]).get('a')).not.toBe(base.get('a'));
  // applyOps gives ids of its own that no statement has had, retired ones counted.
  const applied = applyOps('d', [{ ...s('s2', 'x'), retired: true }, s('s7', 'y')], [{ op: 'add', text: 'new' }], 2);
  expect(applied.added).toStrictEqual(['s8']);
});
