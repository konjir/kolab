// konnect update and the hand-over to a newer copy: what konnect takes from npm's registry and
// what it refuses, which copies in its config folder it will run, how a newer one takes this
// konnect's place, and the command itself, against a registry made here.
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@jest/globals';
import { parseArgs } from '../src/args.js';
import { lookInBackground } from '../src/cmd-update.js';
import { Ctx } from '../src/context.js';
import { BUILT_BY, BUILT_BY_IDENTITY, attestations, canCheck, checkStatement } from '../src/provenance.js';
import { SAMPLE } from '../src/provenance-sample.js';
import { LOOK_EVERY_MS, PACKAGE, download, handOver, keepCopy, keepNote, keptCopies, keptFile, konnectIn, needsNewerNode, newerKept, newestRelease, readState, replaceOldCopies, stateFile, unpack, writeState, type Fetch, type Process, type Release } from '../src/update.js';
import { exitOf, fails, machine } from './team.js';

const DAY = 24 * 60 * 60 * 1000;
const PUBLISHED = Date.parse('2026-12-01T00:00:00.000Z');
const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8')) as { attestations: { predicateType: string; bundle: { dsseEnvelope: { payload: string } } }[] };
/** konnect 0.9.0's tarball, as npm has it: its sha512. */
const SHA_0_9_0 = Buffer.from('UTgx03Rw1e8DXjezX5y7UDcOoTDiiy869gVjEpNDk7xXjgNF6h2wPuzeU7dTvUiJt5wk76CG73jLyKX5naB0Lg==', 'base64').toString('hex');

/** A tar of plain files, as npm packs one. */
function tar(files: [name: string, body: string, type?: string][]): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, body, type = '0'] of files) {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100);
    h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(`${Buffer.byteLength(body).toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136); h.write('        ', 148); h.write(type, 156); h.write('ustar\0' + '00', 257);
    const data = Buffer.alloc(Math.ceil(Buffer.byteLength(body) / 512) * 512);
    data.write(body);
    blocks.push(h, data);
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
/** A konnect.mjs that says its version, as the real one does. */
const program = (v: string) => `#!/usr/bin/env node\nif (process.argv[2] === '--version') console.log(${JSON.stringify(v)}); else process.exit(7);\n`;
const packed = (v: string, more: { name?: string; engines?: string; body?: string } = {}) => gzipSync(tar([
  ['package/package.json', JSON.stringify({ name: more.name ?? PACKAGE, version: v, ...(more.engines ? { engines: { node: more.engines } } : {}) })],
  ['package/konnect.mjs', more.body ?? program(v)],
]));
const hash = (b: Uint8Array) => `sha512-${createHash('sha512').update(b).digest('base64')}`;
/** A provenance check that passes, where the registry here has no statement Sigstore signed. */
const verified = () => PUBLISHED;
/** npm's registry, with one newest release. */
function registry(v: string, tgz: Buffer, more: { integrity?: string; latest?: unknown; published?: string; unsigned?: boolean } = {}): { fetch: Fetch; asked: string[] } {
  const asked: string[] = [];
  const fetch: Fetch = async (url) => {
    asked.push(url);
    const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body, arrayBuffer: async () => new Uint8Array(tgz).buffer as ArrayBuffer });
    if (url === 'https://registry.npmjs.org/@konjir%2fkonnect') return answer({ 'dist-tags': { latest: more.latest ?? v }, versions: { [v]: { dist: { integrity: more.integrity ?? hash(tgz), tarball: 'https://elsewhere.example/konnect.tgz' } } }, time: { [v]: more.published ?? '2026-12-01T00:00:00.000Z' } });
    if (url === `https://registry.npmjs.org/@konjir/konnect/-/konnect-${v}.tgz`) return answer(null);
    if (url === `https://registry.npmjs.org/-/npm/v1/attestations/@konjir%2fkonnect@${v}`) return more.unsigned ? { ok: false, status: 404, json: async () => null, arrayBuffer: async () => new ArrayBuffer(0) } : answer({ attestations: [] });
    return { ok: false, status: 404, json: async () => null, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  return { fetch, asked };
}

test('konnect reads konnect.mjs out of a release\'s tarball, and refuses one that isn\'t that release, comes twice, or needs a newer Node', () => {
  const release: Release = { version: '0.12.0', integrity: '', tarball: '' };
  expect(konnectIn(packed('0.12.0'), release).bytes.toString()).toBe(program('0.12.0'));
  expect(() => konnectIn(packed('0.12.1'), release)).toThrow(/isn't konnect 0\.12\.0: it says it is @konjir\/konnect 0\.12\.1/);
  expect(() => konnectIn(packed('0.12.0', { name: 'other' }), release)).toThrow(/isn't konnect 0\.12\.0/);
  expect(() => konnectIn(packed('0.12.0', { engines: '>=99' }), release)).toThrow(/needs Node\.js 99\.0\.0 or later/);
  expect(konnectIn(packed('0.12.0', { engines: '>=22' }), release).node).toBe('>=22');
  expect(needsNewerNode('>=22.15.0', '22.14.1')).toBe('22.15.0');
  expect(needsNewerNode('>=22.15.0', '22.15.0')).toBeUndefined();
  expect(needsNewerNode('^22 || ^24', '20.0.0')).toBeUndefined();

  const twice = gzipSync(tar([['package/konnect.mjs', 'a'], ['package/konnect.mjs', 'b']]));
  expect(() => unpack(twice, ['konnect.mjs'])).toThrow(/holds konnect\.mjs twice/);
  expect(() => unpack(gzipSync(tar([['package/konnect.mjs', 'target', '2']])), ['konnect.mjs'])).toThrow(/something other than a file/);
  expect(() => unpack(gzipSync(tar([['package/other.mjs', 'a']])), ['konnect.mjs'])).toThrow(/holds no konnect\.mjs/);
  // A file elsewhere in the tarball isn't the package's.
  expect(() => unpack(gzipSync(tar([['konnect.mjs', 'a'], ['package/sub/konnect.mjs', 'b']])), ['konnect.mjs'])).toThrow(/holds no konnect\.mjs/);
  expect(() => unpack(gzipSync(tar([['package/konnect.mjs', 'x'.repeat(2000)]]).subarray(0, 1024)), ['konnect.mjs'])).toThrow(/cut short/);
  expect(() => unpack(gzipSync(Buffer.alloc(512, 0x41)), ['konnect.mjs'])).toThrow(/isn't a tar konnect reads/);
});

test('konnect asks npm\'s registry for the newest release, downloads it from the registry alone, and refuses bytes whose hash differs', async () => {
  const tgz = packed('0.12.0');
  const { fetch, asked } = registry('0.12.0', tgz);
  const release = await newestRelease(fetch);
  // The address is konnect's own, not the one the answer names.
  expect(release).toStrictEqual({ version: '0.12.0', integrity: hash(tgz), tarball: 'https://registry.npmjs.org/@konjir/konnect/-/konnect-0.12.0.tgz', published: '2026-12-01T00:00:00.000Z' });
  expect((await download(release, fetch)).equals(tgz)).toBe(true);
  expect(asked).toStrictEqual(['https://registry.npmjs.org/@konjir%2fkonnect', 'https://registry.npmjs.org/@konjir/konnect/-/konnect-0.12.0.tgz']);
  expect(await attestations(release, fetch)).toStrictEqual({ attestations: [] });
  await expect(attestations(release, registry('0.12.0', tgz, { unsigned: true }).fetch)).rejects.toThrow(/konnect 0\.12\.0 was published without provenance/);

  await expect(download({ ...release, integrity: hash(Buffer.from('other')) }, fetch)).rejects.toThrow(/its hash differs/);
  await expect(newestRelease(registry('0.12.0', tgz, { integrity: 'sha1-abc' }).fetch)).rejects.toThrow(/no sha512 hash/);
  for (const latest of ['0.12.0-beta.1', '../../x', '1.2', 7, '__proto__']) await expect(newestRelease(registry('0.12.0', tgz, { latest }).fetch)).rejects.toThrow(/named no newest release|no sha512 hash/);
  await expect(newestRelease(async () => ({ ok: false, status: 503, json: async () => null, arrayBuffer: async () => new ArrayBuffer(0) }))).rejects.toThrow(/answered 503/);
});

test('konnect runs only copies in its own folder that are its owner\'s, plain files, and closed to others, and picks the newest that is newer', () => {
  const m = machine('http://127.0.0.1:1/mcp', 'kept');
  expect(keptCopies(m.env)).toStrictEqual([]);
  expect(newerKept('0.10.0', m.env)).toBeUndefined();
  for (const v of ['0.9.0', '0.10.0', '0.10.2', '0.12.0']) keepCopy(keptFile(v, m.env), Buffer.from(program(v)));
  const bin = join(m.env.KONNECT_CONFIG_DIR, 'bin');
  writeFileSync(join(bin, 'konnect-9.9.9-rc.1.mjs'), 'x');
  writeFileSync(join(bin, 'konnect-09.9.9.mjs'), 'x');
  writeFileSync(join(bin, 'other-9.9.9.mjs'), 'x');
  symlinkSync(keptFile('0.9.0', m.env), join(bin, 'konnect-8.0.0.mjs'));
  writeFileSync(join(bin, 'konnect-7.0.0.mjs'), 'x');
  chmodSync(join(bin, 'konnect-7.0.0.mjs'), 0o666);
  mkdirSync(join(bin, 'konnect-6.0.0.mjs'));
  expect(keptCopies(m.env).map((c) => c.version).sort()).toStrictEqual(['0.10.0', '0.10.2', '0.12.0', '0.9.0']);
  expect(newerKept('0.10.0', m.env)).toStrictEqual({ version: '0.12.0', file: keptFile('0.12.0', m.env) });
  expect(newerKept('0.12.0', m.env)).toBeUndefined();
  expect(newerKept('1.0.0', m.env)).toBeUndefined();

  // A copy that is no longer what konnect installed, or that this Node no longer runs, is passed over; the next newest runs.
  keepNote(keptFile('0.12.0', m.env), { size: 1 });
  expect(newerKept('0.10.0', m.env)?.version).toBe('0.10.2');
  keepNote(keptFile('0.12.0', m.env), { size: Buffer.byteLength(program('0.12.0')), node: '>=99' });
  expect(newerKept('0.10.0', m.env)?.version).toBe('0.10.2');
  keepNote(keptFile('0.12.0', m.env), { size: Buffer.byteLength(program('0.12.0')), node: '>=22' });
  expect(newerKept('0.10.0', m.env)?.version).toBe('0.12.0');

  // A config folder named from where konnect is run is never konnect's: a checkout could hold one.
  expect(keptCopies({ KONNECT_CONFIG_DIR: 'config' })).toStrictEqual([]);
  expect(keptCopies({ XDG_CONFIG_HOME: '.cfg' })).toStrictEqual([]);
  // A folder anyone else can read or write holds nothing konnect will run.
  for (const mode of [0o777, 0o755, 0o750]) { chmodSync(bin, mode); expect(keptCopies(m.env)).toStrictEqual([]); }
  // And keeping a copy closes it again.
  keepCopy(keptFile('0.12.1', m.env), Buffer.from(program('0.12.1')));
  expect(newerKept('0.10.0', m.env)?.version).toBe('0.12.1');
});

/** A process for handOver, with what it did. */
function fake(more: Partial<Process> = {}) {
  const done = { execve: [] as unknown[][], spawned: [] as unknown[][], ended: [] as unknown[][], signals: new Map<string, () => void>(), killed: [] as string[], ran: 0 };
  const child = Object.assign(new EventEmitter(), { kill: (s: string) => { done.killed.push(s); return true; } });
  const p: Process = {
    version: '0.10.0', env: {}, argv: ['node', '/usr/lib/node_modules/@konjir/konnect/konnect.mjs', 'agent', 'run', 'helper', 'claude'], execPath: process.execPath, execArgv: [],
    spawn: ((...a: unknown[]) => { done.spawned.push(a); return child; }) as unknown as Process['spawn'],
    on: (signal, then) => { done.signals.set(signal, then); },
    end: (...a) => { done.ended.push(a); },
    ...more,
  };
  return { p, done, child, otherwise: () => { done.ran++; } };
}

test('a newer copy kept here runs in this konnect\'s place: the same process where Node can replace it, a child where it can\'t; never from source, when turned off, or twice in a row', () => {
  const m = machine('http://127.0.0.1:1/mcp', 'hand');
  const env = () => ({ ...m.env });
  // Nothing newer kept: this konnect runs.
  keepCopy(keptFile('0.10.0', m.env), Buffer.from(program('0.10.0')));
  let f = fake({ env: env(), execve: () => { throw new Error('not reached'); } });
  expect(handOver(f.otherwise, f.p)).toBe(false);

  keepCopy(keptFile('0.12.0', m.env), Buffer.from(program('0.12.0')));
  const newer = keptFile('0.12.0', m.env);

  // Replaced in place, with the same words and Node's own flags, and told it was handed to.
  f = fake({ env: env(), execArgv: ['--no-warnings'] });
  f.p.execve = (...a) => { f.done.execve.push(a); };
  expect(handOver(f.otherwise, f.p)).toBe(true);
  expect(f.done.execve).toStrictEqual([[process.execPath, [process.execPath, '--no-warnings', newer, 'agent', 'run', 'helper', 'claude'], expect.objectContaining({ KONNECT_HANDED: '0.10.0', KONNECT_CONFIG_DIR: m.env.KONNECT_CONFIG_DIR })]]);
  expect(f.done.spawned).toStrictEqual([]);

  // Not from source, not when turned off, and not by the copy that was just handed to, which forgets it was.
  for (const more of [{ version: undefined }, { env: { ...env(), KONNECT_UPDATE: 'off' } }, { env: { ...env(), KONNECT_UPDATE: 'OFF' } }, { env: { ...env(), KONNECT_HANDED: '0.9.0' } }] as Partial<Process>[]) {
    f = fake({ env: env(), ...more, execve: () => { throw new Error('not reached'); } });
    expect(handOver(f.otherwise, f.p)).toBe(false);
    expect(f.p.env.KONNECT_HANDED).toBeUndefined();
  }
  // Nor to itself, under whatever name it was started.
  f = fake({ env: env(), execve: () => { throw new Error('not reached'); } });
  f.p.argv[1] = newer;
  f.p.version = '0.11.0';
  expect(handOver(f.otherwise, f.p)).toBe(false);

  // Where Node can't replace the process, or fails to: a child on the same terminal.
  for (const execve of [undefined, () => { throw new Error('ENOSYS'); }]) {
    f = fake({ env: env(), execve, terminal: true });
    expect(handOver(f.otherwise, f.p)).toBe(true);
    expect(f.done.spawned).toStrictEqual([[process.execPath, [newer, 'agent', 'run', 'helper', 'claude'], { stdio: 'inherit', env: expect.objectContaining({ KONNECT_HANDED: '0.10.0' }) }]]);
    f.child.emit('spawn');
    expect([...f.done.signals.keys()].sort()).toStrictEqual(['SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGTERM']);
    f.done.signals.get('SIGINT')!();
    expect(f.done.killed).toStrictEqual([]);
    f.done.signals.get('SIGTERM')!();
    expect(f.done.killed).toStrictEqual(['SIGTERM']);
    f.child.emit('exit', 3, null);
    expect(f.done.ended).toStrictEqual([[3, null]]);
    expect(f.done.ran).toBe(0);
  }
  // execve ends the process where the program can't be run, so a node that isn't there is never given to it.
  f = fake({ env: env(), execve: () => { throw new Error('not reached'); } });
  f.p.execPath = '/nowhere/node';
  expect(handOver(f.otherwise, f.p)).toBe(true);
  expect(f.done.spawned).toHaveLength(1);
  f.child.emit('error', new Error('ENOENT'));
  expect(f.done.ran).toBe(1);
  // Away from a terminal, an interrupt sent to this process is passed on too.
  f = fake({ env: env() });
  handOver(f.otherwise, f.p);
  f.child.emit('spawn');
  f.done.signals.get('SIGINT')!();
  expect(f.done.killed).toStrictEqual(['SIGINT']);
  // Completion never waits for a second start.
  f = fake({ env: env(), execve: () => { throw new Error('not reached'); } });
  f.p.argv = ['node', '/k.mjs', '_complete', 'agent'];
  expect(handOver(f.otherwise, f.p)).toBe(false);
  // A child that couldn't be started: this konnect runs after all.
  f = fake({ env: env() });
  expect(handOver(f.otherwise, f.p)).toBe(true);
  f.child.emit('error', new Error('EAGAIN'));
  expect(f.done.ran).toBe(1);
  // One ended by a signal ends this process the same way.
  f = fake({ env: env() });
  handOver(f.otherwise, f.p);
  f.child.emit('spawn');
  f.child.emit('exit', null, 'SIGTERM');
  expect(f.done.ended).toStrictEqual([[null, 'SIGTERM']]);
});

test('konnect update keeps the newest release where every konnect here finds it, after checking it and running it once; it is the person\'s to run', async () => {
  const m = machine('http://127.0.0.1:1/mcp', 'update');
  const tgz = packed('0.12.0');
  const { fetch, asked } = registry('0.12.0', tgz);
  const io = { fetch, running: '0.10.0', provenance: verified };
  // A copy an agent's entry names, from a konnect too old to hand over.
  keepCopy(keptFile('0.9.0', m.env), Buffer.from(program('0.9.0')));
  keepCopy(keptFile('0.10.1', m.env), Buffer.from(program('0.10.1')));

  expect((await m.run(['update'], io)).split('\n')).toStrictEqual([
    'konnect 0.12.0 is installed (was 0.10.0): https://github.com/konjir/kolab/releases/tag/konnect@0.12.0',
    'Your agents set up with konnect 0.9.0 run 0.12.0 from their next start.',
    'An agent or a host that is running now stays on 0.10.0 until it is started again.',
  ]);
  expect(readFileSync(keptFile('0.12.0', m.env), 'utf8')).toBe(program('0.12.0'));
  // With a note of what was installed, and nothing left of the trial run.
  expect(JSON.parse(readFileSync(`${keptFile('0.12.0', m.env)}.json`, 'utf8'))).toStrictEqual({ size: Buffer.byteLength(program('0.12.0')) });
  expect(readdirSync(join(m.env.KONNECT_CONFIG_DIR, 'bin')).filter((n) => n.startsWith('.'))).toStrictEqual([]);
  // Where it was built was asked before a byte of it was downloaded.
  expect(asked).toStrictEqual(['https://registry.npmjs.org/@konjir%2fkonnect', 'https://registry.npmjs.org/-/npm/v1/attestations/@konjir%2fkonnect@0.12.0', 'https://registry.npmjs.org/@konjir/konnect/-/konnect-0.12.0.tgz']);
  expect(readFileSync(keptFile('0.9.0', m.env), 'utf8')).toBe(program('0.12.0'));
  // A copy that hands over by itself is left as it is.
  expect(readFileSync(keptFile('0.10.1', m.env), 'utf8')).toBe(program('0.10.1'));
  expect(newerKept('0.10.0', m.env)?.version).toBe('0.12.0');
  expect(replaceOldCopies(Buffer.from(program('0.12.0')), m.env)).toStrictEqual([]);

  // Already the newest: nothing is downloaded.
  asked.length = 0;
  expect(await m.run(['update'], { fetch, running: '0.12.0' })).toBe('konnect 0.12.0 is the newest');
  expect(await m.run(['update'], { fetch, running: '1.0.0' })).toBe('konnect 1.0.0 is the newest');
  expect(asked).toStrictEqual(['https://registry.npmjs.org/@konjir%2fkonnect', 'https://registry.npmjs.org/@konjir%2fkonnect']);

  // Not an agent's to run, not from source, not when turned off, and it takes no words.
  expect(await fails(m.run(['update', '--agent', 'helper'], io))).toMatch(/konnect update is yours to run, and this shell acts as your agent helper \(--agent\)/);
  expect(await exitOf(m.run(['update', '--agent', 'helper'], io))).toBe(2);
  expect(await fails(m.run(['update'], { ...io, env: { ...m.env, KONNECT_AGENT: 'helper' } }))).toMatch(/\(KONNECT_AGENT\)/);
  expect(await fails(m.run(['update'], { fetch }))).toMatch(/running from source/);
  expect(await fails(m.run(['update'], { ...io, env: { ...m.env, KONNECT_UPDATE: 'off' } }))).toMatch(/KONNECT_UPDATE is off/);
  expect(await exitOf(m.run(['update', 'now'], io))).toBe(2);
});

test('konnect update keeps nothing it can\'t check or can\'t run, and says so', async () => {
  const m = machine('http://127.0.0.1:1/mcp', 'refuse');
  const io = (r: { fetch: Fetch }) => ({ fetch: r.fetch, running: '0.10.0', provenance: verified });
  const kept = () => keptCopies(m.env).map((c) => c.version);

  // Bytes that aren't the ones the registry describes.
  expect(await fails(m.run(['update'], io(registry('0.12.0', packed('0.12.0'), { integrity: hash(Buffer.from('another')) }))))).toMatch(/konnect 0\.12\.0 wasn't installed: .*its hash differs/);
  // Another package, or another version, under the right hash.
  expect(await fails(m.run(['update'], io(registry('0.12.0', packed('0.12.0', { name: 'evil' })))))).toMatch(/wasn't installed: the package isn't konnect 0\.12\.0/);
  expect(await fails(m.run(['update'], io(registry('0.12.0', packed('0.13.0')))))).toMatch(/wasn't installed: the package isn't konnect 0\.12\.0/);
  // One this machine's Node is too old for.
  expect(await fails(m.run(['update'], io(registry('0.12.0', packed('0.12.0', { engines: '>=99' })))))).toMatch(/needs Node\.js 99\.0\.0 or later/);
  // The registry can't be asked.
  expect(await fails(m.run(['update'], { running: '0.10.0', fetch: async () => { throw new Error('getaddrinfo ENOTFOUND'); } }))).toMatch(/couldn't ask npm for the newest release \(getaddrinfo ENOTFOUND\): try again/);
  expect(kept()).toStrictEqual([]);
  expect(existsSync(join(m.env.KONNECT_CONFIG_DIR, 'bin'))).toBe(false);
  // A config folder named from the folder konnect is run in: nothing is kept there.
  expect(await fails(m.run(['update'], { ...io(registry('0.12.0', packed('0.12.0'))), env: { ...m.env, KONNECT_CONFIG_DIR: 'config' } }))).toMatch(/keeps no copy of itself there/);

  // One that doesn't start here, or says it is another version: taken out again, and the one running stays.
  expect(await fails(m.run(['update'], io(registry('0.12.0', packed('0.12.0', { body: 'process.exit(1)' })))))).toMatch(/konnect 0\.12\.0 wasn't installed: it didn't start here \(status 1\)\. konnect 0\.10\.0 stays/);
  expect(await fails(m.run(['update'], io(registry('0.12.0', packed('0.12.0', { body: program('0.11.0') })))))).toMatch(/it didn't start here \(0\.11\.0\)/);
  expect(kept()).toStrictEqual([]);
  // One with no provenance, or none that verifies: the check itself, not stood in for.
  expect(await fails(m.run(['update'], { running: '0.10.0', fetch: registry('0.12.0', packed('0.12.0')).fetch }))).toMatch(/konnect 0\.12\.0 wasn't installed: konnect 0\.12\.0 has no provenance statement/);
  expect(await fails(m.run(['update'], { running: '0.10.0', fetch: registry('0.12.0', packed('0.12.0'), { unsigned: true }).fetch }))).toMatch(/wasn't installed: konnect 0\.12\.0 was published without provenance/);
  expect(kept()).toStrictEqual([]);
  expect(readdirSync(join(m.env.KONNECT_CONFIG_DIR, 'bin'))).toStrictEqual([]);
  // A release from before konnect handed over would never run.
  expect(await fails(m.run(['update'], { running: '0.8.0', fetch: registry('0.9.0', packed('0.9.0')).fetch }))).toMatch(/can't be updated this way: npm install -g @konjir\/konnect/);
});

test('a release is taken only when its provenance verifies against Sigstore\'s root, was signed by konnect\'s release workflow on main, and is about its very bytes', () => {
  // What npm keeps for konnect 0.9.0, which release-konnect.yml published.
  const real = SAMPLE.attestations as ReturnType<typeof fixture>;
  expect(SAMPLE.sha512).toBe(SHA_0_9_0);
  expect(canCheck()).toBeUndefined();
  expect(BUILT_BY).toStrictEqual({ repository: 'https://github.com/konjir/kolab', path: '.github/workflows/release-konnect.yml', ref: 'refs/heads/main', issuer: 'https://token.actions.githubusercontent.com' });
  // When it was signed, as the transparency log says: 0.9.0 was published on 2 December 2026.
  expect(new Date(checkStatement(real, '0.9.0', SHA_0_9_0)).toISOString().slice(0, 10)).toBe('2026-12-02');

  // The builder's identity is matched whole: no other branch, workflow or repository that merely starts or reads alike.
  const identity = 'https://github.com/konjir/kolab/.github/workflows/release-konnect.yml@refs/heads/main';
  expect(BUILT_BY_IDENTITY.test(identity)).toBe(true);
  for (const other of [`${identity}-evil`, `${identity}/x`, `x${identity}`, identity.replace('release-konnect.yml', 'release-konnect-yml'), identity.replace('github.com', 'githubxcom'), identity.replace('refs/heads/main', 'refs/tags/main'), identity.replace('konjir/kolab', 'konjir/kolab-fork')]) expect(BUILT_BY_IDENTITY.test(other)).toBe(false);

  // Other bytes, or another version, under a statement that verifies.
  expect(() => checkStatement(real, '0.9.0', SHA_0_9_0.replace(/^../, '00'))).toThrow(/provenance is about other bytes than the package's/);
  expect(() => checkStatement(real, '0.9.1', SHA_0_9_0)).toThrow(/konnect 0\.9\.1's provenance is about pkg:npm\/%40konjir\/konnect@0\.9\.0/);

  // A statement Sigstore did sign, for another repository's workflow: not konnect's builder.
  const other = fixture('other-package.attestations.json');
  expect(() => checkStatement(other, '0.9.0', SHA_0_9_0)).toThrow(/provenance doesn't verify \(certificate identity error/);

  // A statement changed after it was signed, to be about other bytes.
  const changed = structuredClone(real);
  const slsa = changed.attestations.find((a) => a.predicateType === 'https://slsa.dev/provenance/v1')!;
  const statement = JSON.parse(Buffer.from(slsa.bundle.dsseEnvelope.payload, 'base64').toString('utf8')) as { subject: { digest: { sha512: string } }[] };
  statement.subject[0].digest.sha512 = '0'.repeat(128);
  slsa.bundle.dsseEnvelope.payload = Buffer.from(JSON.stringify(statement)).toString('base64');
  expect(() => checkStatement(changed, '0.9.0', '0'.repeat(128))).toThrow(/provenance doesn't verify/);

  // None, two, npm's own publish statement alone, or something that isn't a statement at all.
  expect(() => checkStatement({ attestations: [] }, '0.9.0', SHA_0_9_0)).toThrow(/has no provenance statement/);
  expect(() => checkStatement({ attestations: fixture('other-package.attestations.json').attestations.filter((a) => a.predicateType !== 'https://slsa.dev/provenance/v1') }, '0.9.0', SHA_0_9_0)).toThrow(/has no provenance statement/);
  expect(() => checkStatement({ attestations: [slsa, real.attestations.find((a) => a.predicateType === 'https://slsa.dev/provenance/v1')] }, '0.9.0', SHA_0_9_0)).toThrow(/more than one provenance statement/);
  for (const doc of [null, 'x', {}, { attestations: 'x' }]) expect(() => checkStatement(doc, '0.9.0', SHA_0_9_0)).toThrow(/has no provenance statement/);
  expect(() => checkStatement({ attestations: [{ predicateType: 'https://slsa.dev/provenance/v1', bundle: { mediaType: 'x' } }] }, '0.9.0', SHA_0_9_0)).toThrow(/doesn't verify/);
  // A root that trusts nobody verifies nothing.
  expect(() => checkStatement(real, '0.9.0', SHA_0_9_0, { mediaType: 'application/vnd.dev.sigstore.trustedroot+json;version=0.1', tlogs: [], certificateAuthorities: [], ctlogs: [], timestampAuthorities: [] })).toThrow(/doesn't verify/);
});


test('konnect looks for a release by itself and installs it a day after npm published it; the person is told once, by the konnect that was installed', async () => {
  const m = machine('http://127.0.0.1:1/mcp', 'itself');
  const { fetch, asked } = registry('0.12.0', packed('0.12.0'));
  const at = (t: number) => ({ fetch, running: '0.10.0', provenance: verified, now: () => t });
  const state = () => readState(m.env);

  // Published two hours ago: it waits.
  expect(await m.run(['_update'], at(PUBLISHED + 2 * 3_600_000))).toBe('');
  expect(state()).toStrictEqual({ looked: PUBLISHED + 2 * 3_600_000, found: 'konnect 0.12.0 is out, and is installed a day after it was published, in about 22 h' });
  expect(keptCopies(m.env)).toStrictEqual([]);
  expect(asked).toStrictEqual(['https://registry.npmjs.org/@konjir%2fkonnect', 'https://registry.npmjs.org/-/npm/v1/attestations/@konjir%2fkonnect@0.12.0']);

  // A day on: installed, with nothing printed.
  expect(await m.run(['_update'], at(PUBLISHED + DAY))).toBe('');
  expect(m.err).toStrictEqual([]);
  expect(state()).toStrictEqual({ looked: PUBLISHED + DAY, found: 'konnect 0.12.0 was installed', installed: { from: '0.10.0', to: '0.12.0' } });
  expect(newerKept('0.10.0', m.env)?.version).toBe('0.12.0');

  // The old konnect says nothing of it (it isn't the one running yet), nor does an agent's shell.
  await fails(m.run(['agent', 'run'], { running: '0.10.0', background: () => {} }));
  expect(m.err).toStrictEqual([]);
  await fails(m.run(['agent', 'list', '--agent', 'helper'], { running: '0.12.0' }));
  expect(m.err).toStrictEqual([]);
  // The new one says it once, on the person's next command, and not on standard output.
  await fails(m.run(['agent', 'run'], { running: '0.12.0', background: () => {} }));
  expect(m.err).toStrictEqual(['konnect updated itself to 0.12.0 (was 0.10.0): https://github.com/konjir/kolab/releases/tag/konnect@0.12.0']);
  expect(m.out).toStrictEqual([]);
  await fails(m.run(['agent', 'run'], { running: '0.12.0', background: () => {} }));
  expect(m.err).toStrictEqual([]);
  expect(state().installed).toBeUndefined();

  // Already the newest.
  expect(await m.run(['_update'], { ...at(PUBLISHED + 3 * DAY), running: '0.12.0' })).toBe('');
  expect(state()).toMatchObject({ looked: PUBLISHED + 3 * DAY, found: 'konnect 0.12.0 is the newest' });
});

test('konnect installs nothing by itself that it can\'t check, when turned off, or as an agent, and konnect doctor says what went wrong', async () => {
  const m = machine('http://127.0.0.1:1/mcp', 'unattended');
  const late = () => PUBLISHED + 2 * DAY;
  const kept = () => keptCopies(m.env).map((c) => c.version);

  // No provenance that verifies: the check itself, not stood in for.
  await m.run(['_update'], { fetch: registry('0.12.0', packed('0.12.0')).fetch, running: '0.10.0', now: late });
  expect(readState(m.env)).toStrictEqual({ looked: late(), found: 'konnect 0.12.0 wasn\'t installed: konnect 0.12.0 has no provenance statement', failed: true });
  expect(kept()).toStrictEqual([]);
  // The day is counted from when the release was signed, whatever the registry says of when it was published.
  await m.run(['_update'], { fetch: registry('0.12.0', packed('0.12.0'), { published: '2020-01-01T00:00:00.000Z' }).fetch, running: '0.10.0', provenance: () => late() - 3_600_000, now: late });
  expect(readState(m.env).found).toBe('konnect 0.12.0 is out, and is installed a day after it was published, in about 23 h');
  // Signed in what this machine's clock calls the future: it waits.
  await m.run(['_update'], { fetch: registry('0.12.0', packed('0.12.0')).fetch, running: '0.10.0', provenance: verified, now: () => PUBLISHED - DAY });
  expect(readState(m.env).found).toBe('konnect 0.12.0 is out, and is installed a day after it was published');
  // The registry can't be asked.
  await m.run(['_update'], { fetch: async () => { throw new Error('offline'); }, running: '0.10.0', now: late });
  expect(readState(m.env)).toStrictEqual({ looked: late(), found: 'konnect couldn\'t ask npm for the newest release (offline)', failed: true });
  expect(kept()).toStrictEqual([]);
  const exec = async () => ({ code: -1, out: '' });
  expect(await m.run(['doctor'], { exec, latest: async () => '0.12.0', running: '0.10.0' }).catch(() => m.out.join('\n'))).toContain('--  updating by itself: konnect couldn\'t ask npm for the newest release (offline)');

  // Turned off, as an agent, or from source: nothing is asked and nothing remembered.
  const before = readFileSync(stateFile(m.env), 'utf8');
  const never: Fetch = async () => { throw new Error('asked'); };
  await m.run(['_update'], { fetch: never, running: '0.10.0', env: { ...m.env, KONNECT_UPDATE: 'off' } });
  await m.run(['_update'], { fetch: never, running: '0.10.0', env: { ...m.env, KONNECT_AGENT: 'helper' } });
  await m.run(['_update'], { fetch: never });
  expect(readFileSync(stateFile(m.env), 'utf8')).toBe(before);
});

test('starting an agent or a host looks for a release in the background, at most once in six hours, and never when turned off, as an agent, or from source', async () => {
  const m = machine('http://127.0.0.1:1/mcp', 'look');
  const started: string[][] = [];
  let t = PUBLISHED;
  const io = (more: object = {}) => ({ running: '0.10.0', background: (words: string[]) => { started.push(words); }, now: () => t, ...more });

  // The commands a person starts an agent or a host with; nothing else looks.
  await fails(m.run(['agent', 'run'], io()));
  expect(started).toStrictEqual([['_update']]);
  expect(readState(m.env)).toStrictEqual({ looked: t });
  await fails(m.run(['agent', 'run'], io()));
  t += LOOK_EVERY_MS - 1;
  await fails(m.run(['host', 'run', 'a', 'b', 'c'], io()));
  expect(started).toHaveLength(1);
  t += 1;
  await fails(m.run(['host', 'run', 'a', 'b', 'c'], io()));
  expect(started).toHaveLength(2);
  t += LOOK_EVERY_MS;
  await fails(m.run(['status'], io()));
  await fails(m.run(['agent', 'list'], io()));
  expect(started).toHaveLength(2);

  for (const more of [{ running: undefined }, { env: { ...m.env, KONNECT_UPDATE: 'off' } }, { env: { ...m.env, KONNECT_AGENT: 'helper' } }]) await fails(m.run(['agent', 'run'], io(more)));
  expect(started).toHaveLength(2);
  // A clock set back doesn't stop the looking.
  writeState({ looked: t + 10 * DAY }, m.env);
  lookInBackground(new Ctx(parseArgs([]), { env: m.env, ...io() }));
  expect(started).toHaveLength(3);
  // What is remembered is read with care: a file that isn't konnect's says nothing.
  writeFileSync(stateFile(m.env), '{"looked":"x","found":7,"installed":{"from":"../x","to":"1.0.0"}}');
  expect(readState(m.env)).toStrictEqual({});
});
