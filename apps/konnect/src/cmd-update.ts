/**
 * `konnect update`, and konnect updating by itself: the newest konnect on this machine, where
 * every konnect here finds it (update.ts).
 *
 * Either way a release is installed the same: asked of npm's registry, downloaded from it,
 * checked against the hash the registry gives and against its provenance (provenance.ts: built by
 * konnect's own release workflow, on main, as these bytes), its konnect.mjs kept in konnect's
 * config folder, and run once to see that it starts. From then on `konnect`, and every agent's
 * entry, runs that copy. Nothing npm installed is written to, so it needs no password.
 *
 * `konnect update` is the person's to run, and refused in a shell that acts as an agent. That is
 * a courtesy, not a wall: what runs as the person can write to konnect's folder all the same. By itself, konnect looks when a person runs `konnect agent run` or
 * `konnect host run` (and while a host runs), in the background, at most once in six hours, and
 * takes a release a day after it was signed; the person is told in one line, the next time
 * they run konnect. `KONNECT_UPDATE=off` turns both off.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { printable } from './names.js';
import { attestations, checkStatement } from './provenance.js';
import { configDir } from './teams.js';
import { HANDS_OVER_FROM, LOOK_EVERY_MS, WAIT_MS, download, keepCopy, keepNote, keptFile, konnectIn, newestRelease, older, readState, replaceOldCopies, updatesOff, version, writeState, type Release, type UpdateState } from './update.js';

// The published build (scripts/bundle.mjs) defines this as the package's version.
declare const KONNECT_VERSION: string | undefined;

const NOTES = (v: string) => `https://github.com/konjir/kolab/releases/tag/konnect@${v}`;

/** The version this konnect runs as; undefined from source. */
const runningAs = (ctx: Ctx) => ctx.io.running ?? (typeof KONNECT_VERSION === 'string' ? KONNECT_VERSION : undefined);
const now = (ctx: Ctx) => (ctx.io.now ?? Date.now)();
const said = (e: unknown) => printable(String((e as Error)?.message ?? e));

/** A sha512 as the registry writes it (`sha512-<base64>`), in hex. */
const hex = (integrity: string) => Buffer.from(integrity.replace(/^sha512-/, ''), 'base64').toString('hex');

/**
 * Checks where `release` was built, before a byte of it is downloaded: its provenance must verify,
 * name konnect's release workflow on main, and be about the bytes the registry's hash describes,
 * which `install` then holds the download to. Gives when it was signed (ms).
 */
async function builtBy(ctx: Ctx, release: Release): Promise<number> {
  return (ctx.io.provenance ?? checkStatement)(await attestations(release, ctx.io.fetch), release.version, hex(release.integrity));
}

/** How long a new copy has to say its version. */
const TRIAL_MS = 30_000;

/**
 * Installs `release` here, once `builtBy` has passed it: downloads it, holds its bytes to the
 * registry's hash, runs its konnect.mjs once under a name no konnect hands over to, and only then
 * keeps it where every konnect here finds it, with a note of its size and the Node it needs.
 * Throws, with nothing kept, when any of that fails. Says which old copies it replaced.
 */
/**
 * Runs a new copy once, for its version. Only what it prints to standard output counts, so a
 * warning of Node's doesn't refuse a good release, and one that doesn't answer in time is killed.
 */
const tryOut = (ctx: Ctx, trial: string) => ctx.io.exec?.(process.execPath, [trial, '--version'], ctx.cwd) ?? new Promise<{ code: number; out: string }>((resolve) => {
  let out = '';
  const child = spawn(process.execPath, [trial, '--version'], { cwd: ctx.cwd, stdio: ['ignore', 'pipe', 'ignore'], env: ctx.env as NodeJS.ProcessEnv, timeout: TRIAL_MS, killSignal: 'SIGKILL' });
  child.stdout.on('data', (d) => { out += d; });
  child.on('error', (e) => resolve({ code: 1, out: String(e.message) }));
  child.on('close', (code, signal) => resolve(signal ? { code: 1, out: 'it didn\'t answer' } : { code: code ?? 1, out }));
});

async function install(ctx: Ctx, release: Release, mine: string): Promise<string[]> {
  if (process.platform === 'win32') throw new Error('konnect doesn\'t update itself on Windows: npm install -g @konjir/konnect');
  if (!isAbsolute(configDir(ctx.env))) throw new Error('konnect\'s config folder is named from the folder konnect is run in, and konnect keeps no copy of itself there');
  const { bytes, node } = konnectIn(await download(release, ctx.io.fetch), release);
  const file = keptFile(release.version, ctx.env);
  // It runs once before anything relies on it: a copy that can't start would stop every konnect here.
  const trial = join(dirname(file), `.trial-${randomBytes(6).toString('hex')}.mjs`);
  keepCopy(trial, bytes);
  try {
    const tried = await tryOut(ctx, trial);
    if (tried.code !== 0 || tried.out.trim() !== release.version) throw new Error(`it didn't start here (${printable(tried.out.trim().split('\n')[0] || `status ${tried.code}`)}). konnect ${mine} stays`);
  } finally {
    try { unlinkSync(trial); } catch { /* gone */ }
  }
  keepNote(file, { size: bytes.length, ...(node ? { node } : {}) });
  keepCopy(file, bytes);
  return replaceOldCopies(bytes, ctx.env);
}

export async function update(ctx: Ctx, rest: string[]) {
  if (rest.length) throw new UsageError(`konnect update: unknown ${printable(rest.join(' '))}`);
  if (ctx.as.kind === 'agent') throw new UsageError(`konnect update is yours to run, and this shell acts as your agent ${ctx.as.label} (${ctx.args.agent !== undefined ? '--agent' : 'KONNECT_AGENT'})`);
  const mine = runningAs(ctx);
  if (!mine) throw new UsageError('konnect is running from source: update the checkout it runs from');
  if (updatesOff(ctx.env)) throw new UsageError('KONNECT_UPDATE is off, so konnect runs as it was installed: unset it, or install the newest with npm install -g @konjir/konnect');

  let release: Release;
  try { release = await newestRelease(ctx.io.fetch); } catch (e) { throw new Error(`konnect couldn't ask npm for the newest release (${said(e)}): try again`); }
  if (!older(version(mine)!, version(release.version)!)) { ctx.out(`konnect ${mine} is the newest`); return; }
  // A release older than the first that hands over would be kept and never run.
  if (older(version(release.version)!, HANDS_OVER_FROM)) throw new Error(`konnect ${release.version} is the newest, and it can't be updated this way: npm install -g @konjir/konnect`);

  let replaced: string[];
  try { await builtBy(ctx, release); replaced = await install(ctx, release, mine); } catch (e) { throw new Error(`konnect ${release.version} wasn't installed: ${said(e)}`); }
  // The person installed it, so there is nothing left to tell them of.
  const state = readState(ctx.env);
  if (state.installed) { delete state.installed; try { writeState(state, ctx.env); } catch { /* told again, at worst */ } }

  ctx.out(`konnect ${release.version} is installed (was ${mine}): ${NOTES(release.version)}`);
  if (replaced.length) ctx.out(`Your agents set up with konnect ${replaced.join(', ')} run ${release.version} from their next start.`);
  ctx.out(`An agent or a host that is running now stays on ${mine} until it is started again.`);
}

/** When this process last looked whether to look, so a host's loop reads the file once in a while, not at every turn. */
let lookAgain = 0;

/**
 * Starts a look for a release in the background, and waits for nothing: at most once in six hours
 * on this machine, only by the published konnect, as the person, and not when turned off. The
 * look is `konnect _update`, apart from this process, with nothing of this terminal.
 */
export function lookInBackground(ctx: Ctx) {
  const mine = runningAs(ctx);
  if (!mine || updatesOff(ctx.env) || ctx.as.kind === 'agent' || process.platform === 'win32') return;
  const at = now(ctx);
  if (!ctx.io.background && at < lookAgain) return;
  lookAgain = at + 10 * 60 * 1000;
  try {
    const state = readState(ctx.env);
    if (state.looked !== undefined && at >= state.looked && at - state.looked < LOOK_EVERY_MS) return;
    // Said first, so konnects started together start one look between them.
    writeState({ ...state, looked: at }, ctx.env);
    if (ctx.io.background) { ctx.io.background(['_update']); return; }
    // Only the published konnect starts itself: never a test's runner, given a version to act as.
    if (!process.argv[1] || typeof KONNECT_VERSION !== 'string' || ctx.io.running !== undefined) return;
    spawn(process.execPath, [...process.execArgv, process.argv[1], '_update'], { detached: true, stdio: 'ignore', env: ctx.env as NodeJS.ProcessEnv }).on('error', () => { /* next time */ }).unref();
  } catch { /* updating by itself never stops a command */ }
}

/**
 * Plumbing, `konnect _update`: the look itself. Installs the newest release when it is newer than
 * this konnect and npm published it a day ago or more, and remembers what it found, for
 * `konnect doctor` and for the line the person is told. It prints nothing and never fails.
 */
export async function lookForUpdate(ctx: Ctx) {
  const mine = runningAs(ctx);
  if (!mine || updatesOff(ctx.env) || ctx.as.kind === 'agent') return;
  const remember = (found: string, more: Partial<UpdateState> = {}) => {
    const kept = readState(ctx.env);
    delete kept.failed;
    try { writeState({ ...kept, looked: now(ctx), found, ...more }, ctx.env); } catch { /* nothing to tell */ }
  };
  try {
    const release = await newestRelease(ctx.io.fetch);
    if (!older(version(mine)!, version(release.version)!)) return remember(`konnect ${mine} is the newest`);
    if (older(version(release.version)!, HANDS_OVER_FROM)) return remember(`konnect ${release.version} can't be installed this way`);
    // The day is counted from when the release was signed, at a time the verifier held to a signature.
    let signed: number;
    try { signed = await builtBy(ctx, release); } catch (e) { return remember(`konnect ${release.version} wasn't installed: ${said(e)}`, { failed: true }); }
    const waited = now(ctx) - signed;
    if (waited < WAIT_MS) return remember(`konnect ${release.version} is out, and is installed a day after it was published${waited < 0 ? '' : `, in about ${Math.max(1, Math.ceil((WAIT_MS - waited) / 3_600_000))} h`}`);
    try { await install(ctx, release, mine); } catch (e) { return remember(`konnect ${release.version} wasn't installed: ${said(e)}`, { failed: true }); }
    // What the person is told of starts from the version they last knew.
    remember(`konnect ${release.version} was installed`, { installed: { from: readState(ctx.env).installed?.from ?? mine, to: release.version } });
  } catch (e) {
    remember(`konnect couldn't ask npm for the newest release (${said(e)})`, { failed: true });
  }
}

/** Tells the person, once, that konnect updated itself: when this konnect is the one that was installed. */
export function sayUpdated(ctx: Ctx) {
  const mine = runningAs(ctx);
  if (!mine || ctx.as.kind === 'agent') return;
  try {
    const state = readState(ctx.env);
    // Not yet the one running (turned off, say): told when it is.
    if (!state.installed || older(version(mine)!, version(state.installed.to)!)) return;
    const { installed, ...rest } = state;
    writeState(rest, ctx.env);
    if (mine === installed.to && older(version(installed.from)!, version(mine)!)) ctx.err(`konnect updated itself to ${installed.to} (was ${installed.from}): ${NOTES(installed.to)}`);
  } catch { /* said another time */ }
}
