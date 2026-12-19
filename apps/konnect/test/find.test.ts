// konnect find, and the agent's konnect_find, against a server started here: what a message can
// point at, each with the ref to write (docs/plans/konnect-references.md).
import { afterEach, expect, test } from '@jest/globals';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { itemLines, kindsOf } from '../src/cmd-find.js';
import { serveMcp } from '../src/konnect.js';
import { browse, fails, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

test('items under their kinds\' headings, each the ref a message carries and its few words; --kinds by commas', () => {
  expect(itemLines([
    { kind: 'channel', id: 'deploy', title: 'deploy', href: 'https://k.example/hub/c/channel/deploy', ref: '#deploy', where: null, by: 'bo', at: '', glyph: 'channel' },
    { kind: 'artifact', id: 'A', title: 'Runbook', href: 'https://k.example/hub/artifacts/A', ref: '[Runbook](https://k.example/hub/artifacts/A)', where: { label: '#general', to: '#general' }, by: 'bo', at: '', glyph: 'markdown', detail: 'Document · v2' },
    { kind: 'upload', id: 'U', title: 'a.log', href: 'https://k.example/hub/uploads/U/a.log', ref: '[a.log](https://k.example/hub/uploads/U/a.log)', where: { label: '@bo', to: 'bo' }, by: 'ann', at: '', glyph: 'file', detail: '3 B' },
  ])).toBe([
    'Channels', '  #deploy  (@bo)', '', 'Artifacts', '  [Runbook](https://k.example/hub/artifacts/A)  (Document · v2 · #general · @bo)',
    '', 'Files', '  [a.log](https://k.example/hub/uploads/U/a.log)  (3 B · @bo · @ann)',
  ].join('\n'));
  expect(kindsOf(' Artifact, upload,')).toStrictEqual(['artifact', 'upload']);
});

test('konnect find prints what you can point at; konnect_find gives an agent the same, with each ref', async () => {
  const { server, idp, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');
  writeFileSync(join(ann.cwd, 'deploy.md'), '# Deploy runbook\n');
  writeFileSync(join(ann.cwd, 'deploy.log'), 'ok\n');
  await ann.run(['artifact', 'publish', 'deploy.md', '--to', '#general', '--title', 'Deploy runbook']);
  await ann.run(['upload', 'deploy.log', '--to', '#general']);
  const base = server.url.replace(/\/mcp$/, '');

  const out = (await bo.run(['find', 'deploy'])).split('\n');
  expect(out[0]).toBe('Artifacts');
  expect(out[1]).toMatch(new RegExp(`^ {2}\\[Deploy runbook\\]\\(${base}/hub/artifacts/[0-9A-Z]{26}\\) {2}\\(Document · v1 · #general · @ann\\)$`));
  expect(out.slice(2, 4)).toStrictEqual(['', 'Files']);
  expect(out[4]).toMatch(new RegExp(`^ {2}\\[deploy\\.log\\]\\(${base}/hub/uploads/[0-9A-Z]{26}/deploy\\.log\\) {2}\\(3 B · #general · @ann\\)$`));
  expect(await bo.run(['find', 'gener', '--kinds', 'channel'])).toBe('Channels\n  #general');
  expect(await bo.run(['find', 'nothing-like-it'])).toBe('Nothing you can open has "nothing-like-it" in its name.');
  expect(JSON.parse(await bo.run(['find', 'deploy', '--kinds', 'upload', '--json']))).toMatchObject([{ kind: 'upload', title: 'deploy.log', ref: expect.stringMatching(/^\[deploy\.log\]\(/) }]);
  expect(await fails(bo.run(['find', 'x', '--made-by', '@ann']))).toBe('konnect find takes no --made-by: only konnect artifact list does');
  expect(await fails(bo.run(['search', 'x', '--kinds', 'upload']))).toBe('konnect search takes no --kinds: only konnect find does');

  await ann.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp({ team: 'hub', url: server.url, file: `${ann.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`, label: 'helper', wake: false }, b);
  const c = new Client({ name: 'harness-stand-in', version: '0' });
  await c.connect(a);
  try {
    const r = await c.callTool({ name: 'konnect_find', arguments: { query: 'runbook', in: '#general' } });
    expect((r.content as { text: string }[])[0].text).toMatch(/^Artifacts\n {2}\[Deploy runbook\]\(\S+\/hub\/artifacts\/[0-9A-Z]{26}\) {2}\(Document · v1 · #general · @ann\)$/);
    expect((r.structuredContent as { items: { ref: string }[] }).items).toHaveLength(1);
  } finally { await c.close(); await s.close(); }
});
