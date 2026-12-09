/**
 * How konnect updates itself, without npm and without a password.
 *
 * konnect keeps copies of itself in its config folder: `bin/konnect-<version>.mjs`. One is put
 * there when konnect is run from a package runner's cache (agents.ts), and `konnect update`, or
 * konnect by itself (cmd-update.ts), puts the newest release there, checked against the hash npm's
 * registry gives for it and against its provenance (provenance.ts). Every konnect
 * from 0.10.0 on looks there as it starts, and when a copy is newer than itself, that copy runs in
 * its place (`handOver`): the same process where Node can replace it, a child of this one where it
 * can't. So the `konnect` npm installed, and an agent's entry that names an older copy, both run
 * the newest one kept, and nothing npm installed is written to.
 *
 * `KONNECT_UPDATE=off` turns all of it off: konnect runs as it was installed and `konnect update`
 * refuses.
 *
 * A copy is trusted because of where it is: the folder is konnect's own, the person's, and closed
 * to every other user (0700), as the logins beside it are. `handOver` checks that again each time
 * and runs nothing that is a link, someone else's, or writable by anyone else. That keeps other
 * users out, and nothing more: whatever runs as the person, an agent with a shell among it, can
 * write there, as it can write to the person's shell profile or to what npm installed.
 *
 * A copy konnect installed has a note beside it (its size, the Node it needs), and one that no
 * longer matches its note is passed over, so a file cut short, or a Node changed since, leaves
 * the konnect that was installed running. Should a copy stop every konnect all the same,
 * `KONNECT_UPDATE=off konnect …` runs the installed one, and removing the copy mends it.
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { accessSync, chmodSync, closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { configDir } from './teams.js';

type Env = Record<string, string | undefined>;

/** The first konnect that hands over to a newer copy. A copy kept from an earlier one runs as it is, whatever is beside it. */
export const HANDS_OVER_FROM = [0, 10, 0];

export const PACKAGE = '@konjir/konnect';
const REGISTRY = 'https://registry.npmjs.org';
/** The most a release's tarball, and what it unpacks to, may be: konnect.mjs is about 1.4 MB. */
const MOST_PACKED = 16 * 1024 * 1024;
const MOST_UNPACKED = 64 * 1024 * 1024;

/** The three numbers of the first version in a text, or undefined. */
export const version = (text: string) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
/** Whether version `a` is older than `b`. */
export const older = (a: number[], b: number[]) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
/** A release's version, exactly: konnect publishes no prereleases. */
export const RELEASE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const KEPT = /^konnect-((?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))\.mjs$/;

/** Whether updating is turned off (`KONNECT_UPDATE=off`). */
export const updatesOff = (env: Env) => /^(off|0|false|no)$/i.test(env.KONNECT_UPDATE ?? '');

/** The folder konnect keeps copies of itself in. */
export const binDir = (env: Env = process.env) => resolve(configDir(env), 'bin');
/** Where the copy of a version is kept. */
export const keptFile = (v: string, env: Env = process.env) => join(binDir(env), `konnect-${v}.mjs`);

const mine = (uid: number) => !process.getuid || uid === process.getuid();

/** Refuses a folder that isn't konnect's own to keep copies in: a link, someone else's, or not a folder. */
function checkBin(dir: string) {
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${dir} isn't a folder of konnect's: remove it`);
  if (!mine(st.uid)) throw new Error(`${dir} belongs to someone else: remove it`);
  return st;
}

/** Keeps `bytes` as the file `to` in konnect's `bin/` folder (0700), whole or not at all; a file with the same bytes already there is left. */
export function keepCopy(to: string, bytes: Uint8Array) {
  const dir = dirname(to);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = checkBin(dir);
  if ((st.mode & 0o777) !== 0o700) chmodSync(dir, 0o700);
  try { if (!lstatSync(to).isSymbolicLink() && readFileSync(to).equals(bytes)) return; } catch { /* not there yet */ }
  const tmp = join(dir, `.${basename(to)}.${randomBytes(6).toString('hex')}.tmp`);
  // On the disk before it has its name, so a crash leaves the old file or the whole new one.
  const fd = openSync(tmp, 'wx', 0o755);
  try { writeSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
  try { renameSync(tmp, to); } catch (e) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
}

/** What konnect notes beside a copy it installed: its size, and the Node it says it needs. */
const noteFile = (file: string) => `${file}.json`;
export function keepNote(file: string, note: { size: number; node?: string }) {
  keepCopy(noteFile(file), Buffer.from(`${JSON.stringify(note)}\n`));
}
/** Whether a copy is still what was installed and this Node still runs it; a copy with no note (one kept from a package runner) is taken as it is. */
function stillGood(file: string, size: number): boolean {
  let note: { size?: unknown; node?: unknown };
  try { note = JSON.parse(readFileSync(noteFile(file), 'utf8')); } catch { return true; }
  return note?.size === size && needsNewerNode(note.node) === undefined;
}

/**
 * The copies kept here that konnect may run, by the version each is named for. None when the
 * folder isn't konnect's own and closed to everyone else (0700, as keepCopy makes it), or when the
 * config folder is named from where konnect is run: a folder of a checkout is never konnect's.
 * None on Windows, where a file's mode says nothing of who can write to it.
 */
export function keptCopies(env: Env = process.env): { version: string; file: string }[] {
  if (process.platform === 'win32' || !isAbsolute(configDir(env))) return [];
  const dir = binDir(env);
  try {
    const st = checkBin(dir);
    if (st.mode & 0o077) return [];
    return readdirSync(dir).flatMap((name) => {
      const v = KEPT.exec(name)?.[1];
      if (!v) return [];
      const file = join(dir, name);
      const f = lstatSync(file);
      return f.isFile() && mine(f.uid) && !(f.mode & 0o022) && stillGood(file, f.size) ? [{ version: v, file }] : [];
    });
  } catch { return []; }
}

/** The newest copy kept that is newer than `running`, or undefined. */
export function newerKept(running: string, env: Env = process.env): { version: string; file: string } | undefined {
  const now = version(running);
  if (!now) return undefined;
  let best: { version: string; file: string } | undefined;
  for (const c of keptCopies(env)) if (older(version(best?.version ?? running)!, version(c.version)!)) best = c;
  return best;
}

/** What `handOver` uses of the process it is in; tests give others. */
export interface Process {
  version?: string;
  env: Env;
  argv: string[];
  execPath: string;
  execArgv: string[];
  /** Whether standard input is a terminal. */
  terminal?: boolean;
  /** Node's process.execve, where it has one (22.15 on, and not on Windows). */
  execve?: (file: string, args: string[], env: NodeJS.ProcessEnv) => void;
  spawn: typeof spawn;
  on: (signal: NodeJS.Signals, then: () => void) => void;
  /** Ends this process as its child ended: with its status, or by its signal. */
  end: (code: number | null, signal: NodeJS.Signals | null) => void;
}

// The published build (scripts/bundle.mjs) defines this as the package's version.
declare const KONNECT_VERSION: string | undefined;

const runs = (file: string) => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } };

const thisProcess = (): Process => ({
  version: typeof KONNECT_VERSION === 'string' ? KONNECT_VERSION : undefined,
  env: process.env, argv: process.argv, execPath: process.execPath, execArgv: process.execArgv, terminal: process.stdin.isTTY === true,
  execve: typeof process.execve === 'function' ? (file, args, env) => process.execve!(file, args, env) : undefined,
  spawn,
  on: (signal, then) => { process.on(signal, then); },
  end: (code, signal) => {
    if (!signal) process.exit(code ?? 1);
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  },
});

/**
 * Runs a newer copy kept here in this konnect's place, with the same words, and says whether it
 * did: false means this konnect is the one to run. Only the published konnect hands over, never
 * to itself, and never twice in a row: the copy it starts is told it was handed to
 * (KONNECT_HANDED, which it takes out of its environment, so nothing it starts inherits it).
 *
 * Where Node can replace the process, it does, and nothing of this one is left. Where it can't,
 * the copy runs as a child on this terminal: an interrupt from the keyboard reaches it directly,
 * a request to end is passed on, and this process ends as it does. `otherwise` runs this konnect
 * when the child couldn't be started.
 */
export function handOver(otherwise: () => void, p: Process = thisProcess()): boolean {
  const handed = p.env.KONNECT_HANDED !== undefined;
  delete p.env.KONNECT_HANDED;
  // Completion answers a Tab: it never waits for a second start.
  if (!p.version || handed || updatesOff(p.env) || p.argv[2] === '_complete') return false;
  const newer = newerKept(p.version, p.env);
  if (!newer) return false;
  try { if (p.argv[1] && realpathSync(p.argv[1]) === realpathSync(newer.file)) return false; } catch { /* as named */ }
  const args = [...p.execArgv, newer.file, ...p.argv.slice(2)];
  const env = { ...p.env, KONNECT_HANDED: p.version } as NodeJS.ProcessEnv;
  // execve ends the process when the program can't be run, where it might have thrown: so only for a node that is there to run.
  if (p.execve && runs(p.execPath)) {
    try { p.execve(p.execPath, [p.execPath, ...args], env); return true; } catch { /* as a child, below */ }
  }
  const child = p.spawn(p.execPath, args, { stdio: 'inherit', env });
  let started = false;
  child.once('spawn', () => {
    started = true;
    // At a terminal an interrupt reaches the child too; sent to this process alone, it is passed on.
    for (const signal of ['SIGINT', 'SIGQUIT'] as const) p.on(signal, () => { if (!p.terminal) child.kill(signal); });
    for (const signal of ['SIGTERM', 'SIGHUP'] as const) p.on(signal, () => { child.kill(signal); });
  });
  child.once('error', () => { if (!started) otherwise(); });
  child.once('exit', (code, signal) => p.end(code, signal));
  return true;
}

/** What npm's registry says of one release. */
export interface Release { version: string; integrity: string; tarball: string; published?: string }

/** How the registry is asked; tests give their own. */
export type Fetch = (url: string, init: { signal: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown>; arrayBuffer: () => Promise<ArrayBuffer>; body?: ReadableStream<Uint8Array> | null }>;

/**
 * The newest release of konnect, as npm's registry has it. The tarball's address is written here
 * from the version, never taken from the answer, so the answer can't point konnect elsewhere.
 */
export async function newestRelease(fetcher: Fetch = fetch, timeout = 10_000): Promise<Release> {
  const r = await fetcher(`${REGISTRY}/${PACKAGE.replace('/', '%2f')}`, { signal: AbortSignal.timeout(timeout), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`npm's registry answered ${r.status}`);
  const doc = await r.json() as { 'dist-tags'?: { latest?: unknown }; versions?: Record<string, { dist?: { integrity?: unknown } }>; time?: Record<string, unknown> };
  const v = doc?.['dist-tags']?.latest;
  if (typeof v !== 'string' || !RELEASE.test(v)) throw new Error('npm\'s registry named no newest release');
  const integrity = Object.hasOwn(doc.versions ?? {}, v) ? doc.versions![v].dist?.integrity : undefined;
  if (typeof integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) throw new Error(`npm's registry gave no sha512 hash for konnect ${v}`);
  const published = doc.time && Object.hasOwn(doc.time, v) && typeof doc.time[v] === 'string' ? doc.time[v] as string : undefined;
  return { version: v, integrity, tarball: `${REGISTRY}/${PACKAGE}/-/konnect-${v}.tgz`, ...(published ? { published } : {}) };
}

/** A release's tarball, refused unless its bytes have the hash the registry gave. */
export async function download(release: Release, fetcher: Fetch = fetch, timeout = 60_000): Promise<Buffer> {
  const r = await fetcher(release.tarball, { signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`npm's registry answered ${r.status} for konnect ${release.version}`);
  const tooBig = () => new Error(`konnect ${release.version}'s package is more than konnect takes`);
  let bytes: Buffer;
  if (r.body) {
    // Read as it comes, and no further than the most a release could be.
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MOST_PACKED) { void reader.cancel().catch(() => {}); throw tooBig(); }
      parts.push(value);
    }
    bytes = Buffer.concat(parts);
  } else {
    bytes = Buffer.from(await r.arrayBuffer());
    if (bytes.length > MOST_PACKED) throw tooBig();
  }
  if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== release.integrity) throw new Error(`konnect ${release.version}'s package isn't the one npm's registry describes: its hash differs`);
  return bytes;
}

/**
 * The files named, out of an npm tarball (a gzipped tar), each under `package/`. Only plain files
 * are read; a name that comes twice, or a header that doesn't add up, refuses the whole tarball.
 */
export function unpack(tgz: Uint8Array, names: string[]): Map<string, Buffer> {
  const tar = gunzipSync(tgz, { maxOutputLength: MOST_UNPACKED });
  const text = (from: number, length: number) => { const end = tar.indexOf(0, from); return tar.toString('utf8', from, end === -1 || end > from + length ? from + length : end); };
  const found = new Map<string, Buffer>();
  for (let at = 0; at + 512 <= tar.length;) {
    if (tar.subarray(at, at + 512).every((b) => b === 0)) break;
    const size = text(at + 124, 12).trim();
    if (!/^[0-7]{1,11}$/.test(size)) throw new Error('the package isn\'t a tar konnect reads');
    const length = parseInt(size, 8);
    const body = at + 512;
    if (body + length > tar.length) throw new Error('the package is cut short');
    const prefix = text(at + 257, 5) === 'ustar' ? text(at + 345, 155) : '';
    const name = `${prefix ? `${prefix}/` : ''}${text(at, 100)}`;
    const type = tar[at + 156];
    for (const wanted of names) {
      if (name !== `package/${wanted}`) continue;
      if (found.has(wanted) || (type !== 0x30 && type !== 0)) throw new Error(`the package holds ${wanted} twice, or as something other than a file`);
      found.set(wanted, Buffer.from(tar.subarray(body, body + length)));
    }
    at = body + Math.ceil(length / 512) * 512;
  }
  for (const wanted of names) if (!found.has(wanted)) throw new Error(`the package holds no ${wanted}`);
  return found;
}

/** The Node a release says it needs (`engines.node`, as `>=22` or `>=22.15.0`), when this Node is older than it; undefined when it will run. */
export function needsNewerNode(engines: unknown, node = process.versions.node): string | undefined {
  const wants = typeof engines === 'string' ? /^\s*>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?\s*$/.exec(engines) : null;
  if (!wants) return undefined;
  const least = [Number(wants[1]), Number(wants[2] ?? 0), Number(wants[3] ?? 0)];
  return older(version(node) ?? [0, 0, 0], least) ? least.join('.') : undefined;
}

/**
 * konnect.mjs out of a release's tarball, and the Node it says it needs, after checking the
 * tarball is that release of konnect and that this machine's Node runs it.
 */
export function konnectIn(tgz: Uint8Array, release: Release): { bytes: Buffer; node?: string } {
  const files = unpack(tgz, ['package.json', 'konnect.mjs']);
  let manifest: { name?: unknown; version?: unknown; engines?: { node?: unknown } };
  try { manifest = JSON.parse(files.get('package.json')!.toString('utf8')); } catch { throw new Error('the package\'s package.json isn\'t JSON'); }
  if (manifest?.name !== PACKAGE || manifest.version !== release.version) throw new Error(`the package isn't konnect ${release.version}: it says it is ${String(manifest?.name)} ${String(manifest?.version)}`);
  const node = typeof manifest.engines?.node === 'string' ? manifest.engines.node : undefined;
  const needs = needsNewerNode(node);
  if (needs) throw new Error(`konnect ${release.version} needs Node.js ${needs} or later, and this is ${process.versions.node}`);
  return { bytes: files.get('konnect.mjs')!, ...(node ? { node } : {}) };
}

/**
 * Puts `bytes`, the newest konnect, in place of every copy kept from a konnect too old to hand
 * over, so an agent's entry that names one runs the newest from now on. Says which it replaced.
 */
export function replaceOldCopies(bytes: Uint8Array, env: Env = process.env): string[] {
  const replaced: string[] = [];
  for (const c of keptCopies(env)) {
    if (!older(version(c.version)!, HANDS_OVER_FROM)) continue;
    try {
      if (readFileSync(c.file).equals(bytes)) continue;
      keepCopy(c.file, bytes);
      replaced.push(c.version);
    } catch { /* that one stays as it was */ }
  }
  return replaced;
}

/** What konnect remembers of updating by itself: `update.json` in its config folder. */
export interface UpdateState {
  /** When konnect last looked for a release by itself (ms). */
  looked?: number;
  /** What that look found, for `konnect doctor`. */
  found?: string;
  /** Whether that look failed: `found` then says how. */
  failed?: boolean;
  /** A release installed by itself that the person hasn't been told of yet. */
  installed?: { from: string; to: string };
}

export const stateFile = (env: Env = process.env) => join(configDir(env), 'update.json');

/** What is remembered; nothing when the file isn't there or isn't konnect's. */
export function readState(env: Env = process.env): UpdateState {
  try {
    const s = JSON.parse(readFileSync(stateFile(env), 'utf8')) as UpdateState;
    const text = (v: unknown) => (typeof v === 'string' && v.length <= 500 ? v : undefined);
    const from = text(s?.installed?.from), to = text(s?.installed?.to);
    return {
      ...(typeof s?.looked === 'number' && Number.isFinite(s.looked) ? { looked: s.looked } : {}),
      ...(text(s?.found) ? { found: text(s.found) } : {}),
      ...(s?.failed === true ? { failed: true } : {}),
      ...(from && to && RELEASE.test(from) && RELEASE.test(to) ? { installed: { from, to } } : {}),
    };
  } catch { return {}; }
}

/** Remembers `state`, whole or not at all, readable by the person alone. */
export function writeState(state: UpdateState, env: Env = process.env) {
  const file = stateFile(env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(file), `.update.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600, flag: 'wx' });
  try { renameSync(tmp, file); } catch (e) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
}

/** How often konnect looks for a release by itself, at most. */
export const LOOK_EVERY_MS = 6 * 60 * 60 * 1000;
/** How long after npm says a release was published konnect installs it by itself. */
export const WAIT_MS = 24 * 60 * 60 * 1000;
