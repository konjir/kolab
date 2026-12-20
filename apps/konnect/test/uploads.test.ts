// konnect upload, against a server started here: files sent with a message, then saved back by
// their link or id, and what is refused before anything is asked; and the agent's upload tools,
// with files on its machine uploaded over HTTP and read back as text or saved.
import { afterEach, expect, test } from '@jest/globals';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { terminalSafe, uploadRef } from '../src/cmd-upload.js';
import { serveMcp } from '../src/konnect.js';
import { browse, exitOf, fails, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

const PNG = Uint8Array.from(Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex'));
const LINK = /^ {2}(\S+) \(\d+ bytes\): (\S+)$/;

test('an upload is named by its link, which also gives its team and name, or its id', () => {
  const id = '01JF8Z3Q4R5S6T7V8W9X0Y1Z2A';
  expect(uploadRef(id)).toStrictEqual({ id });
  expect(uploadRef(`https://konnect.example.com/hub/uploads/${id.toLowerCase()}/build%20log.txt`)).toStrictEqual({ id, team: 'hub', name: 'build log.txt' });
  expect(() => uploadRef('shot.png')).toThrow(/isn't an upload: give its link/);
  expect(() => uploadRef('https://konnect.example.com/hub/artifacts/01JF8Z3Q4R5S6T7V8W9X0Y1Z2A')).toThrow(/isn't an upload/);
});

test('konnect upload: files sent with a message, which the conversation sees; saved back by link or id; refusals', async () => {
  const { server, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');

  writeFileSync(join(ann.cwd, 'dot.png'), PNG);
  writeFileSync(join(ann.cwd, 'build.log'), 'error: boom\n');
  const sent = (await ann.run(['upload', 'dot.png', 'build.log', '--to', '#general', '-m', 'the failing build'])).split('\n');
  expect(sent[0]).toMatch(/^Sent 2 files to #general, message \S+:$/);
  const [, , dotLink] = LINK.exec(sent[1])!;
  const [, , logLink] = LINK.exec(sent[2])!;
  expect(dotLink).toMatch(new RegExp(`^${server.url.replace(/\/mcp$/, '')}/hub/uploads/[0-9A-Z]{26}/dot\\.png$`));
  // The message: its words, then each file's two lines.
  const history = await bo.run(['history', '#general']);
  expect(history).toContain('the failing build');
  expect(history).toContain(`📎 build.log · 12 B`);
  expect(history).toContain(logLink);

  // Bo saves each back: by its link, to its own name; by its id, elsewhere; its text to standard output.
  expect(await bo.run(['upload', 'get', dotLink])).toBe('Saved dot.png (29 bytes) to dot.png.');
  expect(new Uint8Array(readFileSync(join(bo.cwd, 'dot.png')))).toStrictEqual(PNG);
  expect(await fails(bo.run(['upload', 'get', dotLink]))).toBe('dot.png is here already: save it elsewhere with -o <file>');
  const logId = uploadRef(logLink).id;
  expect(await bo.run(['upload', 'get', logId, '-o', 'copy.log'])).toBe('Saved build.log (12 bytes) to copy.log.');
  const written: Uint8Array[] = [];
  expect(await bo.run(['upload', 'get', logLink, '-o', '-'], { write: (b) => { written.push(b); } })).toBe('');
  expect(Buffer.concat(written).toString()).toBe('error: boom\n');
  expect(JSON.parse(await bo.run(['upload', 'get', logId, '-o', 'again.log', '--json']))).toMatchObject({ upload: logId, bytes: 12 });

  // What is wrong on the command line is said before anything is sent (2); a refusal is 4.
  expect(await fails(ann.run(['upload', 'dot.png']))).toBe('konnect upload dot.png: say where to send it, with --to \'#channel\' or --to @member');
  expect(await fails(ann.run(['upload', 'dot.png', 'gone.txt', '--to', '#general']))).toBe('there is no file gone.txt');
  expect(await fails(ann.run(['upload', 'get']))).toBe('konnect upload get <link or id>: name the upload, by its link or its id');
  expect(await fails(ann.run(['upload', 'get', 'shot.png']))).toMatch(/^shot\.png isn't an upload/);
  expect(await fails(ann.run(['upload', 'get', dotLink, '--to', '#general']))).toBe('konnect upload get takes no --to: konnect artifact publish and konnect upload do');
  expect(await fails(ann.run(['upload', 'dot.png', '--to', '#general', '-o', 'x']))).toBe('konnect upload takes no -o: konnect artifact get and konnect upload get do');
  expect(await fails(ann.run(['upload', 'get', `http://elsewhere.example/side/uploads/${logId}/x`, '--team', 'hub']))).toMatch(/^that link is to an upload in team side, and this command works in team hub/);
  expect(await exitOf(ann.run(['upload']))).toBe(2);
  expect(await exitOf(bo.run(['upload', 'get', '01JF8Z3Q4R5S6T7V8W9X0Y1Z2A']))).toBe(4);
});

test('the agent\'s upload tools: send files from its machine with a message, read a text file back, save another on its machine', async () => {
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
    const shot = join(ann.cwd, 'screenshot.png');
    const notes = join(ann.cwd, 'notes.txt');
    writeFileSync(shot, PNG);
    writeFileSync(notes, 'step one\n');
    const sent = await call('konnect_upload_send', { to: '@bo', paths: [shot, notes], message: 'the bug' });
    expect(sent.text).toMatch(/^Sent 2 files to @bo, message \S+:\n {2}screenshot\.png \(29 bytes\): \S+\/hub\/uploads\/[0-9A-Z]{26}\/screenshot\.png\n {2}notes\.txt \(9 bytes\): \S+$/);
    const [shotLink, notesLink] = (sent.data.uploads as { link: string }[]).map((u) => u.link);
    expect(await bo.run(['history', '@ann/helper'])).toContain('the bug');

    // A text file: its text. Another: saved on this machine, where it says.
    expect((await call('konnect_upload_read', { upload: `📎 notes.txt · 9 B\n${notesLink}` })).text).toBe('notes.txt (text/plain, 9 bytes), sent by @ann-helper in @bo:\n\nstep one\n');
    const image = await call('konnect_upload_read', { upload: shotLink });
    const saved = /saved on this machine at (.+)$/.exec(image.text)![1];
    expect(image.text).toMatch(/^screenshot\.png \(image\/png, 29 bytes\), sent by @ann-helper in @bo: saved on this machine at /);
    expect(existsSync(saved) && new Uint8Array(readFileSync(saved))).toStrictEqual(PNG);
    expect(await call('konnect_upload_send', { to: '#general', paths: [join(ann.cwd, 'gone.png')] })).toMatchObject({ error: true, text: expect.stringMatching(/^there is no file /) });
    expect(await call('konnect_upload_read', { upload: 'nonsense' })).toMatchObject({ error: true, text: expect.stringMatching(/^nonsense isn't an upload/) });
  } finally { await c.close(); await s.close(); }
});

test('what the installation takes is checked before anything goes up: the count and each size; a file already up is deleted when a later one fails', async () => {
  const { server, signIn, konnect, ann: annId } = await teams();
  const ops = machine(server.url, 'ops');
  const token = { ...ops.env, KONNECT_ADMIN_TOKEN: 'konnect-admin' };
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  writeFileSync(join(ann.cwd, 'a.txt'), 'a');
  writeFileSync(join(ann.cwd, 'b.txt'), 'b');
  writeFileSync(join(ann.cwd, 'big.bin'), new Uint8Array(2048));
  writeFileSync(join(ann.cwd, 'empty.txt'), '');
  await ops.run(['admin', 'set_setting', 'key=uploads.per_message', 'value=1'], { env: token });
  expect(await fails(ann.run(['upload', 'a.txt', 'b.txt', '--to', '#general']))).toBe('a message carries at most 1 files on this installation, and these are 2: send them in more than one');
  await ops.run(['admin', 'set_setting', 'key=uploads.per_message', 'value=null'], { env: token });
  await ops.run(['admin', 'set_setting', 'key=uploads.max_bytes', 'value=1024'], { env: token });
  expect(await fails(ann.run(['upload', 'a.txt', 'big.bin', '--to', '#general']))).toBe('a file is at most 1.0 KB on this installation, and big.bin is 2.0 KB');
  expect(await exitOf(ann.run(['upload', 'empty.txt', '--to', '#general']))).toBe(4);
  // A send refused after its files went up (a reply to no message): they are deleted, not left pending.
  expect(await fails(ann.run(['upload', 'a.txt', '--to', '#general', '--reply', '01JABCDEFGHJKMNPQRSTVWXYZ0']))).toMatch(/^reply_to names no message/);
  expect((await konnect.db.query(`select count(*)::int as n from upload where message_id is null`)).rows).toStrictEqual([{ n: 0 }]);
  expect(await ann.run(['upload', 'a.txt', '--to', '#general'])).toMatch(/^Sent a file to #general/);
});

test('text for a terminal: what could drive it is shown, escaped; line breaks and tabs stay', () => {
  expect(terminalSafe('ok\tline\n\u001b[31mred\u0007 \u202Eevil')).toBe('ok\tline\n\\u{1b}[31mred\\u{7} \\u{202e}evil');
});
