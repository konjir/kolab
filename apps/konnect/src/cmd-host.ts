/**
 * The commands about the machines of yours that start your agents when you ask from another one:
 *
 *   konnect host list
 *   konnect host run [--background] [<name>]     this machine hosts, in this folder, until it is ended
 *   konnect host pair <name> [<code>]            once, on a machine that may ask <name>
 *   konnect host stop [<name>]
 *   konnect host install [<name>]                 this machine hosts from login on (host-stay.ts)
 *   konnect host uninstall [<name>]
 *   konnect host allow [<level>]                 the most this machine accepts from a profile or a request
 *
 * A machine hosts only while `konnect host run` runs on it, as you, in the folder you ran it in.
 * It then takes requests from the service every few seconds. It carries out only a request that is
 * sealed with its pairing code (seal.ts), which it made itself and showed you, and which you gave
 * to each machine that may ask: the service never has it, so a request can't come from the
 * service, from a teammate, or from a copy of your login alone. (The code is in konnect's files on
 * the hosting and the paired machines: what runs there as the person, an agent with a shell among
 * it, can read it.) A request is carried out once, with a word this machine has just given for it
 * (a `hello`), so one kept and sent again later does nothing. A request names agents of yours, one of the harnesses konnect starts, and konnect's own
 * options; it carries no command, no path and no argument for the harness (host-ask.ts reads it,
 * and refuses anything it doesn't know). Each agent is started as `konnect agent run --background`
 * starts one here, in this folder. A request may name a profile of the person's and a level
 * (version 2): this machine reads the profile from the service itself, as it is then, and holds the
 * harness to the level asked, or the profile's, capped by its own allowance (allowance.ts), which
 * only `konnect host allow`, run here by the person, raises. With neither, what the agent may do
 * here is its harness's own settings, as it always was.
 *
 * `konnect agent run --on <name> …` and `konnect agent stop --on <name> …` ask (host-ask.ts).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { keepSignIn, logout } from '@konjir/login';
import { keepKonnect, konnectCommand } from './agents.js';
import { allowance, keepAllowance, levelLines, LEVEL_SAYS } from './allowance.js';
import { LEVELS, type Level } from './args.js';
import { lookInBackground } from './cmd-update.js';
import { NotYet, Refused, SignInError, TeamClient, type Host, type HostRequest } from './client.js';
import { earlierSessionName, endSession, exec, inSession, multiplexer, running, sessionOf, sessionName, sessions, startInBackground } from './cmd-agent.js';
import { UNIT_MARK, removeStay, stayCommands, stayFile, stayKind, staying, unitPath, writeStay, type Stay } from './host-stay.js';
import { qrLines } from './qr.js';
import { forget, noteScheduled, remember, remembered, rememberedFile, rememberedSays, scheduledFile, scheduledStarts, type Remembered } from './remembered.js';
import { configFor } from './config.js';
import { SLEPT_MS, leavePending, nextDue, schedFile, schedulesOf, timeSays, timingOf } from './schedule.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { helpFor } from './help.js';
import { HOST_NAME, WORD_FRESH_MS, ago, answerBound, askHost, checkHost, keepPairing, pairing, readEnd, readHello, readStart, readStop, requestBound, type Asked, type Started } from './host-ask.js';
import { printable } from './names.js';
import { CODE, fingerprint, keyOf, newCode, readCode, seal, unseal } from './seal.js';
import { agentFile, agentFileReady, configDir, dropIfEmpty, hostFile, hostFileReady } from './teams.js';

/** How often a hosting machine tells the service it is there and takes what waits for it. */
const TICK_MS = 3_000;
/** How often a hosting machine looks whether a remembered agent's schedule is due, and how long it goes by a profile it has read. */
const DUE_LOOK_MS = 20_000;
const PROFILE_READ_MS = 5 * 60_000;
/** How long after its time a due schedule still starts an agent: a look, and a little more. Later than that it is not made up. */
const DUE_FRESH_MS = DUE_LOOK_MS + 100_000;
/** While the service can't be reached, how long between tries, at most. */
const RETRY_MS = 30_000;

/** What a machine keeps of hosting under one name: who it is to the service, its pairing code, and whose turn it is. */
interface Kept { instance: string; code: string; claim?: string }

const read = (file: string): Kept | undefined => {
  try {
    const k = JSON.parse(readFileSync(file, 'utf8')) as Kept;
    return k && typeof k.instance === 'string' && /^[a-f0-9]{16,64}$/.test(k.instance) && typeof k.code === 'string' && CODE.test(k.code) ? k : undefined;
  } catch { return undefined; }
};
const write = (file: string, kept: Kept) => {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(kept), { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
};

/**
 * What this machine keeps of hosting as `name`, made now if it kept nothing: the code is made once,
 * and stays until `fresh` asks for a new one (konnect host run --new-code), after which every
 * machine paired with the old one must pair again.
 */
function keptHere(team: string, name: string, env: Record<string, string | undefined>, fresh = false): { file: string; kept: Kept; renewed: boolean } {
  const file = hostFileReady(team, name, env);
  const before = read(file);
  if (before && !fresh) return { file, kept: before, renewed: false };
  const made: Kept = { instance: before?.instance ?? randomBytes(16).toString('hex'), code: newCode() };
  write(file, made);
  // A new code cuts off whoever held the old one: what they asked this machine to keep running goes with it.
  if (before) rmSync(rememberedFile(team, name, env), { force: true });
  return { file, kept: made, renewed: !!before };
}

/** Said with a code that has just replaced another. */
const RENEWED = 'This is a new code: a machine paired with the old one is refused until it is paired again. The agents this machine was asked to run under the old one are forgotten, so it starts none of them again; one that is running keeps running until konnect agent stop <name> ends it.';

/** The name this machine hosts as unless one is given: its own, as a machine's name is written. */
export function thisMachine(given: string = hostname()): string | undefined {
  const name = given.split('.')[0].toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return HOST_NAME.test(name) ? name : undefined;
}

const named = (given: string | undefined, verb: string): string => {
  if (given !== undefined) return checkHost(given);
  const own = thisMachine();
  if (!own) throw new UsageError(`konnect host ${verb} <name>: this machine's own name can't be one, so give it one, such as desktop`);
  return own;
};

/** The folder, with the home folder written as ~: the person's user name isn't the service's to know. */
const shown = (dir: string, env: Record<string, string | undefined>): string => {
  const home = env.HOME || homedir();
  const said = home && (dir === home || dir.startsWith(`${home}/`)) ? `~${dir.slice(home.length)}` : dir;
  // eslint-disable-next-line no-control-regex
  return said.replace(/[\u0000-\u001f\u007f]/g, '?').slice(0, 400);
};

/** The background session a machine hosts in: no agent's session is named so (an agent's holds no '_'). */
const hostSession = (team: string, name: string) => `konnect_host_${team}_${name}`;

/** The agents konnect keeps a login for on this machine, in the team. */
const loginsHere = (team: string, env: Record<string, string | undefined>): string[] => {
  try { return readdirSync(dirname(agentFile(team, 'x', env))).filter((f) => /^[a-z0-9][a-z0-9-]{0,23}\.json$/.test(f)).map((f) => f.slice(0, -5)).sort().slice(0, 100); } catch { return []; }
};

/** Whether Claude Code has been run in the folder and told to trust it; undefined when that can't be read. */
function trusted(dir: string, env: Record<string, string | undefined>): boolean | undefined {
  try {
    const projects = (JSON.parse(readFileSync(join(env.HOME || homedir(), '.claude.json'), 'utf8')) as { projects?: Record<string, { hasTrustDialogAccepted?: unknown }> }).projects;
    return projects && typeof projects === 'object' ? projects[dir]?.hasTrustDialogAccepted === true : undefined;
  } catch { return undefined; }
}

const brief = (e: unknown) => printable(String((e as Error)?.message ?? e)).replace(/\s+/g, ' ').slice(0, 500);

/** How another machine is paired with this one: said where hosting starts, and in the list, on the machine that hosts. */
const pairLine = (name: string, code: string) => `  konnect host pair ${name} ${code}`;

/** The code again, as a QR code a phone's camera reads, to paste where konnect's app asks for it: drawn only where a person reads a terminal. */
const scanLines = (ctx: Ctx, code: string): string[] => ((ctx.io.terminal ?? !!process.stderr.isTTY) && !ctx.json ? ['The same code, for a phone\'s camera to read and paste into konnect\'s app:', ...qrLines(code)] : []);

/** The system this machine runs, as konnect host install reads it. */
const platformOf = (ctx: Ctx): string => ctx.io.platform ?? process.platform;

/** The machine's allowance, in a sentence. */
export const allowanceSays = (level: Level) => `This machine accepts up to ${level} from a profile or from another machine's request: at that level, ${LEVEL_SAYS[level].replace(/^it /, 'an agent ')}. --permissions typed here is used as given.${RANK_TOOLS.includes(level) ? `\n${TOOLS_SAYS}` : ''}`;

const RANK_TOOLS: readonly Level[] = ['tools', 'all'];
/** What accepting `tools` means, said plainly where it is accepted. */
export const TOOLS_SAYS = 'At tools, this machine runs the commands your profile\'s rules name without asking. The rules come from your profile as the service holds it, so anyone who can edit your profile chooses them.';

/** One line for each machine: its name, whether it hosts now, its folder, and the agents running there. */
export function formatHosts(hosts: Host[], now = Date.now()): string {
  const rows = hosts.map((h) => [printable(h.name), h.serving ? 'hosting' : `last seen ${ago(h.seen_at, now)}`, h.folder ? printable(h.folder) : '', h.serving && h.running.length ? `running: ${h.running.map(printable).join(', ')}` : '']);
  const w = [0, 1, 2].map((i) => Math.max(0, ...rows.map((r) => r[i].length)) + 3);
  return rows.map((r) => `${r[0].padEnd(w[0])}${r[1].padEnd(w[1])}${r[2].padEnd(w[2])}${r[3]}`.trimEnd()).join('\n');
}

export async function host(ctx: Ctx, verb: string | undefined, rest: string[]) {
  if (verb === undefined) throw new UsageError(helpFor(['host']));
  if (!['list', 'run', 'pair', 'stop', 'allow', 'install', 'uninstall'].includes(verb)) throw new UsageError(`konnect host has no ${printable(verb)}: it is list, run, pair, stop, allow, install or uninstall`);
  ctx.personOnly(`host ${verb}`);

  // allow: this machine's own, whatever the team. Only the person raises it, here: an agent's command line is refused above.
  if (verb === 'allow') {
    if (rest.length > 1) throw new UsageError(`konnect host allow [<level>]: unknown ${printable(rest.slice(1).join(' '))}`);
    const before = allowance(ctx.env);
    if (rest[0] === undefined) {
      ctx.print({ allowance: before }, () => `${allowanceSays(before)}\n  konnect host allow <level>     change it: ask, edits, tools or all`);
      return;
    }
    if (!(LEVELS as readonly string[]).includes(rest[0])) throw new UsageError(`konnect host allow <level>: the level is ask, edits, tools or all (${printable(rest[0])} isn't one)`);
    const level = rest[0] as Level;
    keepAllowance(level, ctx.env);
    ctx.print({ allowance: level, was: before }, () => `${allowanceSays(level)}\nAn agent that is running keeps the level it started at.`);
    return;
  }
  const team = ctx.team();

  if (verb === 'list') {
    if (rest.length) throw new UsageError(`konnect host list: unknown ${printable(rest.join(' '))}`);
    const client = await ctx.open(team);
    try {
      const hosts = await client.hosts();
      // On the machine that hosts, its code is said again, for pairing another machine with it.
      const mine = hosts.flatMap((h) => { const k = HOST_NAME.test(h.name) ? read(hostFile(team, h.name, ctx.env)) : undefined; return k && h.public_key === fingerprint(keyOf(k.code, team, h.name), team, h.name) ? [{ name: h.name, code: k.code }] : []; });
      const here = mine.map((m) => pairLine(m.name, m.code));
      // What this machine keeps of each name it hosts as: whether it hosts from login on, and the agents it starts again.
      const kept = mine.map((m) => ({ name: m.name, installed: staying(platformOf(ctx), team, m.name, ctx.env) !== undefined, remembers: remembered(team, m.name, ctx.env) }));
      const keptLines = kept.flatMap((k) => [
        k.installed ? `${k.name} hosts from login on: konnect host uninstall ${k.name} ends that.` : `${k.name} hosts while konnect host run runs: konnect host install ${k.name} starts it at login.`,
        ...(k.remembers.length ? [`${k.name} starts these again when it comes back: ${k.remembers.map(rememberedSays).join(', ')}`, `While ${k.name} hosts, it also starts one of them that isn't running when a schedule of its profile comes due.`] : []),
        ...Object.entries(scheduledStarts(team, k.name, ctx.env)).filter(([agent]) => k.remembers.some((r) => r.name === agent)).map(([agent, x]) => `${k.name} last started ${agent} for its schedule "${x.schedule}", at ${x.at}.`),
      ]);
      ctx.print(hosts.map(({ public_key: _, ...h }) => { const k = kept.find((x) => x.name === h.name); return k ? { ...h, installed: k.installed, remembers: k.remembers.map((r) => ({ name: r.name, harness: r.harness, ...(r.ran?.profile ?? r.profile ? { profile: r.ran?.profile ?? r.profile } : {}), ...(r.ran?.level ? { level: r.ran.level } : {}) })) } : h; }), () => (hosts.length
        ? [formatHosts(hosts), ...(here.length ? ['', 'To ask this machine from another machine of yours, pair that machine once, there:', ...here, ...(mine.length === 1 ? scanLines(ctx, mine[0].code) : []), `This machine accepts up to ${allowance(ctx.env)} from a profile or a request: konnect host allow <level> changes it.`, ...keptLines] : [])].join('\n')
        : `No machine of yours hosts in team ${team}. On one that should: konnect host run`));
    } finally { await client.close(); }
    return;
  }

  if (verb === 'pair') {
    const name = checkHost(rest[0], 'konnect host pair <name> [<code>]: name the machine, then the code konnect host run shows on it');
    if (rest.length > 2) throw new UsageError(`konnect host pair <name> [<code>]: unknown ${printable(rest.slice(2).join(' '))}`);
    // The code, or with none given, a line of standard input: so it needn't be left in the shell's history.
    const given = rest[1] ?? (await (ctx.io.stdin ?? (async () => { let t = ''; for await (const c of process.stdin) t += c; return t; }))()).trim();
    const code = readCode(given);
    if (!code) throw new UsageError(`that isn't a pairing code: it is six groups of four letters and digits, as konnect host run shows on ${name}`);
    const client = await ctx.open(team);
    try {
      const h = (await client.hosts()).find((x) => x.name === name);
      if (!h) throw new Refused(`no machine of yours hosts as ${name} in team ${team}: on that machine, run konnect host run ${name}`);
      // Checked against what the machine published, so a mistyped code is said now, not at the first request.
      if (h.public_key !== fingerprint(keyOf(code, team, name), team, name)) throw new Refused(`that isn't ${name}'s code: it is the one konnect host run shows on ${name}, or konnect host list there`);
      keepPairing(team, name, code, ctx.env);
      ctx.print({ team, host: name, paired: true }, () => `Paired with ${name}. From this machine: konnect agent run --on ${name} <name> claude`);
    } finally { await client.close(); }
    return;
  }

  if (rest.length > 1) throw new UsageError(`konnect host ${verb} [<name>]: unknown ${printable(rest.slice(1).join(' '))}`);
  const name = named(rest[0], verb);
  const session = hostSession(team, name);

  if (verb === 'install' || verb === 'uninstall') {
    const platform = platformOf(ctx);
    const stay = stayKind(platform);
    if (!stay) throw new Refused(`konnect host ${verb} keeps a machine hosting with launchd on macOS or with systemd on Linux, and this is ${printable(platform)}: here, konnect host run --background hosts until the machine restarts`);
    const run = exec(ctx);
    const uid = process.getuid ? process.getuid() : 0;
    const file = stayFile(stay, team, name, ctx.env);
    const commands = stayCommands(stay, team, name, file, uid);
    const line = (c: [string, string[]]) => [c[0], ...c[1]].map((w) => (/^[A-Za-z0-9_./:@=-]+$/.test(w) ? w : `'${w.replace(/'/g, '\'\\\'\'')}'`)).join(' ');
    if (verb === 'uninstall') {
      if (!staying(platform, team, name, ctx.env)) throw new Refused(`this machine isn't installed to host as ${name} in team ${team}: konnect host install ${name} does that`);
      // Taken out of what starts at login, and ended if it runs; one that wasn't loaded is only removed.
      for (const c of commands.unload) await run(c[0], c[1], ctx.cwd);
      removeStay(stay, team, name, ctx.env);
      ctx.print({ team, host: name, installed: false, removed: file }, () => [
        `This machine no longer hosts as ${name} from login on: removed ${shown(file, ctx.env)}.`,
        `Agents it started keep running, and it still remembers them: konnect host run ${name} hosts again, and konnect agent stop <name> ends one for good.`,
      ].join('\n'));
      return;
    }
    // What hosting needs is looked at here, where someone reads what is said, before a unit nobody watches is written.
    const kind = await multiplexer(ctx);
    if (!kind) throw new Error('a machine that hosts keeps each harness it starts in tmux or screen, and neither is installed here: install tmux');
    const client = await ctx.open(team);
    await client.hosts().finally(() => client.close());
    const me = (ctx.io.self ?? (() => konnectCommand(undefined, ctx.env)))();
    if (me.keep) keepKonnect(me.keep);
    const mine = keptHere(team, name, ctx.env);
    // No login and no code goes in the unit: where konnect keeps them, which service it talks to, and the PATH tmux and the harnesses are found on.
    // The PATH is carried without what an agent working in this folder could fill: an entry that isn't a full path, or one inside the folder.
    const path = unitPath(ctx.env.PATH, ctx.cwd);
    const carried = Object.fromEntries(Object.entries({
      PATH: path.kept, [UNIT_MARK]: '1', KONNECT_URL: ctx.env.KONNECT_URL, KONNECT_CONFIG_DIR: ctx.env.KONNECT_CONFIG_DIR ? resolve(ctx.env.KONNECT_CONFIG_DIR) : undefined, XDG_CONFIG_HOME: ctx.env.XDG_CONFIG_HOME,
    }).filter((e): e is [string, string] => !!e[1]));
    const what: Stay = { team, name, command: me.command, args: me.args, folder: ctx.cwd, env: carried, log: join(configDir(ctx.env), 'hosts', team, `${name}.log`) };
    let written: string;
    try { written = writeStay(stay, what, ctx.env); } catch (e) { throw new Refused(String((e as Error)?.message ?? e)); }
    // One loaded before is taken out first, so the new one is what runs; then it is loaded, and hosts now.
    for (const c of commands.unload) await run(c[0], c[1], ctx.cwd);
    for (const c of commands.load) {
      let went = await run(c[0], c[1], ctx.cwd);
      // launchd may still be taking the one before out: asked again a few times before it is said to have failed.
      for (let i = 0; stay === 'launchd' && went.code > 0 && i < 4; i++) { await ctx.pause(500); went = await run(c[0], c[1], ctx.cwd); }
      if (went.code !== 0) throw new Error(`${shown(written, ctx.env)} is written, but ${c[0]} didn't load it (${went.code === -1 ? `${c[0]} isn't installed` : went.out.trim().slice(0, 300) || `it exited with ${went.code}`}). To try it yourself: ${line(c)}. konnect host uninstall ${name} removes the file.`);
    }
    ctx.print({ team, host: name, installed: true, file: written, runs: [me.command, ...me.args, '--team', team, 'host', 'run', name], folder: ctx.cwd, path: path.kept, ...(path.dropped.length ? { path_dropped: path.dropped } : {}), ...(stay === 'launchd' ? { log: what.log } : {}) }, () => [
      `This machine hosts as ${name} in team ${team} from login on, in ${shown(ctx.cwd, ctx.env)}.`,
      `Wrote ${shown(written, ctx.env)}, which runs: ${line([me.command, [...me.args, '--team', team, 'host', 'run', name]])}`,
      `Loaded it with: ${commands.load.map(line).join(' && ')}`,
      stay === 'launchd' ? `What it says is kept in ${shown(what.log, ctx.env)}.` : `What it says: journalctl --user -u ${written.slice(written.lastIndexOf('/') + 1)}. To host while you aren't logged in: loginctl enable-linger`,
      'It starts the agents it was asked to run again when it comes back, each under this machine\'s allowance as it is then.',
      ...(path.dropped.length ? [`Left out of its PATH, since what is found there could be put there by an agent working in this folder, or depends on where it runs: ${path.dropped.map((d) => (d === '' ? '(an empty entry)' : printable(d))).join(', ')}`] : []),
      'To ask it from another machine of yours, pair that machine once, there:',
      pairLine(name, mine.kept.code),
      ...scanLines(ctx, mine.kept.code),
      `To remove it: konnect host uninstall ${name}`,
    ].join('\n'));
    return;
  }

  if (verb === 'stop') {
    const kind = await multiplexer(ctx);
    const client = await ctx.open(team);
    try {
      if (kind && await running(ctx, kind, session)) {
        // Hosting in the background on this machine: its session is ended, and the service told.
        const r = await endSession(ctx, kind, session);
        if (r.code !== 0) throw new Error(`${kind} couldn't end ${session}: ${r.out.trim() || `it exited with ${r.code}`}`);
        // Told once the session's last word to the service, if one was on its way, has landed: or that word would list it as hosting again.
        await ctx.pause(1_500);
        await client.endHost(name).catch(() => undefined);
        ctx.print({ team, host: name, stopped: true }, () => `This machine no longer hosts as ${name} in team ${team}. Agents it started keep running: konnect agent stop <name> ends one.`);
        return;
      }
      const h = (await client.hosts()).find((x) => x.name === name);
      if (!h) throw new Refused(`no machine of yours hosts as ${name} in team ${team}: konnect host list shows yours`);
      if (h.serving) {
        // Hosting somewhere else (another machine, or another terminal here): it is asked to end itself.
        const key = pairing(ctx, team, h);
        let a: { ok?: boolean; why?: string };
        let confirmed = true;
        try { a = await askHost<{ ok?: boolean; why?: string }>(ctx, client, team, name, key, 'end', {}); } catch (e) {
          // A machine that ends says so to the service, and its requests go with it, its answer among
          // them. One no longer listed as hosting has most likely ended; but that is the service's
          // word, not the machine's own, and it is said as that.
          if ((await client.hosts()).some((x) => x.name === name && x.serving)) throw e;
          a = { ok: true };
          confirmed = false;
        }
        if (a.ok !== true) throw new Error(`${name} didn't stop hosting${typeof a.why === 'string' ? `: ${printable(a.why)}` : ''}`);
        ctx.print({ team, host: name, stopped: true, confirmed }, () => (confirmed
          ? `${name} no longer hosts in team ${team}. Agents it started keep running there.`
          : `${name} is no longer listed as hosting in team ${team}, though its own answer didn't arrive: konnect host list shows whether it comes back. Agents it started keep running there.`));
        return;
      }
      await client.endHost(name);
      ctx.print({ team, host: name, stopped: false, forgotten: true }, () => `${name} wasn't hosting (it was last seen ${ago(h.seen_at)}): it is forgotten.`);
    } finally { await client.close(); }
    return;
  }

  // run
  // Started by what konnect host install wrote, nobody reads it at a terminal, and what it says is kept in a log others may read.
  const unit = ctx.env[UNIT_MARK] === '1';
  try { await hostRun(ctx, team, name, session, unit); } catch (e) {
    // No login to host with: it ends as one that is done, so launchd or systemd doesn't start it again every minute for nothing.
    if (unit && e instanceof SignInError) { ctx.err(`You are no longer logged in to team ${team} on this machine, so it doesn't host as ${name}: konnect login ${team}, then konnect host install ${name}, hosts again. konnect host uninstall ${name} takes it out for good.`); return; }
    throw e;
  }
}

/** `konnect host run`: this machine hosts until it is ended. */
async function hostRun(ctx: Ctx, team: string, name: string, session: string, unit: boolean) {
  const kind = await multiplexer(ctx);
  if (!kind) throw new Error('a machine that hosts keeps each harness it starts in tmux or screen, and neither is installed here: install tmux');
  const folder = shown(ctx.cwd, ctx.env);

  if (ctx.args.background) {
    if (await running(ctx, kind, session)) throw new Refused(`this machine hosts as ${name} in the background already: konnect host stop ${name} ends it`);
    // The login is tried here, where someone reads what it says, before a session nobody watches is started.
    const client = await ctx.open(team);
    await client.hosts().finally(() => client.close());
    const carried = Object.fromEntries(Object.entries({ KONNECT_URL: ctx.env.KONNECT_URL, XDG_CONFIG_HOME: ctx.env.XDG_CONFIG_HOME }).filter((e): e is [string, string] => !!e[1]));
    const me = (ctx.io.self ?? (() => konnectCommand(undefined, ctx.env)))();
    const mine = keptHere(team, name, ctx.env, ctx.args.newCode);
    const went = await inSession(ctx, kind, session, mine.file.slice(0, -5), { cmd: me.command, args: [...me.args, '--team', team, 'host', 'run', name], env: carried });
    if (went.code !== 0) throw new Error(`${kind} couldn't start hosting in the background: ${went.out.trim() || `it exited with ${went.code}`}`);
    // A session that is gone a moment later hosts nothing.
    await ctx.pause(800);
    if (!await running(ctx, kind, session)) throw new Error(`hosting ended as soon as it was started in the background: run konnect host run ${name} in a terminal here to see why`);
    ctx.print({ team, host: name, folder, session, in: kind }, () => [
      `This machine hosts for you in team ${team} as ${name}, in ${folder}, in the background (${kind} session ${session}).`,
      'To ask it from another machine of yours, pair that machine once, there:',
      pairLine(name, mine.kept.code),
      ...scanLines(ctx, mine.kept.code),
      ...(mine.renewed ? [RENEWED] : []),
      `Then, from it: konnect agent run --on ${name} <name> claude`,
      `To end hosting: konnect host stop ${name}`,
    ].join('\n'));
    return;
  }

  let client = await ctx.open(team);
  const me = client.me.actor;
  const { file, kept: before, renewed } = keptHere(team, name, ctx.env, ctx.args.newCode);
  // The newest konnect host run under a name on this machine hosts: an older one sees so and ends.
  const claim = randomBytes(12).toString('hex');
  const mine: Kept = { ...before, claim };
  write(file, mine);
  const stillMine = () => read(file)?.claim === claim;
  const key = keyOf(mine.code, team, name);
  let goodbye = true;
  try {
    const beat = async (): Promise<HostRequest[]> => {
      const all = new Set(await sessions(ctx, kind));
      const logins = loginsHere(team, ctx.env);
      const r = await client.serveHost({ name, instance: mine.instance, public_key: fingerprint(key, team, name), folder, agents: logins, running: logins.filter((l) => all.has(sessionName(team, l)) || all.has(earlierSessionName(team, l))) });
      // Whatever the service gives in place of requests, only what could be one is looked at.
      return (Array.isArray(r?.requests) ? r.requests : []).filter((q) => !!q && typeof q === 'object' && typeof q.id === 'string' && typeof q.body === 'string' && typeof q.kind === 'string');
    };
    // Refused here when another machine, or another process, hosts under this name now.
    let waiting: HostRequest[];
    try { waiting = await beat(); } catch (e) {
      goodbye = false;
      if (e instanceof Refused) throw new Refused(e.message.replace(/kolab (\S+)/g, 'team $1'));
      throw e;
    }

    const say = (line: string) => ctx.err(`${new Date().toISOString().slice(11, 19)}  ${line}`);
    ctx.err([
      `This machine hosts for you (@${printable(me)}) in team ${team} as ${name}, in ${folder}.`,
      // Started at login, what it says goes to a log, and on Linux to a journal others may read: its code is said only at a terminal.
      ...(unit ? [`Its pairing code isn't written here: konnect host list, run in a terminal on this machine, shows it.`] : ['To ask it from another machine of yours, pair that machine once, there:', pairLine(name, mine.code), ...scanLines(ctx, mine.code)]),
      ...(renewed ? [RENEWED] : []),
      `Then, from it: konnect agent run --on ${name} <name> claude`,
      'It starts claude, codex or opencode as an agent of yours, with konnect\'s own options, and only for a machine paired with it; what the agent may do here is set in its harness. Ctrl-C ends hosting.',
      `A profile or a request may name a level, and this machine accepts up to ${allowance(ctx.env)}: konnect host allow <level>, run here, changes it.`,
      ...(trusted(ctx.cwd, ctx.env) === false ? ['Claude Code hasn\'t been run in this folder: run claude here once and answer its question, or an agent started here waits at it.'] : []),
    ].join('\n'));

    let ended = false;
    let stop: () => void = () => undefined;
    const stopped = new Promise<void>((r) => { stop = r; });
    const end = () => { ended = true; stop(); };
    process.on('SIGINT', end);
    process.on('SIGTERM', end);
    process.on('SIGHUP', end);
    (ctx.io.waking ?? (() => undefined))(end);

    /**
     * The words this machine has given out and not yet taken, each with when it lapses. A request
     * is carried out only with one of them, once: so a request kept and sent again later, or sent
     * twice, or to a later run of this command, does nothing, whatever anyone's clock says.
     */
    const words = new Map<string, number>();
    const word = () => {
      const now = Date.now();
      for (const [w, until] of words) if (until < now) words.delete(w);
      // A hundred at once is more than anyone asks: the oldest goes, so memory stays small whatever is sent.
      if (words.size >= 100) words.delete(words.keys().next().value!);
      const w = randomBytes(16).toString('hex');
      words.set(w, now + WORD_FRESH_MS);
      return w;
    };
    /** Takes the request's word, once; refuses a request whose word this run never gave, has taken, or gave too long ago. */
    const fresh = (a: Asked) => {
      const until = words.get(a.word);
      words.delete(a.word);
      if (until === undefined || until < Date.now()) throw new Error('that request is no longer fresh: it was carried out already, or made too long ago, so nothing was done. Ask again');
    };
    /** What was answered of late, by the request's own name: a request delivered twice is answered the same twice, and carried out once. */
    const answered = new Map<string, string>();

    /** Whether the agent's login kept here works, as that agent of this person: no when there is none or it has ended, unknown when the service couldn't say. */
    const works = async (label: string): Promise<'yes' | 'no' | 'unknown'> => {
      const f = agentFile(team, label, ctx.env);
      if (!existsSync(f)) return 'no';
      try { await (await TeamClient.open(team, ctx.url, f, { kind: 'agent', label, owner: me })).close(); return 'yes'; } catch (e) { return e instanceof SignInError ? 'no' : 'unknown'; }
    };

    const start = async (text: string): Promise<Started & { id: string }> => {
      const asked = readStart(text);
      fresh(asked);
      const r: Started & { id: string } = { v: 1, id: asked.id, ok: false, in: kind, folder, started: [], failed: [], needs_login: [], kept: [], allowance: allowance(ctx.env) };
      for (const a of asked.agents) {
        if (await sessionOf(ctx, kind, team, a.name)) r.failed.push({ name: a.name, why: 'it is running there already' });
      }
      if (r.failed.length) return r;
      // Each agent needs a login here: one kept here that works, else the one sent.
      for (const a of asked.agents) {
        const has = await works(a.name);
        if (has === 'yes') continue;
        // The service couldn't say just now: what is kept here is left exactly as it is.
        if (has === 'unknown') { r.failed.push({ name: a.name, why: 'its login there couldn\'t be checked just now: try again' }); continue; }
        if (a.login === undefined) { r.needs_login.push(a.name); continue; }
        let f: string | undefined;
        try {
          f = agentFileReady(team, a.name, ctx.env);
          // Kept for this machine's own service: where to renew it is found out here, never taken from the request.
          await keepSignIn(ctx.url, f, { client: a.login.client as never, tokens: a.login.tokens as never });
          const now = await works(a.name);
          if (now === 'no') throw new Error('not that agent\'s');
          // Kept, and said to be: whoever sent it must not revoke a login this machine holds.
          r.kept.push(a.name);
          if (now === 'unknown') r.failed.push({ name: a.name, why: 'the login sent for it is kept there, but couldn\'t be checked just now: try again' });
        } catch {
          // What was there before had ended (the service said so); what was sent isn't this agent's login: neither is kept.
          if (f !== undefined) {
            await logout(ctx.url, { path: f, forget: true }).catch(() => undefined);
            dropIfEmpty(f);
          }
          r.failed.push({ name: a.name, why: 'the login sent for it couldn\'t be used there' });
        }
      }
      if (r.failed.length || r.needs_login.length) return r;
      for (const a of asked.agents) {
        try {
          // The profile and the level a request names are read and capped here: asked is {} for a request that names neither, and the profile of the agent's own name is then read, as it is for any agent started here.
          const s = await startInBackground(ctx, kind, { team, owner: me, name: a.name, tool: asked.harness, extra: [], said: { actFor: asked.act_for, wakeOn: asked.wake_on ?? [], systemPrompt: asked.system_prompt }, asked: asked.v === 2 ? { ...(asked.profile !== undefined ? { profile: asked.profile } : {}), ...(asked.permissions !== undefined ? { permissions: asked.permissions } : {}) } : undefined });
          const lines = levelLines(s.runs, { tool: asked.harness, profile: s.profile, where: name });
          r.started.push({ name: a.name, session: s.session, ...(s.profile ? { profile: s.profile } : {}), ...(s.runs.level ? { level: s.runs.level } : {}), ...(lines.length ? { said: lines } : {}) });
          // Remembered as the request said it, so this machine starts it again when it comes back: the request carried out once more, and nothing a request couldn't say.
          try {
            remember(team, name, {
              name: a.name, v: asked.v, harness: asked.harness, folder: ctx.cwd,
              ...(asked.v === 2 && asked.profile !== undefined ? { profile: asked.profile } : {}), ...(asked.v === 2 && asked.permissions !== undefined ? { permissions: asked.permissions } : {}),
              ...(asked.act_for !== undefined ? { act_for: asked.act_for } : {}), ...(asked.wake_on?.length ? { wake_on: asked.wake_on } : {}), ...(asked.system_prompt !== undefined ? { system_prompt: asked.system_prompt } : {}),
              ran: { ...(s.profile ? { profile: s.profile } : {}), ...(s.runs.level ? { level: s.runs.level } : {}) },
            }, ctx.env);
          } catch (e) { say(`${a.name} is started, but couldn't be remembered for when this machine comes back (${brief(e)})`); }
          say(`started ${a.name} in ${asked.harness} (${kind} session ${s.session})${s.profile ? `, with profile ${printable(s.profile)}` : ''}${s.runs.level ? `, at ${s.runs.level}${s.runs.asked ? ` (${s.runs.asked} was asked; this machine allows ${s.runs.allowed})` : ''}` : ''}`);
        } catch (e) {
          r.failed.push({ name: a.name, why: brief(e) });
          say(`couldn't start ${a.name} in ${asked.harness}: ${brief(e)}`);
        }
      }
      if (asked.harness === 'claude' && trusted(ctx.cwd, ctx.env) === false) r.untrusted = true;
      r.ok = r.failed.length === 0;
      return r;
    };

    const handle = async (req: HostRequest) => {
      const answer = async (result: string) => { try { await client.answerHost(req.id, true, result); } catch (e) { say(`couldn't answer a request (${brief(e)})`); } };
      // Only what opens with this machine's code is read at all. Anything else is answered with one
      // word, unsealed, so a machine paired with an earlier code is told to pair again.
      let text: string;
      try { text = unseal(key, req.body, requestBound(req.kind, team, name)); } catch {
        say('refused a request that wasn\'t sealed with this machine\'s code');
        await answer(JSON.stringify({ v: 1, why: 'unpaired' }));
        return;
      }
      // Its answer is sealed too, as the answer to this request alone.
      let id = '';
      try { const b = JSON.parse(text) as { id?: unknown }; if (typeof b?.id === 'string' && /^[a-f0-9]{32}$/.test(b.id)) id = b.id; } catch { /* answered below, to no request's name */ }
      // The same request again (the service may deliver one twice): the same answer, and nothing done twice.
      const before = id ? answered.get(id) : undefined;
      if (before !== undefined) { await answer(before); return; }
      const sealed = async (a: object) => {
        const said = seal(key, JSON.stringify(a), answerBound(team, name, id));
        if (id) {
          if (answered.size >= 200) answered.delete(answered.keys().next().value!);
          answered.set(id, said);
        }
        await answer(said);
      };
      try {
        if (req.kind === 'hello') { readHello(text); await sealed({ v: 1, ok: true, word: word() }); return; }
        if (req.kind === 'start') { await sealed(await start(text)); return; }
        if (req.kind === 'stop') {
          const asked = readStop(text);
          fresh(asked);
          const s = await sessionOf(ctx, kind, team, asked.agent);
          // Asked to stop, it isn't started again when this machine comes back, whether or not it was running now.
          try { forget(team, name, asked.agent, ctx.env); } catch { /* nothing was remembered */ }
          if (!s) { await sealed({ v: 1, ok: false, why: `your agent ${asked.agent} isn't running in the background there` }); return; }
          const went = await endSession(ctx, kind, s);
          if (went.code !== 0) { await sealed({ v: 1, ok: false, why: `${kind} couldn't end ${s}` }); return; }
          say(`stopped ${asked.agent}`);
          await sealed({ v: 1, ok: true, stopped: true });
          return;
        }
        if (req.kind === 'end') {
          fresh(readEnd(text));
          await sealed({ v: 1, ok: true, ended: true });
          say('asked to stop hosting');
          // A moment for the asker to read the answer, before this machine's goodbye takes its requests with it.
          await ctx.pause(1_500);
          end();
          return;
        }
        await sealed({ v: 1, ok: false, why: 'this konnect doesn\'t know that kind of request: update konnect on that machine' });
      } catch (e) {
        await sealed({ v: 1, ok: false, why: brief(e), started: [], failed: [], needs_login: [], kept: [] });
        say(`refused a request: ${brief(e)}`);
      }
    };

    /**
     * The agents this machine was asked to run, started again now that it is back: each as its
     * request said, with its profile read afresh and its level capped at the allowance as it is
     * now. One that runs already is left; one whose login is gone is said, and stays remembered.
     */
    const again = async (a: Remembered) => {
      if (await sessionOf(ctx, kind, team, a.name)) return;
      // It was asked to run where this machine hosted then: in another folder it would work on something else.
      if (a.folder !== undefined && a.folder !== ctx.cwd) { say(`didn't start ${a.name} again: it was asked to run in ${shown(a.folder, ctx.env)}, and this machine hosts in ${folder} now. Hosting there starts it; konnect agent stop ${a.name} forgets it`); return; }
      const has = await works(a.name);
      if (has !== 'yes') { say(has === 'no' ? `didn't start ${a.name} again: its login here is gone. konnect agent add ${a.name}, here, makes one; konnect agent stop --on ${name} ${a.name} forgets it` : `didn't start ${a.name} again: its login couldn't be checked just now`); return; }
      try {
        const s = await startInBackground(ctx, kind, { team, owner: me, name: a.name, tool: a.harness, extra: [], said: { actFor: a.act_for, wakeOn: a.wake_on ?? [], systemPrompt: a.system_prompt }, asked: a.v === 2 ? { ...(a.profile !== undefined ? { profile: a.profile } : {}), ...(a.permissions !== undefined ? { permissions: a.permissions } : {}) } : undefined });
        try { remember(team, name, { ...a, ran: { ...(s.profile ? { profile: s.profile } : {}), ...(s.runs.level ? { level: s.runs.level } : {}) } }, ctx.env); } catch { /* still remembered as it was */ }
        say(`started ${a.name} again in ${a.harness} (${kind} session ${s.session})${s.profile ? `, with profile ${printable(s.profile)}` : ''}${s.runs.level ? `, at ${s.runs.level}${s.runs.asked ? ` (${s.runs.asked} was asked; this machine allows ${s.runs.allowed})` : ''}` : ''}`);
      } catch (e) { say(`couldn't start ${a.name} again in ${a.harness}: ${brief(e)}`); }
    };
    for (const a of remembered(team, name, ctx.env)) { if (ended) break; await again(a); }

    /**
     * A remembered agent that isn't running is started when a schedule of its profile comes due
     * (schedule.ts): the same start as when this machine comes back, under the allowance as it is
     * now, and the schedule fires in the agent as soon as it is up. A due time counts only when it
     * came while this machine hosted, awake, and saw the agent not running, and with the schedule
     * as it is now already seen here: what came due while the agent ran was the agent's own to
     * fire, and what came due before, or while this machine slept or couldn't look, is not made
     * up. It counts for a short while only (DUE_FRESH_MS); past that it is let go. Each due time
     * starts an agent once, whether or not the start worked; the heartbeat starts none, since an
     * agent that isn't running isn't idle.
     */
    const clock = ctx.io.now ?? Date.now;
    let countFrom = clock();
    let lastTick = countFrom;
    let lastDueLook = 0;
    /** What this run knows of each remembered agent: since when it has been seen not running, each schedule's time as first seen here, and the due time last started for or let go. */
    const watched = new Map<string, { down?: number; seen: Record<string, { key: string; at: number }>; done: Record<string, number> }>();
    const profilesRead = new Map<string, { at: number; profile: unknown }>();
    const dueStarts = async () => {
      const now = clock();
      if (now - lastTick > SLEPT_MS) countFrom = now;
      lastTick = now;
      if (now - lastDueLook < DUE_LOOK_MS) return;
      lastDueLook = now;
      for (const a of remembered(team, name, ctx.env)) {
        if (ended) return;
        if (a.folder !== undefined && a.folder !== ctx.cwd) continue;
        const w = watched.get(a.name) ?? { seen: {}, done: {} };
        watched.set(a.name, w);
        // While it runs, its schedules are its own konnect's to fire: nothing that comes due then is this machine's.
        if (await sessionOf(ctx, kind, team, a.name)) { delete w.down; continue; }
        w.down ??= now;
        let read = profilesRead.get(a.name);
        if (!read || now - read.at > PROFILE_READ_MS) {
          try { read = { at: now, profile: (await configFor(client, a.name, a.profile, true)).profile }; } catch { continue; }
          profilesRead.set(a.name, read);
        }
        const timed = (schedulesOf(read.profile) ?? []).filter((s) => !s.while_idle);
        // A schedule first seen, or seen with another time, counts from now.
        w.seen = Object.fromEntries(timed.map((s) => [s.name, w.seen[s.name]?.key === timingOf(s) ? w.seen[s.name] : { key: timingOf(s), at: now }]));
        const counting = () => ({ since: Math.max(countFrom, w.down ?? now), fired: w.done, seen: Object.fromEntries(Object.entries(w.seen).map(([n, x]) => [n, x.at])) });
        let due = nextDue(timed, counting());
        // What came due too long ago to count (this machine couldn't look for a while) is let go, and the schedule counts on from now.
        for (let i = 0; due && due.at < now - DUE_FRESH_MS && i < timed.length; i++) { w.done[due.schedule.name] = now; due = nextDue(timed, counting()); }
        if (!due || due.at > now || due.at < now - DUE_FRESH_MS) continue;
        w.done[due.schedule.name] = now;
        say(`${a.name}'s schedule "${due.schedule.name}" (${timeSays(due.schedule)}) is due and it isn't running: starting it`);
        try { leavePending(schedFile(agentFile(team, a.name, ctx.env)), due.schedule.name, now); } catch { /* it starts all the same, and its own timer takes it from there */ }
        noteScheduled(team, name, a.name, due.schedule.name, now, ctx.env);
        // Read again by the start itself, and the next look: the profile may have changed since.
        profilesRead.delete(a.name);
        await again(a);
      }
    };

    let unreached = 0;
    while (!ended) {
      for (const req of waiting) { if (ended) break; await handle(req).catch((e: unknown) => say(`a request couldn't be handled: ${brief(e)}`)); }
      waiting = [];
      if (ended) break;
      await Promise.race([ctx.pause(unreached ? Math.min(TICK_MS * 2 ** unreached, RETRY_MS) : TICK_MS), stopped]);
      // A host runs for days: it looks for a newer konnect as it goes, and the agents it starts next run it.
      lookInBackground(ctx);
      if (!stillMine()) { goodbye = false; say(`another konnect host run hosts as ${name} on this machine now: this one ends`); break; }
      if (ended) break;
      try {
        waiting = await beat();
        if (unreached) say('the service is reached again');
        unreached = 0;
        await dueStarts().catch((e: unknown) => say(`couldn't look at the remembered agents' schedules: ${brief(e)}`));
      } catch (e) {
        // A login that has ended, or a name another machine took: nothing here mends it. Anything else is tried again.
        if (e instanceof SignInError || e instanceof Refused || e instanceof NotYet) { goodbye = false; throw e instanceof Refused ? new Refused(e.message.replace(/kolab (\S+)/g, 'team $1')) : e; }
        if (!unreached) say(`the service can't be reached (${brief(e)}): trying again`);
        unreached++;
        await client.close();
        try { client = await ctx.open(team); } catch (again) { if (again instanceof SignInError) { goodbye = false; throw again; } }
      }
    }
    process.off('SIGINT', end);
    process.off('SIGTERM', end);
    process.off('SIGHUP', end);
    if (goodbye) ctx.err(`This machine no longer hosts as ${name}. Agents it started keep running: konnect agent list shows them.`);
  } finally {
    // Said to the service, so the list doesn't show a machine that is gone; only while this run is still the one hosting here.
    if (goodbye && stillMine()) await client.endHost(name, mine.instance).catch(() => undefined);
    await client.close();
  }
}

/**
 * What this machine keeps of hosting in a team goes with its login there (konnect logout): what
 * starts it at login is taken out, and the agents it was asked to run are forgotten. Its pairing
 * code stays, so logging in again unpairs nothing. Says what it did, a line each.
 */
export async function leaveHosting(ctx: Ctx, team: string): Promise<string[]> {
  let names: string[] = [];
  try { names = readdirSync(dirname(hostFile(team, 'x', ctx.env))).filter((f) => /^[a-z0-9][a-z0-9-]{0,39}\.json$/.test(f)).map((f) => f.slice(0, -5)).sort(); } catch { return []; }
  const said: string[] = [];
  const platform = platformOf(ctx);
  const stay = stayKind(platform);
  for (const name of names) {
    try {
      if (stay && staying(platform, team, name, ctx.env)) {
        const file = stayFile(stay, team, name, ctx.env);
        for (const c of stayCommands(stay, team, name, file, process.getuid ? process.getuid() : 0).unload) await exec(ctx)(c[0], c[1], ctx.cwd);
        removeStay(stay, team, name, ctx.env);
        said.push(`This machine no longer hosts as ${name} from login on: removed ${shown(file, ctx.env)}.`);
      }
      const file = rememberedFile(team, name, ctx.env);
      if (existsSync(file)) { rmSync(file, { force: true }); said.push(`It no longer remembers the agents it was asked to run as ${name}.`); }
      rmSync(scheduledFile(team, name, ctx.env), { force: true });
    } catch (e) { said.push(`What this machine keeps of hosting as ${name} couldn't be cleared (${brief(e)}): konnect host uninstall ${name}, after logging in again, does it.`); }
  }
  return said;
}
