// konnect artifact, against a server started here: publishing a file to a channel, a new version,
// getting it back as text or as bytes in a file, listing, opening, a public link made and taken
// down, deleting, and what is refused before anything is asked; the agent's artifact tools,
// with a file on its machine (path) uploaded over HTTP; and the installation's settings, which
// an admin reads and sets with konnect admin.
import { afterEach, expect, test } from '@jest/globals';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { artifactRef } from '../src/cmd-artifact.js';
import { serveMcp } from '../src/konnect.js';
import { browse, exitOf, fails, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

/** A PNG's first bytes: enough for the service to take it as an image. */
const PNG = Uint8Array.from(Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex'));
const ID = /^(?:Published|Updated) .*, id ([0-9A-Z]{26}):\n {2}(\S+)$/;

test('an artifact is named by its id or its link, which also gives its version and team', () => {
  const id = '01JF8Z3Q4R5S6T7V8W9X0Y1Z2A';
  expect(artifactRef(id)).toStrictEqual({ id });
  expect(artifactRef(id.toLowerCase())).toStrictEqual({ id });
  expect(artifactRef(`https://konnect.example.com/hub/artifacts/${id}?v=2`)).toStrictEqual({ id, version: 2, team: 'hub' });
  expect(artifactRef(`http://127.0.0.1:4000/hub/artifacts/${id}`)).toStrictEqual({ id, team: 'hub' });
  expect(() => artifactRef('pricing')).toThrow(/isn't an artifact: give its id/);
  expect(() => artifactRef('https://konnect.example.com/hub/general')).toThrow(/isn't an artifact/);
});

test('konnect artifact: publish a file, update it, get it as text or into a file, list, open, link and unlink, delete', async () => {
  const { server, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');

  // A markdown file, published to #general with a title, and its link in the app.
  writeFileSync(join(ann.cwd, 'notes.md'), '# Pricing\n\nTen dollars.\n');
  const made = await ann.run(['artifact', 'publish', 'notes.md', '--to', '#general', '--title', 'Pricing', '-m', 'first draft']);
  const [, id, link] = ID.exec(made)!;
  expect(made).toMatch(/^Published Pricing \(markdown, v1, 24 bytes\) to #general, id /);
  expect(link).toBe(`${server.url.replace(/\/mcp$/, '')}/hub/artifacts/${id}`);
  // Its card is a message in #general, with the words given.
  expect(await bo.run(['history', '#general'])).toContain('first draft');

  // Its text, to standard output; a new version; an older one by --version, or by a link that names it.
  expect(await bo.run(['artifact', 'get', id])).toBe('# Pricing\n\nTen dollars.');
  writeFileSync(join(ann.cwd, 'notes.md'), '# Pricing\n\nTwelve dollars.\n');
  expect(await ann.run(['artifact', 'update', id, 'notes.md', '-m', 'raised'])).toMatch(new RegExp(`^Updated Pricing \\(markdown, v2, 27 bytes\\) in #general, id ${id}:\\n {2}\\S+\\?v=2$`));
  expect(await bo.run(['artifact', 'get', id])).toBe('# Pricing\n\nTwelve dollars.');
  expect(await bo.run(['artifact', 'get', id, '--version', '1'])).toBe('# Pricing\n\nTen dollars.');
  expect(await bo.run(['artifact', 'get', `${link}?v=1`])).toBe('# Pricing\n\nTen dollars.');
  expect(JSON.parse(await bo.run(['artifact', 'get', id, '--json']))).toMatchObject({ id, title: 'Pricing', kind: 'markdown', latest_version: 2, text: '# Pricing\n\nTwelve dollars.\n', versions: [{ n: 1 }, { n: 2 }] });
  // Only its maker (and their owner, and the team's owners) adds versions, unless it says members.
  writeFileSync(join(bo.cwd, 'mine.md'), '# Free\n');
  expect(await fails(bo.run(['artifact', 'update', id, 'mine.md']))).toMatch(/^only ann, its owner and the team's owner add versions of Pricing/);
  expect(await exitOf(bo.run(['artifact', 'update', id, 'mine.md']))).toBe(4);

  // An image: never printed as text, saved with -o, or its bytes on standard output with -o -.
  writeFileSync(join(bo.cwd, 'dot.png'), PNG);
  const [, png] = ID.exec(await bo.run(['artifact', 'publish', 'dot.png', '--to', '#general', '--title', 'A dot', '--edit', 'members']))!;
  expect(await fails(ann.run(['artifact', 'get', png]))).toBe('A dot is an image (29 bytes), not text: save it with -o <file>, or -o - for its bytes on standard output');
  expect(await exitOf(ann.run(['artifact', 'get', png]))).toBe(2);
  expect(await ann.run(['artifact', 'get', png, '-o', 'copy.png'])).toBe('Saved A dot v1 (29 bytes) to copy.png.');
  expect(new Uint8Array(readFileSync(join(ann.cwd, 'copy.png')))).toStrictEqual(PNG);
  const written: Uint8Array[] = [];
  expect(await ann.run(['artifact', 'get', png, '-o', '-'], { write: (b) => { written.push(b); } })).toBe('');
  expect(Buffer.concat(written)).toStrictEqual(Buffer.from(PNG));
  // With --edit members, anyone who can send in #general adds a version.
  writeFileSync(join(ann.cwd, 'dot2.png'), PNG);
  expect(await ann.run(['artifact', 'update', png, 'dot2.png'])).toMatch(/^Updated A dot \(image, v2, 29 bytes\)/);

  // The list, newest first, for one conversation, one member, or as JSON.
  const listed = (await ann.run(['artifact', 'list'])).split('\n');
  expect(listed).toHaveLength(2);
  expect(listed[0]).toMatch(new RegExp(`^${png} {3}image +v2 {3}#general {3}@bo +\\d{4}-\\d\\d-\\d\\d {3}A dot$`));
  expect(listed[1]).toMatch(new RegExp(`^${id} {3}markdown {3}v2 {3}#general {3}@ann {3}\\d{4}-\\d\\d-\\d\\d {3}Pricing$`));
  expect(await ann.run(['artifact', 'list', '--made-by', '@ann'])).toMatch(new RegExp(`^${id} `));
  expect(await ann.run(['artifact', 'list', '--in', '@bo'])).toBe('No artifacts in @bo that you can see in team hub.');
  expect(JSON.parse(await ann.run(['artifact', 'list', '-n', '1', '--json']))).toMatchObject({ artifacts: [{ id: png }], next: png });

  // Open: its link in the app, in the browser.
  const opened: URL[] = [];
  expect(await ann.run(['artifact', 'open', id], { open: (u) => { opened.push(u); } })).toBe(`Opening Pricing in your browser:\n  ${link}`);
  expect(opened.map(String)).toStrictEqual([link]);

  // A public link to v1, which anyone opens without signing in; linked again, it moves to v2; unlinked, it is gone.
  const linked = await ann.run(['artifact', 'link', id, '--version', '1']);
  expect(linked).toMatch(/^Pricing v1 is public: anyone with this link can open it without signing in, and it shows v1 until you link it again\.\n {2}\S+\/a\/\S+\n\(it has v2 now: konnect artifact link \S+ shows that one\)$/);
  const token = /\/a\/(\S+)/.exec(linked)![1];
  const base = server.url.replace(/\/mcp$/, '');
  expect(await (await fetch(`${base}/api/public/artifacts/${token}`)).json()).toMatchObject({ title: 'Pricing', text: '# Pricing\n\nTen dollars.\n' });
  expect(await ann.run(['artifact', 'link', id])).toMatch(/^Pricing v2 is public/);
  expect(await bo.run(['artifact', 'list'])).toContain('Pricing (public)');
  expect(JSON.parse(await ann.run(['artifact', 'unlink', id, '--json']))).toStrictEqual({ artifact: id, public: null, latest_version: 2 });
  expect((await fetch(`${base}/api/public/artifacts/${token}`)).status).toBe(404);
  // Only its maker, their owner or the team's owners make one: Bo isn't Pricing's.
  expect(await exitOf(bo.run(['artifact', 'link', id]))).toBe(4);

  // Deleted, for everyone: getting it then is refused (4).
  expect(await ann.run(['artifact', 'delete', id])).toBe('Deleted Pricing, every version of it, for everyone.');
  expect(await exitOf(bo.run(['artifact', 'get', id]))).toBe(4);

  // What is wrong on the command line is said before anything is asked (2).
  expect(await fails(ann.run(['artifact', 'publish', 'dot2.png']))).toBe('konnect artifact publish dot2.png: say where to post it, with --to \'#channel\' or --to @member');
  expect(await fails(ann.run(['artifact', 'publish', 'dot2.png', '--to', 'general']))).toBe('say whether general is a member or a channel: give @general for a member, or \'#general\' for a channel');
  expect(await fails(ann.run(['artifact', 'publish', 'nothing.md', '--to', '#general']))).toBe('there is no file nothing.md');
  expect(await fails(ann.run(['artifact', 'get', 'pricing']))).toMatch(/^pricing isn't an artifact/);
  expect(await fails(ann.run(['artifact', 'list', '--title', 'x']))).toBe('konnect artifact list takes no --title: only konnect artifact publish does');
  expect(await fails(ann.run(['artifact', 'get', png, '--version', 'two']))).toBe('--version is an artifact\'s version, a whole number from 1 (two isn\'t one)');
  expect(await fails(ann.run(['artifact', 'unlink', png, '--version', '1']))).toBe('konnect artifact unlink takes no --version: konnect artifact get, open and link do');
  expect(await fails(ann.run(['artifact', 'share', png]))).toBe('konnect artifact has no share: it is publish, update, get, list, open, link, unlink or delete');
  expect(await exitOf(ann.run(['artifact']))).toBe(2);
  expect(await fails(ann.run(['artifact', 'get', `http://elsewhere.example/side/artifacts/${png}`, '--team', 'hub']))).toMatch(/^that link is to an artifact in team side, and this command works in team hub/);
  // --version anywhere else still asks for konnect's own.
  expect(await ann.run(['--version'])).toBe('development (run from source)');
});

test('the agent\'s artifact tools: publish from text or from a file on its machine, read, update from a file, list, share, who may edit, delete', async () => {
  const { server, idp, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');
  await ann.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) });

  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp({ team: 'hub', url: server.url, file: `${ann.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`, label: 'helper', wake: false }, b);
  const c = new Client({ name: 'harness-stand-in', version: '0' });
  await c.connect(a);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await c.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0].text, data: r.structuredContent as Record<string, any>, error: !!r.isError };
  };
  try {
    expect(s.instructions).toContain('konnect_artifact_publish posts it as a card that opens beside the chat');

    // From its text, through the service's own tool.
    const page = await call('konnect_artifact_publish', { to: '#general', title: 'Hello page', content: '<!doctype html><h1>Hi</h1>' });
    expect(page.text).toMatch(/^Published Hello page \(html, v1, 26 bytes\) to #general, id [0-9A-Z]{26}:\n {2}\S+$/);
    const pageId = page.data.artifact.id as string;
    expect(page.data.artifact).not.toHaveProperty('versions');

    // From a file on its machine, uploaded over HTTP: its name says what it is.
    const shot = join(ann.cwd, 'screenshot.png');
    writeFileSync(shot, PNG);
    const image = await call('konnect_artifact_publish', { to: '@bo', path: shot, message: 'the bug' });
    expect(image.text).toMatch(/^Published screenshot \(image, v1, 29 bytes\) to @bo, id /);
    const imageId = image.data.artifact.id as string;
    expect(await bo.run(['artifact', 'get', imageId, '-o', 'shot.png'])).toBe('Saved screenshot v1 (29 bytes) to shot.png.');
    expect(new Uint8Array(readFileSync(join(bo.cwd, 'shot.png')))).toStrictEqual(PNG);
    // One of content, content_base64 or path, never two or none; a file that isn't there is said.
    expect(await call('konnect_artifact_publish', { to: '#general', content: 'x', path: shot })).toMatchObject({ error: true, text: 'give one of content (text), content_base64 (any bytes) or path (a file on this machine)' });
    expect(await call('konnect_artifact_publish', { to: '#general', path: join(ann.cwd, 'gone.png') })).toMatchObject({ error: true, text: expect.stringMatching(/^there is no file /) });

    // Read: what it is and its text; update from a file; the link names a version to read.
    const read = await call('konnect_artifact_read', { artifact: pageId });
    expect(read.text).toMatch(/^Hello page \(html, v1, 26 bytes\), id [0-9A-Z]{26}\n {2}in #general, made by @ann-helper .*\n {2}\S+\n\n<!doctype html><h1>Hi<\/h1>$/);
    const html = join(ann.cwd, 'page.html');
    writeFileSync(html, '<!doctype html><h1>Hello</h1>');
    expect((await call('konnect_artifact_update', { artifact: pageId, path: html, message: 'friendlier' })).text).toMatch(/^Updated Hello page \(html, v2, 29 bytes\) in #general/);
    expect((await call('konnect_artifact_update', { artifact: pageId, content: '<p>three</p>' })).text).toMatch(/^Updated Hello page \(html, v3, 12 bytes\)/);
    expect((await call('konnect_artifact_read', { artifact: `${page.data.artifact.link}?v=2` })).text).toMatch(/<h1>Hello<\/h1>$/);
    expect(await bo.run(['artifact', 'get', pageId])).toBe('<p>three</p>');

    // List, share, who may edit, delete.
    expect((await call('konnect_artifact_list', { in: '#general' })).text).toMatch(new RegExp(`^${pageId} {3}html {3}v3 {3}#general {3}@ann-helper {3}\\S+ {3}Hello page$`));
    const shared = await call('konnect_artifact_share', { artifact: pageId, public: true });
    expect(shared.text).toMatch(/^Public, showing v3: \S+\/a\/\S+$/);
    expect((await call('konnect_artifact_share', { artifact: pageId, public: false })).text).toBe('It has no public link now.');
    expect((await call('konnect_artifact_set_edit', { artifact: pageId, edit: 'members' })).text).toBe('Anyone who can send in its conversation may add versions now.');
    writeFileSync(join(bo.cwd, 'bo.html'), '<p>bo</p>');
    expect(await bo.run(['artifact', 'update', pageId, 'bo.html'])).toMatch(/^Updated Hello page \(html, v4/);
    expect((await call('konnect_artifact_delete', { artifact: imageId })).text).toBe('Deleted screenshot, every version of it.');
    expect(await call('konnect_artifact_read', { artifact: imageId })).toMatchObject({ error: true });
    expect(await call('konnect_artifact_read', { artifact: 'nonsense' })).toMatchObject({ error: true, text: expect.stringMatching(/^nonsense isn't an artifact/) });
  } finally { await c.close(); await s.close(); }
});

test('konnect admin settings lists the installation\'s settings, and set_setting sets one, checked, which applies at once', async () => {
  const { server, signIn, ann: annId } = await teams();
  const ops = machine(server.url, 'ops');
  const token = { ...ops.env, KONNECT_ADMIN_TOKEN: 'konnect-admin' };
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');

  const listed = JSON.parse(await ops.run(['admin', 'settings'], { env: token })) as { settings: { key: string }[] };
  expect(listed.settings.map((x) => x.key)).toEqual(expect.arrayContaining(['artifacts.max_version_bytes', 'artifacts.script_sources']));
  expect(JSON.parse(await ops.run(['admin', 'set_setting', 'key=artifacts.max_version_bytes', 'value=1024'], { env: token }))).toMatchObject({ value: 1024 });
  // A value its key's schema refuses is refused, and nothing changes.
  expect(await exitOf(ops.run(['admin', 'set_setting', 'key=artifacts.script_sources', 'value=["http://insecure.example"]'], { env: token }))).toBe(4);

  // Past the limit, an upload is refused (4) with the service's words.
  writeFileSync(join(ann.cwd, 'big.bin'), new Uint8Array(2048));
  expect(await fails(ann.run(['artifact', 'publish', 'big.bin', '--to', '#general']))).toMatch(/at most 1024 bytes|at most 1(\.0)? KB/);
  expect(await exitOf(ann.run(['artifact', 'publish', 'big.bin', '--to', '#general']))).toBe(4);
  // null puts the default back.
  await ops.run(['admin', 'set_setting', 'key=artifacts.max_version_bytes', 'value=null'], { env: token });
  expect(await ann.run(['artifact', 'publish', 'big.bin', '--to', '#general'])).toMatch(/^Published big \(file, v1, 2\.0 KB\)/);
});

test('the agent\'s table tools: a .csv published is a table; it reads rows by filter with their indices, edits them from what it saw, and a stale edit is a conflict', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  await ann.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp({ team: 'hub', url: server.url, file: `${ann.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`, label: 'helper', wake: false }, b);
  const c = new Client({ name: 'harness-stand-in', version: '0' });
  await c.connect(a);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await c.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0].text, data: r.structuredContent as Record<string, any>, error: !!r.isError };
  };
  try {
    const made = await call('konnect_artifact_publish', { to: '#general', file_name: 'stock.csv', content: 'item,qty\napples,3\npears,5\n' });
    expect(made.text).toMatch(/^Published stock \(table, v1, /);
    const id = made.data.artifact.id as string;
    const read = await call('konnect_artifact_read_table', { artifact: id, where: { item: 'pears' } });
    expect(read.text).toBe('stock v1: rows 1 to 1 of 1 matching (of 2)\nrow\titem\tqty\n1\tpears\t5');
    expect(read.data).toMatchObject({ rows: [{ row: 1, values: { item: 'pears', qty: '5' } }], total: 2, matched: 1 });
    const edited = await call('konnect_artifact_edit_table', { artifact: made.data.artifact.link, ops: [{ op: 'set', row: 1, column: 'qty', value: 6, was: '5' }, { op: 'insert_row', values: { item: 'plums' } }] });
    expect(edited.text).toBe('Edited stock: v2, 3 rows of 2 columns.');
    const stale = await call('konnect_artifact_edit_table', { artifact: id, ops: [{ op: 'set', row: 1, column: 'qty', value: '7', was: '5' }] });
    expect(stale).toMatchObject({ error: true, text: expect.stringMatching(/row 1's qty is now "6", not "5".*what is there now is "6"/) });
    expect((await call('konnect_artifact_read_table', { artifact: id, version: 1 })).text).toBe('stock v1 of 2: rows 1 to 2 of 2\nrow\titem\tqty\n0\tapples\t3\n1\tpears\t5');
  } finally { await c.close(); await s.close(); }
});
