// A doc's sources and their analysis (migration 0068; docs/plans/kolab-rethink.md, step 3): text
// from anywhere, put as snapshots; statements that restate it, each with the words it restates;
// what a changed source makes suspect; the verdicts of an analysis; adopting; and reverting.
import { expect, test } from '@jest/globals';
import { MAX_SOURCE_TEXT, MAX_SOURCES, SOURCE_PAGE_CHARS, SOURCE_PASSAGE } from '@konjir/types';
import { analysisMessage, freshPassages, passagePage, passagesOf, sourceMessage } from '@konjir/engine';
import { openKolab, rejection } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo and Cy write there; Ann has an agent there (ann-claude). */
async function hub() {
  const k = await openKolab();
  for (const id of ['ann', 'bo', 'cy', 'dee']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.createKolab('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'ann-claude']) await k.grant('hub', id, 'write');
  const ann = await k.openSession('ann', 'product', { kolab: 'hub' });
  const bo = await k.openSession('bo', 'engineer', { kolab: 'hub' });
  const cy = await k.openSession('cy', 'engineer', { kolab: 'hub' });
  const annAgent = await k.openSession('ann-claude', 'product', { kolab: 'hub' });
  return { kolab: k, ann, bo, cy, annAgent };
}

const TICKET_1 = [
  '# PROJ-1 Export orders',
  '',
  'A member can export their orders as CSV.',
  'Exports are kept for 30 days.',
  'Only an admin can delete an export.',
].join('\n');
/** The same ticket later: the retention changed, the deletion rule went, a line was added, and the first two rules swapped places. */
const TICKET_2 = [
  '# PROJ-1 Export orders',
  '',
  'Exports are kept for 90 days.',
  'A member can export their orders as CSV.',
  'An export of more than 10,000 orders is sent by email.',
].join('\n');

const said = (k: Awaited<ReturnType<typeof hub>>['kolab']) =>
  k.db.query<{ body: string; mentions: string[]; caused_by: string; agent_run: number }>(
    `select m.body, m.caused_by, m.agent_run, array(select x.actor_id from channel_mention x where x.message_id = m.id order by 1) as mentions
       from channel_message m join channel c on c.id = m.channel_id where c.name = 'kolab' and m.sent_by is null order by m.id`).then((r) => r.rows);

/** `hub` with Ann's doc `export`, its source `ticket` analysed into R1, R2 and R3, and Bo's doc `plan` whose P1 relies on R2. */
async function analysed() {
  const h = await hub();
  await h.kolab.putSource(h.ann, 'export', 'ticket', { text: TICKET_1, locator: 'jira:PROJ-1' });
  await h.kolab.analyse(h.ann, 'export', {
    source: 'ticket', snapshot: 1, version: 0,
    add: [
      { id: 'R1', text: 'A member exports their orders as CSV.', evidence: [{ exact: 'A member can export their orders as CSV.' }] },
      { id: 'R2', text: 'An export is kept for 30 days.', evidence: [{ exact: 'Exports are kept for 30 days.' }] },
      { id: 'R3', text: 'Only an admin deletes an export.', evidence: [{ exact: 'Only an admin can delete an export.' }] },
    ],
  });
  await h.kolab.writeDoc(h.bo, 'plan', { ops: [{ op: 'add', id: 'P1', text: 'A nightly job purges exports.', relies_on: ['kj:export@1#R2'] }] });
  return h;
}

test('a source is put as text from anywhere, read in passages, and analysed into statements that each quote it', async () => {
  const { kolab, ann, bo } = await hub();
  // The doc isn't there: the put makes it, empty, the putter's. Ann is who would analyse it, so no one is told.
  expect(await kolab.putSource(ann, 'export', 'ticket', { text: TICKET_1, locator: 'jira:PROJ-1' }))
    .toStrictEqual({ doc: 'export', source: 'ticket', changed: true, snapshot: 1, suspects: 0, told: null });
  expect(await said(kolab)).toStrictEqual([]);
  expect((await kolab.listDocs(bo)).docs).toMatchObject([{ name: 'export', owner: 'ann', version: 0, statements: 0 }]);
  expect(await kolab.readDoc(bo, 'export')).toMatchObject({ doc: { name: 'export', version: 0 }, version: 0, items: [], next: null });
  const listed = await kolab.listSources(bo, 'export');
  expect(listed).toMatchObject({ doc: 'export', version: 0, sources: [{ source: 'ticket', locator: 'jira:PROJ-1', snapshot: 1, gone: false, chars: TICKET_1.length, put_by: 'ann', analysed: 0, statements: 0, suspects: 0 }] });
  // Never analysed, all of it is new: its lines, numbered, the blank one among them.
  expect(await kolab.readSource(bo, 'export', 'ticket')).toMatchObject({ version: 0, show: 'new', passages: [{ from: 1, to: 1, text: '# PROJ-1 Export orders' }, { from: 3, to: 5 }], next_after: null });
  expect((await kolab.readSource(bo, 'export', 'ticket', { show: 'all' })).passages).toStrictEqual([{ from: 1, to: 5, text: TICKET_1 }]);
  // The same text, spaced another way, is no change, and says where it is from anew.
  expect(await kolab.putSource(bo, 'export', 'ticket', { text: `${TICKET_1.replace(/\n/g, '\r\n\r\n')}  \n`, locator: 'https://jira.example/PROJ-1' }))
    .toStrictEqual({ doc: 'export', source: 'ticket', changed: false, snapshot: 1, suspects: 0, told: null });
  expect((await kolab.listSources(bo, 'export')).sources[0]).toMatchObject({ locator: 'https://jira.example/PROJ-1', put_by: 'ann', chars: TICKET_1.length });
  expect((await kolab.db.query(`select count(*)::int as n from doc_source_put`)).rows[0]).toStrictEqual({ n: 1 });
  // An analysis names the snapshot and the version it read, and every quote is the source's own words.
  const add = [
    { id: 'R1', text: 'A member exports their orders as CSV.', evidence: [{ exact: 'A member can export their orders as CSV.' }] },
    { id: 'R2', text: 'An export is kept for 30 days.', evidence: [{ exact: 'kept for 30 days', prefix: 'Exports are' }] },
  ];
  expect(await rejection(kolab.analyse(bo, 'export', { source: 'ticket', snapshot: 2, version: 0, add }))).toMatch(/source ticket of doc export is at snapshot 1, not 2/);
  expect(await rejection(kolab.analyse(bo, 'export', { source: 'ticket', snapshot: 1, version: 1, add }))).toMatch(/doc export is at version 0, not 1/);
  expect(await rejection(kolab.analyse(bo, 'export', { source: 'ticket', snapshot: 1, version: 0, add: [{ text: 'Exports are zipped.', evidence: [{ exact: 'Exports are zipped.' }] }] })))
    .toMatch(/new statement 1's evidence "Exports are zipped\." isn't in source ticket at snapshot 1 word for word/);
  expect(await rejection(kolab.analyse(bo, 'export', { source: 'ticket', snapshot: 1, version: 0, add: [{ text: 'An export is kept.', evidence: [{ exact: 'kept for 30 days', prefix: 'Imports are' }] }] })))
    .toMatch(/where its prefix or suffix agrees/);
  expect(await rejection(kolab.analyse(bo, 'export', { source: 'ticket', snapshot: 1, version: 0, add: [{ text: 'Exports are CSV.', evidence: [] }] }))).toMatch(/new statement 1 needs evidence/);
  expect(await rejection(kolab.analyse(bo, 'export', { source: 'none', snapshot: 1, version: 0, add }))).toMatch(/doc export has no source none/);
  expect(await kolab.analyse(bo, 'export', { source: 'ticket', snapshot: 1, version: 0, add })).toMatchObject({
    doc: { name: 'export', version: 1, statements: 2 }, source: 'ticket', snapshot: 1, kept: [], revised: [], retired: [], added: ['R1', 'R2'], kept_edited: [], suspects_left: 0, analysed: true, marked: 0,
  });
  expect((await kolab.docHistory(ann, 'export')).items).toMatchObject([{ version: 1, by: 'bo', note: 'analysis of ticket at snapshot 1' }]);
  expect((await kolab.listSources(ann, 'export')).sources[0]).toMatchObject({ snapshot: 1, analysed: 1, statements: 2, suspects: 0 });
  // Analysed through: what no statement restates was passed over, and isn't new again.
  expect(await kolab.readSource(ann, 'export', 'ticket')).toMatchObject({ show: 'new', passages: [], next_after: null });
  // For members only.
  const dee = await kolab.openSession('dee', 'engineer', {});
  await kolab.createKolab('dees', { owner: 'dee' });
  expect(await rejection(kolab.listSources(await kolab.openSession('dee', 'engineer', { kolab: 'dees' }), 'export'))).toMatch(/has no doc export/);
  void dee;
});

test('a source put with other text makes suspect the statements whose words are no longer there, and an analysis says what became of each', async () => {
  const { kolab, ann, bo, cy } = await analysed();
  // Bo puts it; Ann, whose doc it is, is who analyses, and is told.
  expect(await kolab.putSource(bo, 'export', 'ticket', { text: TICKET_2 })).toStrictEqual({ doc: 'export', source: 'ticket', changed: true, snapshot: 2, suspects: 2, told: 'ann' });
  expect(await said(kolab)).toMatchObject([{
    mentions: ['ann'], caused_by: 'bo', agent_run: 0,
    body: '@ann bo put source ticket of kj:export with new text (snapshot 2): 2 statements with evidence in it are suspect. konjir_list_suspects doc=export source=ticket shows each suspect with what its words read as now, and konjir_read_source the text that is new; konjir_analyse gives each suspect a verdict and adds what the new text says.',
  }]);
  // Suspect changes nothing a statement says, and marks no link: the line that only moved isn't suspect at all.
  expect((await kolab.readDoc(cy, 'export')).items.map((s) => [s.id, s.text])).toStrictEqual([
    ['R1', 'A member exports their orders as CSV.'], ['R2', 'An export is kept for 30 days.'], ['R3', 'Only an admin deletes an export.']]);
  expect((await kolab.listMarks(bo, { on: 'export' })).items).toStrictEqual([]);
  expect((await kolab.listSources(cy, 'export')).sources[0]).toMatchObject({ snapshot: 2, analysed: 1, statements: 3, suspects: 2, locator: 'jira:PROJ-1', put_by: 'bo' });
  const suspects = await kolab.listSuspects(cy, 'export', 'ticket');
  expect(suspects).toMatchObject({
    doc: 'export', source: 'ticket', snapshot: 2, version: 1, next: null,
    items: [
      { id: 'R2', address: 'kj:export#R2', text: 'An export is kept for 30 days.', evidence: [{ exact: 'Exports are kept for 30 days.', found: { status: 'fuzzy', quote: { exact: 'Exports are kept for 90 days.' } } }] },
      { id: 'R3', address: 'kj:export#R3', evidence: [{ exact: 'Only an admin can delete an export.', found: { status: 'orphan' } }] },
    ],
  });
  // The quote it offers is in the text word for word, where it stands.
  const offered = (suspects.items[0].evidence[0].found as { quote: { exact: string; prefix?: string; suffix?: string } }).quote;
  expect(offered).toStrictEqual({ exact: 'Exports are kept for 90 days.', prefix: '# PROJ-1 Export orders', suffix: 'A member can export their' });
  expect((await kolab.listSuspects(cy, 'export', 'ticket', { limit: 1 })).next).not.toBeNull();
  // What is new to read: the lines that weren't there, not the one that moved.
  expect((await kolab.readSource(cy, 'export', 'ticket')).passages).toStrictEqual([
    { from: 3, to: 3, text: 'Exports are kept for 90 days.' }, { from: 5, to: 5, text: 'An export of more than 10,000 orders is sent by email.' }]);
  // Only a suspect takes a verdict; done means every suspect has one.
  const base = { source: 'ticket', snapshot: 2, version: 1 };
  expect(await rejection(kolab.analyse(ann, 'export', { ...base, verdicts: [{ id: 'R1', verdict: 'retire' }] }))).toMatch(/kj:export#R1 isn't suspect in source ticket/);
  expect(await rejection(kolab.analyse(ann, 'export', { ...base, verdicts: [{ id: 'R3', verdict: 'retire' }] }))).toMatch(/1 of doc export's statements would still be suspect in source ticket/);
  expect(await rejection(kolab.analyse(ann, 'export', { ...base, verdicts: [{ id: 'R2', verdict: 'revise', text: 'An export is kept for 90 days.', evidence: [{ exact: 'Exports are kept for 30 days.' }] }, { id: 'R3', verdict: 'retire' }] })))
    .toMatch(/statement R2's evidence "Exports are kept for 30 days\." isn't in source ticket at snapshot 2/);
  expect(await rejection(kolab.analyse(ann, 'export', { ...base, verdicts: [{ id: 'R2', verdict: 'keep' }, { id: 'R3', verdict: 'retire' }] }))).toMatch(/a keep verdict gives the words of source ticket it restates now/);
  expect(await kolab.analyse(ann, 'export', {
    ...base, note: 'ninety days',
    verdicts: [{ id: 'R2', verdict: 'revise', text: 'An export is kept for 90 days.', evidence: [offered] }, { id: 'R3', verdict: 'retire' }],
    add: [{ id: 'R4', text: 'An export of more than 10,000 orders is sent by email.', after: 'R2', evidence: [{ exact: 'An export of more than 10,000 orders is sent by email.' }] }],
  })).toMatchObject({ doc: { version: 2, statements: 3 }, kept: [], revised: ['R2'], retired: ['R3'], added: ['R4'], kept_edited: [], suspects_left: 0, analysed: true, marked: 1 });
  expect((await kolab.readDoc(cy, 'export')).items.map((s) => [s.id, s.text])).toStrictEqual([
    ['R1', 'A member exports their orders as CSV.'], ['R2', 'An export is kept for 90 days.'], ['R4', 'An export of more than 10,000 orders is sent by email.']]);
  // The revision marks the link that relied on R2, as any write would, and Bo is told.
  expect((await kolab.listMarks(bo, { on: 'export' })).items).toMatchObject([{ reason: 'changed', from: 'kj:plan#P1', on: 'kj:export#R2' }]);
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['bo'], caused_by: 'ann' });
  expect((await said(kolab)).at(-1)!.body).toMatch(/^@bo ann changed kj:export in version 2 \("ninety days"\), and a link you are to settle is marked:/);
  expect((await kolab.listSources(cy, 'export')).sources[0]).toMatchObject({ snapshot: 2, analysed: 2, statements: 3, suspects: 0 });
  expect((await kolab.readSource(cy, 'export', 'ticket')).passages).toStrictEqual([]);
  expect((await kolab.listSuspects(cy, 'export', 'ticket')).items).toStrictEqual([]);
  // The evidence a statement had is kept with the versions it held through.
  expect((await kolab.db.query(`select statement_id, from_seq, to_seq, exact from doc_evidence order by statement_id, from_seq`)).rows).toStrictEqual([
    { statement_id: 'R1', from_seq: 1, to_seq: null, exact: 'A member can export their orders as CSV.' },
    { statement_id: 'R2', from_seq: 1, to_seq: 2, exact: 'Exports are kept for 30 days.' },
    { statement_id: 'R2', from_seq: 2, to_seq: null, exact: 'Exports are kept for 90 days.' },
    { statement_id: 'R3', from_seq: 1, to_seq: 2, exact: 'Only an admin can delete an export.' },
    { statement_id: 'R4', from_seq: 2, to_seq: null, exact: 'An export of more than 10,000 orders is sent by email.' },
  ]);
  // Put back as it was, the ticket makes suspect what the analysis made of it; put as it is again, nothing is.
  expect(await kolab.putSource(ann, 'export', 'ticket', { text: TICKET_1 })).toMatchObject({ changed: true, snapshot: 3, suspects: 2, told: null });
  expect(await kolab.putSource(ann, 'export', 'ticket', { text: TICKET_2 })).toMatchObject({ changed: true, snapshot: 4, suspects: 0 });
});

test('a statement kept though its quoted words changed is told to the doc\'s owner, a split names what it became, and an analysis goes on in another', async () => {
  const { kolab, ann, bo } = await analysed();
  await kolab.putSource(ann, 'export', 'ticket', { text: TICKET_2 });
  const base = { source: 'ticket', snapshot: 2 };
  // Bo keeps R2 as it reads, on the new words, and isn't done: R3 is still suspect.
  expect(await kolab.analyse(bo, 'export', { ...base, version: 1, done: false, verdicts: [{ id: 'R2', verdict: 'keep', evidence: [{ exact: 'Exports are kept for 90 days.' }] }] })).toMatchObject({
    kept: ['R2'], revised: [], kept_edited: [{ id: 'R2', was: ['Exports are kept for 30 days.'], now: ['Exports are kept for 90 days.'] }], suspects_left: 1, analysed: false, marked: 0,
  });
  expect((await said(kolab)).at(-1)).toStrictEqual({
    mentions: ['ann'], caused_by: 'bo', agent_run: 0,
    body: [
      '@ann bo analysed source ticket of kj:export (version 2) and kept 1 statement as it reads though the words it quotes changed:',
      '- kj:export#R2: "Exports are kept for 30 days." is now "Exports are kept for 90 days."',
      'If a statement no longer says what its source does, konjir_revert_doc doc=export version=2 undoes the analysis. The quoted words are the source\'s, not Kolab\'s.',
    ].join('\n'),
  });
  expect((await kolab.listSources(ann, 'export')).sources[0]).toMatchObject({ analysed: 1, suspects: 1 });
  // The link to R2 isn't marked: the statement reads as it did.
  expect((await kolab.listMarks(bo, { on: 'export' })).items).toStrictEqual([]);
  // A split retires the statement and names statements this analysis adds.
  expect(await rejection(kolab.analyse(bo, 'export', { ...base, version: 2, verdicts: [{ id: 'R3', verdict: 'split', became: ['R9'] }] }))).toMatch(/statement R3 became R9, which this analysis doesn't add/);
  expect(await kolab.analyse(bo, 'export', {
    ...base, version: 2, verdicts: [{ id: 'R3', verdict: 'split', became: ['R5'] }],
    add: [{ id: 'R5', text: 'A large export is sent by email.', evidence: [{ exact: 'An export of more than 10,000 orders is sent by email.' }] }],
  })).toMatchObject({ kept: [], retired: ['R3'], added: ['R5'], kept_edited: [], suspects_left: 0, analysed: true });
  expect((await kolab.readStatement(ann, 'kj:export#R3')).statement).toMatchObject({ retired: true, became: ['R5'] });
  // A verdict carries what it needs and nothing else.
  for (const [verdict, message] of [
    [{ id: 'R1', verdict: 'retire', text: 'x' }, /a retire verdict takes no text/],
    [{ id: 'R1', verdict: 'revise', evidence: [{ exact: 'x' }] }, /a revise verdict gives its new text/],
    [{ id: 'R1', verdict: 'keep', became: ['R5'] }, /a keep verdict takes no became/],
    [{ id: 'R1', verdict: 'merge' }, /verdict is one of keep, revise, retire, split/],
  ] as const) {
    expect(await rejection(kolab.analyse(bo, 'export', { ...base, version: 3, verdicts: [verdict as never] }))).toMatch(message);
  }
  expect(await rejection(kolab.analyse(bo, 'export', { ...base, version: 3, done: false }))).toMatch(/nothing to analyse/);
});

test('a derived statement\'s words are its source\'s until it is adopted; its place is anyone\'s', async () => {
  const { kolab, ann, bo } = await analysed();
  const derived = /kj:export#R2 restates source ticket, which changes it through an analysis \(konjir_analyse\) and nothing else: to change or retire it by hand, adopt it first \(konjir_adopt\)/;
  expect(await rejection(kolab.writeDoc(bo, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', text: 'An export is kept for a year.' }] }))).toMatch(derived);
  expect(await rejection(kolab.writeDoc(bo, 'export', { version: 1, ops: [{ op: 'retire', id: 'R2' }] }))).toMatch(derived);
  // Moved, and given a statement of a member's own beside it, it is still the source's.
  expect(await kolab.writeDoc(bo, 'export', { version: 1, ops: [{ op: 'edit', id: 'R2', after: null }, { op: 'add', id: 'N1', text: 'Exports are a paid feature.' }] })).toMatchObject({ changed: true, added: ['N1'] });
  expect((await kolab.readDoc(ann, 'export')).items.map((s) => s.id)).toStrictEqual(['R2', 'R1', 'R3', 'N1']);
  // Adopted, it keeps its text and address and lets go of its source.
  expect(await rejection(kolab.adopt(bo, 'kj:export#N1'))).toMatch(/kj:export#N1 is authored already/);
  expect(await kolab.adopt(bo, 'kj:export#R2')).toMatchObject({ doc: { version: 3 }, statement: 'kj:export#R2', version: 3, sources: ['ticket'] });
  expect((await kolab.docHistory(ann, 'export')).items[0]).toMatchObject({ version: 3, by: 'bo', note: 'adopted R2, which restated ticket' });
  expect((await kolab.listMarks(bo, { on: 'export' })).items).toStrictEqual([]);
  expect((await kolab.listSources(ann, 'export')).sources[0]).toMatchObject({ statements: 2 });
  expect(await kolab.writeDoc(bo, 'export', { version: 3, ops: [{ op: 'edit', id: 'R2', text: 'An export is kept for a year.' }] })).toMatchObject({ edited: ['R2'], marked: 1 });
  // Its source's change no longer reaches it.
  expect(await kolab.putSource(bo, 'export', 'ticket', { text: TICKET_2 })).toMatchObject({ suspects: 1 });
  expect((await kolab.listSuspects(ann, 'export', 'ticket')).items.map((s) => s.id)).toStrictEqual(['R3']);
  // An adopted suspect is suspect no more.
  await kolab.adopt(ann, 'kj:export#R3');
  expect((await kolab.listSources(ann, 'export')).sources[0]).toMatchObject({ statements: 1, suspects: 0 });
});

test('a source that is gone makes every statement of it suspect, each retired, adopted, or kept by another source', async () => {
  const { kolab, ann, bo } = await analysed();
  // A second source says R1 too.
  await kolab.putSource(ann, 'export', 'notes.md', { text: 'Orders export as CSV, one file a member.' });
  await kolab.analyse(ann, 'export', { source: 'notes.md', snapshot: 1, version: 1, add: [{ id: 'N1', text: 'An export is one file.', evidence: [{ exact: 'one file a member' }] }] });
  await kolab.db.exec(`insert into doc_evidence(doc_id, statement_id, from_seq, n, kolab_id, source, exact) select doc_id, 'R1', 2, 0, kolab_id, 'notes.md', 'Orders export as CSV' from doc_source where name = 'notes.md'`);
  expect(await rejection(kolab.putSource(bo, 'export', 'ticket', { gone: true, text: 'x' }))).toMatch(/give text, or gone=true, not both/);
  expect(await rejection(kolab.putSource(bo, 'export', 'other', { gone: true }))).toMatch(/doc export has no source other to put as gone/);
  expect(await kolab.putSource(bo, 'export', 'ticket', { gone: true })).toStrictEqual({ doc: 'export', source: 'ticket', changed: true, snapshot: 2, suspects: 3, told: 'ann' });
  expect((await said(kolab)).at(-1)!.body).toBe('@ann bo put source ticket of kj:export as gone (snapshot 2): 3 statements with evidence in it are suspect. konjir_list_suspects doc=export source=ticket shows them; konjir_analyse retires each, or keeps one that another source still says, and konjir_adopt keeps one as authored.');
  expect(await kolab.putSource(bo, 'export', 'ticket', { gone: true })).toMatchObject({ changed: false, snapshot: 2, suspects: 3 });
  expect((await kolab.listSources(ann, 'export')).sources).toMatchObject([{ source: 'notes.md', gone: false }, { source: 'ticket', gone: true, chars: 0, suspects: 3 }]);
  expect((await kolab.listSuspects(ann, 'export', 'ticket')).items.map((s) => [s.id, s.evidence.map((e) => e.found.status)])).toStrictEqual([['R1', ['orphan']], ['R2', ['orphan']], ['R3', ['orphan']]]);
  expect(await kolab.readSource(ann, 'export', 'ticket', { show: 'all' })).toMatchObject({ passages: [], next_after: null });
  const base = { source: 'ticket', snapshot: 2, version: 2, done: false };
  // Nothing quotes a source that is gone; a keep stands only on another source.
  expect(await rejection(kolab.analyse(ann, 'export', { ...base, verdicts: [{ id: 'R2', verdict: 'keep', evidence: [{ exact: 'Exports are kept for 30 days.' }] }] }))).toMatch(/source ticket is gone, so nothing quotes it/);
  expect(await rejection(kolab.analyse(ann, 'export', { ...base, verdicts: [{ id: 'R2', verdict: 'keep' }] }))).toMatch(/ticket is gone and no other source says it, so retire it, or adopt it/);
  await kolab.adopt(ann, 'kj:export#R2');
  expect(await kolab.analyse(ann, 'export', { source: 'ticket', snapshot: 2, version: 3, verdicts: [{ id: 'R1', verdict: 'keep' }, { id: 'R3', verdict: 'retire' }] }))
    .toMatchObject({ kept: ['R1'], retired: ['R3'], kept_edited: [], suspects_left: 0, analysed: true });
  expect((await kolab.listSources(ann, 'export')).sources).toMatchObject([{ source: 'notes.md', statements: 2, suspects: 0 }, { source: 'ticket', gone: true, statements: 0, suspects: 0, analysed: 2 }]);
  // It comes back as a first text would.
  expect(await kolab.putSource(ann, 'export', 'ticket', { text: TICKET_1 })).toMatchObject({ changed: true, snapshot: 3, suspects: 0 });
});

test('a version is reverted: an analysis undone leaves its statements as they were, suspect again, and its source to be read anew', async () => {
  const { kolab, ann, bo, cy } = await analysed();
  await kolab.putSource(ann, 'export', 'ticket', { text: TICKET_2 });
  await kolab.analyse(cy, 'export', {
    source: 'ticket', snapshot: 2, version: 1,
    verdicts: [{ id: 'R2', verdict: 'revise', text: 'An export is kept for 90 days.', evidence: [{ exact: 'Exports are kept for 90 days.' }] }, { id: 'R3', verdict: 'retire' }],
    add: [{ id: 'R4', text: 'A large export is sent by email.', evidence: [{ exact: 'An export of more than 10,000 orders is sent by email.' }] }],
  });
  expect((await kolab.listMarks(bo, { on: 'export' })).items).toHaveLength(1);
  const before = (await said(kolab)).length;
  expect(await rejection(kolab.revertDoc(bo, 'export', 3))).toMatch(/doc export has no version 3: its versions run from 1 to 2/);
  expect(await kolab.revertDoc(bo, 'export', 2)).toMatchObject({ doc: { version: 3, statements: 3 }, reverted: 2, restored: ['R2', 'R3'], retired: ['R4'], marked: 0, suspects: 2 });
  expect((await kolab.readDoc(ann, 'export')).items.map((s) => [s.id, s.text])).toStrictEqual([
    ['R1', 'A member exports their orders as CSV.'], ['R2', 'An export is kept for 30 days.'], ['R3', 'Only an admin deletes an export.']]);
  expect((await kolab.docHistory(ann, 'export')).items[0]).toMatchObject({ version: 3, by: 'bo', note: 'reverts version 2' });
  // The mark the analysis opened is settled: R2 reads again as the link pinned it.
  expect((await kolab.listMarks(bo, { on: 'export' })).items).toStrictEqual([]);
  // They hold the evidence they held, which the ticket as it reads today doesn't have: suspect again, all of it to be read, and Ann is told.
  expect((await kolab.listSources(ann, 'export')).sources[0]).toMatchObject({ snapshot: 2, analysed: 0, statements: 3, suspects: 2 });
  expect((await kolab.listSuspects(ann, 'export', 'ticket')).items.map((s) => s.id)).toStrictEqual(['R2', 'R3']);
  expect((await kolab.readSource(ann, 'export', 'ticket')).passages).toStrictEqual([{ from: 1, to: 1, text: '# PROJ-1 Export orders' }, { from: 3, to: 5, text: TICKET_2.split('\n').slice(2).join('\n') }]);
  expect((await said(kolab)).slice(before)).toMatchObject([{
    mentions: ['ann'], caused_by: 'bo',
    body: '@ann bo reverted version 2 of kj:export, and source ticket is to be analysed again (snapshot 2): 2 statements with evidence in it are suspect. konjir_list_suspects doc=export source=ticket shows each suspect with what its words read as now, and konjir_read_source the text that is new; konjir_analyse gives each suspect a verdict and adds what the new text says.',
  }]);
  // A revert is a version, and is reverted as one: the analysis stands again.
  expect(await kolab.revertDoc(ann, 'export', 3)).toMatchObject({ doc: { version: 4 }, restored: ['R2', 'R4'], retired: ['R3'], suspects: 0 });
  expect((await kolab.readDoc(ann, 'export')).items.map((s) => [s.id, s.text])).toStrictEqual([
    ['R1', 'A member exports their orders as CSV.'], ['R2', 'An export is kept for 90 days.'], ['R4', 'A large export is sent by email.']]);
  expect((await kolab.listSources(ann, 'export')).sources[0]).toMatchObject({ statements: 3, suspects: 0 });
  // What changed again since can't be reverted from under the later change.
  expect(await rejection(kolab.revertDoc(ann, 'export', 2))).toMatch(/kj:export#R2, kj:export#R3, kj:export#R4 changed again after version 2 of doc export: revert the later version first/);
});

test('any write is reverted, an adoption too; a statement something later sits under can\'t be taken away', async () => {
  const { kolab, ann, bo } = await analysed();
  await kolab.writeDoc(ann, 'export', { version: 1, ops: [{ op: 'add', id: 'S1', text: 'Limits' }] });
  await kolab.writeDoc(ann, 'export', { version: 2, ops: [{ op: 'add', id: 'S2', text: 'An export holds at most a million orders.', parent: 'S1' }] });
  expect(await rejection(kolab.revertDoc(bo, 'export', 2))).toMatch(/reverting version 2 of doc export would leave kj:export#S2 under kj:export#S1, which is retired/);
  expect(await kolab.revertDoc(bo, 'export', 3)).toMatchObject({ doc: { version: 4 }, restored: [], retired: ['S2'] });
  expect(await kolab.revertDoc(bo, 'export', 2)).toMatchObject({ doc: { version: 5 }, retired: ['S1'] });
  // An adoption reverted, the statement restates its source again.
  await kolab.adopt(ann, 'kj:export#R3');
  expect((await kolab.listSources(ann, 'export')).sources[0]).toMatchObject({ statements: 2, analysed: 1 });
  expect(await kolab.revertDoc(bo, 'export', 6)).toMatchObject({ doc: { version: 7 }, restored: [], retired: [], suspects: 0 });
  expect((await kolab.listSources(ann, 'export')).sources[0]).toMatchObject({ statements: 3, analysed: 1 });
  expect(await rejection(kolab.writeDoc(bo, 'export', { version: 7, ops: [{ op: 'retire', id: 'R3' }] }))).toMatch(/adopt it first/);
  // An edit reverted reads as before, and settles the mark it opened.
  await kolab.adopt(ann, 'kj:export#R2');
  await kolab.writeDoc(ann, 'export', { version: 8, ops: [{ op: 'edit', id: 'R2', text: 'An export is kept for a week.' }] });
  expect((await kolab.listMarks(bo, { on: 'export' })).items).toHaveLength(1);
  expect(await kolab.revertDoc(ann, 'export', 9)).toMatchObject({ restored: ['R2'], retired: [] });
  expect((await kolab.readStatement(bo, 'kj:export#R2')).statement.text).toBe('An export is kept for 30 days.');
  expect((await kolab.listMarks(bo, { on: 'export' })).items).toStrictEqual([]);
  expect(await rejection(kolab.revertDoc(ann, 'export', 0))).toMatch(/version is the version to undo/);
});

test('whoever analyses is the doc owner\'s delegate when they chose one; an agent\'s put counts in its run, and puts are held to an hour\'s budget', async () => {
  const { kolab, ann, bo, annAgent } = await analysed();
  await kolab.setDelegate(ann, 'analyse', 'ann-claude');
  expect(await kolab.putSource(bo, 'export', 'ticket', { text: TICKET_2 })).toMatchObject({ told: 'ann-claude' });
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['ann-claude'], caused_by: 'bo', agent_run: 0 });
  // The delegate's own put tells no one; its analysis tells Ann what it kept on changed words.
  expect(await kolab.putSource(annAgent, 'export', 'ticket', { text: `${TICKET_2}\nExports are free.` })).toMatchObject({ snapshot: 3, told: null });
  expect(await kolab.analyse(annAgent, 'export', {
    source: 'ticket', snapshot: 3, version: 1,
    verdicts: [{ id: 'R2', verdict: 'keep', evidence: [{ exact: 'Exports are kept for 90 days.' }] }, { id: 'R3', verdict: 'retire' }],
  })).toMatchObject({ kept_edited: [{ id: 'R2' }] });
  expect((await said(kolab)).at(-1)).toMatchObject({ mentions: ['ann'], caused_by: 'ann-claude' });
  expect((await said(kolab)).at(-1)!.agent_run).toBeGreaterThan(0);
  // An agent putting a source someone else analyses: its message counts in its run too.
  await kolab.setDelegate(ann, 'analyse', null);
  expect(await kolab.putSource(annAgent, 'export', 'ticket', { text: TICKET_1 })).toMatchObject({ told: 'ann' });
  expect((await said(kolab)).at(-1)!.agent_run).toBeGreaterThan(0);
  // A person and their agents share an hour's puts; an unchanged put costs none.
  kolab.sourcePuts.max = 3;
  expect(await kolab.putSource(ann, 'export', 'ticket', { text: TICKET_1 })).toMatchObject({ changed: false });
  expect(await rejection(kolab.putSource(ann, 'export', 'ticket', { text: TICKET_2 }))).toMatch(/ann and ann's agents have put sources with other text 3 times in the last hour, the most they do together \(3\): try again after /);
  expect(await kolab.putSource(bo, 'export', 'ticket', { text: TICKET_2 })).toMatchObject({ changed: true });
});

test('what a source is held to: its name, its text, how many a doc has, and the kolab it is in', async () => {
  const { kolab, ann, bo } = await hub();
  for (const bad of ['', 'a b', 'a/b', 'a#b', 'x'.repeat(101)]) expect(await rejection(kolab.putSource(ann, 'export', bad, { text: 'x' }))).toMatch(/is no source name/);
  expect(await rejection(kolab.putSource(ann, 'export', 'ticket', {}))).toMatch(/give the source's text, or gone=true/);
  expect(await rejection(kolab.putSource(ann, 'export', 'ticket', { text: ' \n ' }))).toMatch(/give the source's text/);
  expect(await rejection(kolab.putSource(ann, 'export', 'ticket', { text: 'x'.repeat(MAX_SOURCE_TEXT + 1) }))).toMatch(/more than a source holds \(200,000\): put it as several sources/);
  expect(await rejection(kolab.putSource(ann, 'export', 'ticket', { text: 'a\u0000b' }))).toMatch(/NUL/);
  expect(await rejection(kolab.putSource(ann, 'export', 'ticket', { text: 'x', locator: 'a\nb' }))).toMatch(/locator is one line/);
  // Nothing was made by a put that was refused.
  expect((await kolab.listDocs(ann)).docs).toStrictEqual([]);
  await kolab.putSource(ann, 'export', 'ticket', { text: 'x'.repeat(MAX_SOURCE_TEXT) });
  kolab.sourcePuts.max = 1000;
  for (let i = 1; i < MAX_SOURCES; i++) await kolab.putSource(ann, 'export', `s${i}`, { text: `text ${i}` });
  expect(await rejection(kolab.putSource(bo, 'export', 'one-more', { text: 'x' }))).toMatch(/doc export has 20 sources, the most a doc has \(20\)/);
  expect((await kolab.listSources(bo, 'export')).sources).toHaveLength(MAX_SOURCES);
  // A long text is read a page at a time.
  const page = await kolab.readSource(bo, 'export', 'ticket');
  expect(page.passages).toStrictEqual([{ from: 1, to: SOURCE_PAGE_CHARS / SOURCE_PASSAGE, text: Array.from({ length: SOURCE_PAGE_CHARS / SOURCE_PASSAGE }, () => 'x'.repeat(SOURCE_PASSAGE)).join('\n') }]);
  expect(page.next_after).toBe(SOURCE_PAGE_CHARS / SOURCE_PASSAGE);
  expect((await kolab.readSource(bo, 'export', 'ticket', { after: 95 })).passages).toMatchObject([{ from: 96, to: 100 }]);
  expect(await rejection(kolab.readSource(bo, 'export', 'ticket', { after: -1 }))).toMatch(/after is a passage's number/);
  expect(await rejection(kolab.readSource(bo, 'export', 'none'))).toMatch(/doc export has no source none/);
  // A removed doc takes no source, and its statements' evidence ends with them.
  await kolab.analyse(ann, 'export', { source: 's1', snapshot: 1, version: 0, add: [{ id: 'A1', text: 'Text one.', evidence: [{ exact: 'text 1' }] }] });
  await kolab.removeDoc(ann, 'export');
  expect((await kolab.db.query(`select to_seq from doc_evidence`)).rows).toStrictEqual([{ to_seq: 2 }]);
  expect(await rejection(kolab.putSource(ann, 'export', 'ticket', { text: 'y' }))).toMatch(/doc export of kolab hub was removed/);
  expect(await rejection(kolab.listSources(ann, 'export'))).toMatch(/was removed/);
  // An archived kolab takes none.
  await kolab.archiveKolab(ann, 'hub');
  expect(await rejection(kolab.putSource(ann, 'other', 'ticket', { text: 'y' }))).toMatch(/kolab hub is archived/);
});

test('passages: a text\'s lines, a long one cut; which are new since the snapshot analysed; and a page of them', () => {
  expect(passagesOf('a\n\nb\r\nc')).toStrictEqual(['a', '', 'b', 'c']);
  expect(passagesOf('x'.repeat(SOURCE_PASSAGE * 2 + 1)).map((p) => p.length)).toStrictEqual([SOURCE_PASSAGE, SOURCE_PASSAGE, 1]);
  // New: not in the analysed text, wherever it stood; each analysed passage accounts for one.
  expect(freshPassages('a\nb\nc', '')).toStrictEqual([1, 2, 3]);
  expect(freshPassages('c\n\na\nb', 'a\nb\nc')).toStrictEqual([]);
  expect(freshPassages('a\nb  changed\na\n  a  ', 'a\nb\na')).toStrictEqual([2, 4]);
  expect(freshPassages('- [ ] ship\n- [ ] ship', '- [ ] ship')).toStrictEqual([2]);
  // A page: runs of consecutive passages, at least one however long.
  expect(passagePage(['a', 'b', 'c', 'd'], [1, 2, 4], 0)).toStrictEqual({ passages: [{ from: 1, to: 2, text: 'a\nb' }, { from: 4, to: 4, text: 'd' }], next_after: null });
  expect(passagePage(['a', 'b', 'c', 'd'], [1, 2, 4], 2)).toStrictEqual({ passages: [{ from: 4, to: 4, text: 'd' }], next_after: null });
  const long = 'x'.repeat(SOURCE_PASSAGE);
  expect(passagePage(Array.from({ length: 12 }, () => long), Array.from({ length: 12 }, (_, i) => i + 1), 0)).toMatchObject({ passages: [{ from: 1, to: 10 }], next_after: 10 });
  expect(passagePage([], [], 0)).toStrictEqual({ passages: [], next_after: null });
});

test('Kolab\'s words for a source and an analysis name what to do next, and quote a source on one line', () => {
  expect(sourceMessage({ to: 'ann', by: 'bo', doc: 'export', source: 'ticket', snapshot: 1, first: true, gone: false, suspects: 0 }))
    .toBe('@ann bo put source ticket of kj:export with its first text (snapshot 1). konjir_list_suspects doc=export source=ticket shows each suspect with what its words read as now, and konjir_read_source the text that is new; konjir_analyse gives each suspect a verdict and adds what the new text says.');
  expect(sourceMessage({ to: 'ann', by: 'bo', doc: 'export', source: 'ticket', snapshot: 3, first: false, gone: false, suspects: 1 })).toMatch(/with new text \(snapshot 3\): 1 statement with evidence in it is suspect\. /);
  const body = analysisMessage({ to: 'ann', by: 'bo', doc: 'export', source: 'ticket', version: 4, kept: Array.from({ length: 7 }, (_, i) => ({ id: `R${i}`, was: ['a\nb\u202e', 'c'], now: ['x'.repeat(400)] })) });
  expect(body.split('\n')).toHaveLength(8);
  expect(body.split('\n')[1]).toBe(`- kj:export#R0: "a b … c" is now "${'x'.repeat(160)}…"`);
  expect(body.split('\n')[6]).toBe('and 2 more (konjir_doc_history doc=export).');
});
