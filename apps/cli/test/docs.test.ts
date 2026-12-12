// Docs, statements, links and marks over MCP (migration 0066; docs/plans/kolab-rethink.md, step 1):
// konjir_write_doc, konjir_read_doc, konjir_list_docs, konjir_doc_history, konjir_read_statement,
// konjir_rely, konjir_unrely, konjir_list_links, konjir_list_marks and konjir_remove_doc, with their
// arguments and results as a client sees them; and step 2's (migration 0067): what Kolab says in
// #kolab of a mark, konjir_list_delegates and konjir_set_delegate.
import { expect, test } from '@jest/globals';
import { startServer } from '@konjir/server';
import { connect, call } from '../src/cli.js';
import { closeAtEnd, rejection, testStore } from '@konjir/engine/testing';

const ADMIN = 'test-admin-token';

test('a person and an agent write a doc, rely on its statements, and are marked when one changes, over MCP; an outsider and a bad argument are refused', async () => {
  const server = await startServer({ adminToken: ADMIN, ...(await testStore()) });
  const admin = await connect(server.url, ADMIN);
  closeAtEnd(server, admin);
  for (const id of ['ann', 'sam']) await call(admin, 'admin_add_actor', { id });
  await call(admin, 'admin_add_actor', { id: 'ann-claude', owner: 'ann' });
  await call(admin, 'admin_add_kolab', { name: 'hub', owner: 'ann' });
  await call(admin, 'admin_add_kolab', { name: 'away', owner: 'sam' });
  await call(admin, 'admin_grant', { kolab: 'hub', to: 'ann-claude', level: 'write' });
  const session = async (actor: string, kolab: string) => {
    const { token } = await call(admin, 'admin_open_session', { actor, role: 'engineer', kolab }) as { token: string };
    const client = await connect(server.url, token);
    closeAtEnd(client);
    return client;
  };
  const ann = await session('ann', 'hub');
  const agent = await session('ann-claude', 'hub');
  const sam = await session('sam', 'away');

  const doc = { name: 'export', title: 'CSV export', owner: 'ann', version: 1, statements: 2, marks: 0, made_by: 'ann-claude', made_at: expect.any(String), changed_at: expect.any(String) };
  expect(await call(agent, 'write_doc', {
    doc: 'export', title: 'CSV export', note: 'from PROJ-123',
    ops: [{ op: 'add', id: 'R1', text: 'Exported dates are ISO 8601.' }, { op: 'add', text: 'An export is kept for 30 days.' }],
  })).toStrictEqual({ doc, changed: true, added: ['R1', 's1'], edited: [], retired: [], marked: 0 });
  expect(await call(ann, 'list_docs', {})).toStrictEqual({ kolab: 'hub', docs: [doc] });
  expect(await call(ann, 'read_doc', { doc: 'export' })).toMatchObject({
    doc, version: 1, next: null,
    items: [{ id: 'R1', address: 'kj:export#R1', text: 'Exported dates are ISO 8601.', parent: null }, { id: 's1', address: 'kj:export#s1' }],
  });

  expect(await call(agent, 'rely', { on: 'kj:export#s1', as: 'branch purge-job', note: 'the nightly purge' })).toMatchObject({
    link: { on: 'kj:export#s1', pinned: 1, as: 'branch purge-job', by: 'ann-claude', note: 'the nightly purge', marked: null }, repinned: false, settled: false,
  });
  expect(await call(ann, 'write_doc', { doc: 'export', version: 1, ops: [{ op: 'edit', id: 's1', text: 'An export is kept for 90 days.' }] })).toMatchObject({ changed: true, edited: ['s1'], marked: 1, doc: { version: 2 } });
  expect(await call(agent, 'list_marks', { mine: true })).toMatchObject({
    kolab: 'hub', next: null,
    items: [{ reason: 'changed', on: 'kj:export#s1', as: 'branch purge-job', by: 'ann-claude', whose: 'ann', was: { version: 1, text: 'An export is kept for 30 days.' }, now: { version: 2, text: 'An export is kept for 90 days.' } }],
  });
  expect(await call(ann, 'list_links', { on: 'export', marked: true })).toMatchObject({ items: [{ on: 'kj:export#s1', marked: 'changed' }] });
  // Kolab said so in #kolab, mentioning the agent whose reference it is, which reads it there.
  expect(await call(agent, 'read_channel', { channel: 'kolab' })).toMatchObject({
    channel: 'kolab', more: 0,
    messages: [{ from: 'kolab', mentions: ['ann-claude'], message: expect.stringMatching(/^@ann-claude ann changed kj:export in version 2, and a link you are to settle is marked:\n- "branch purge-job" relies on kj:export#s1 as version 1 had it: changed\n/) }],
  });
  // A person's delegates: none until chosen, one of their own agents, and never an agent's to choose.
  const none = [{ task: 'analyse', agent: null, label: null }, { task: 'reconcile', agent: null, label: null }];
  expect(await call(agent, 'list_delegates', {})).toStrictEqual({ kolab: 'hub', person: 'ann', delegates: none });
  expect(await call(ann, 'set_delegate', { task: 'reconcile', agent: 'claude' })).toStrictEqual({ kolab: 'hub', person: 'ann', delegates: [none[0], { task: 'reconcile', agent: 'ann-claude', label: 'claude' }] });
  expect(await call(agent, 'list_delegates', {})).toMatchObject({ delegates: [none[0], { task: 'reconcile', agent: 'ann-claude' }] });
  expect(await rejection(call(agent, 'set_delegate', { task: 'reconcile', agent: null }))).toMatch(/AccessError: ann-claude is an agent: a person chooses their own delegates/);
  expect(await rejection(call(ann, 'set_delegate', { task: 'review', agent: 'claude' }))).toMatch(/task/);
  expect(await call(ann, 'set_delegate', { task: 'reconcile', agent: null })).toStrictEqual({ kolab: 'hub', person: 'ann', delegates: none });
  expect(await call(ann, 'read_statement', { address: 'kj:export@1#s1' })).toMatchObject({
    doc: 'export', statement: { id: 's1', text: 'An export is kept for 90 days.', version: 2, children: [] },
    at: { version: 1, text: 'An export is kept for 30 days.', changed_since: true },
    relied_on_by: [{ as: 'branch purge-job', marked: 'changed' }], relied_on_by_more: false,
  });
  // Said at the version it read before the change, the link stays marked; at the version it reads now, it is settled, and null clears its note.
  expect(await call(agent, 'rely', { on: 'kj:export@1#s1', as: 'branch purge-job' })).toMatchObject({ link: { pinned: 1, marked: 'changed', note: 'the nightly purge' }, settled: false, now: { version: 2, text: 'An export is kept for 90 days.' } });
  expect(await call(agent, 'rely', { on: 'kj:export@2#s1', as: 'branch purge-job', note: null })).toMatchObject({ link: { pinned: 2, marked: null, note: null }, repinned: true, settled: true });
  expect(await call(agent, 'list_marks', {})).toStrictEqual({ kolab: 'hub', items: [], next: null });
  expect(await call(ann, 'unrely', { on: 'kj:export#s1', as: 'branch purge-job', agent: 'claude' })).toStrictEqual({ removed: true, on: 'kj:export#s1' });
  expect(await call(ann, 'doc_history', { doc: 'export' })).toMatchObject({ doc: 'export', items: [{ version: 2, by: 'ann', edited: ['s1'] }, { version: 1, by: 'ann-claude', note: 'from PROJ-123', added: ['R1', 's1'] }] });

  // Stale, malformed and outside.
  expect(await rejection(call(agent, 'write_doc', { doc: 'export', version: 1, ops: [{ op: 'retire', id: 'R1' }] }))).toMatch(/TenancyError: doc export is at version 2, not 1/);
  expect(await rejection(call(agent, 'write_doc', { doc: 'export', version: 2, ops: [{ op: 'rename', id: 'R1' }] }))).toMatch(/op/);
  expect(await rejection(call(agent, 'write_doc', { doc: 'export', version: 2, ops: [{ op: 'retire', id: 'R1', text: 'x' }] }))).toMatch(/text/);
  expect(await rejection(call(agent, 'rely', { on: 'kj:export#R1' }))).toMatch(/LimitError: say what relies on it/);
  expect(await rejection(call(agent, 'remove_doc', { doc: 'export' }))).toMatch(/AccessError: ann-claude is an agent: only a person removes a doc/);
  expect(await call(sam, 'list_docs', {})).toStrictEqual({ kolab: 'away', docs: [] });
  expect(await rejection(call(sam, 'read_doc', { doc: 'export' }))).toMatch(/TenancyError: kolab away has no doc export/);
  expect(await rejection(call(sam, 'read_statement', { address: 'kj:hub/export#R1' }))).toMatch(/LimitError: address names kolab hub/);

  expect(await call(ann, 'remove_doc', { doc: 'export' })).toStrictEqual({ removed: true, doc: 'export', version: 3, retired: 2, marked: 0 });
  expect(await call(ann, 'list_docs', {})).toStrictEqual({ kolab: 'hub', docs: [] });
  expect(await call(ann, 'read_statement', { address: 'kj:export#R1' })).toMatchObject({ doc_removed: true, statement: { retired: true } });
});
