/**
 * The commands about your agents in the team:
 *
 *   konnect agent list
 *   konnect agent add [options] <name>                         add it, and print its entry
 *   konnect agent run [options] <name> <harness> [<argument>...]   run it in claude, codex or opencode
 *   konnect agent attach <name> | stop <name>                  an agent running in the background here
 *   konnect agent remove <name>
 *
 * run and stop take --on <machine>: the same, on another machine of the person's that is hosting
 * (host-ask.ts). add and run take --act-for, --wake-on and --system-prompt, which set parts of the agent's system
 * prompt (system-prompt.ts). They travel in the entry's environment, to `konnect mcp`.
 *
 * add and run take --profile <name> too: the agent runs with that profile of yours, which is kept
 * for it in the team (config.ts), and without it with the one kept. The profile's --act-for,
 * --directed-by and --wake-on apply unless the command line gives its own, and its instructions and
 * memory are in the agent's system prompt after yours. Its permissions are the level the harness
 * `agent run` starts is held to (levels.ts): ask without one, and ask for a start asked of this
 * machine from elsewhere. `agent add` only prints an entry, for a harness konnect doesn't start,
 * so no level is set there: that harness's own settings say what it does unasked.
 */
import { unrunnableSays } from './schedule.js';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { logout } from '@konjir/login';
import { levelFor, levelLines, type Runs } from './levels.js';
import type { Level } from './args.js';
import { forgetEverywhere } from './remembered.js';
import { checkMcpServer, type ProfileMcp } from './mcp-check.js';
import { HARNESSES, INSTALL, checkLabel, codexStartsBare, dropOldEntry, entryEnv, keepKonnect, konnectCommand, levelArgs, listenList, serverName, serversFor, setUpAgents, shellLine, startTool, toolCommand, writeInstructions, type ProfileStart, type Tool } from './agents.js';
import { NotYet, Refused, TeamClient } from './client.js';
import { PROFILE, ProfileGone, configFile, configFor, isConfig, keepConfig, readKept, versionsRead, type AgentConfig, type Profile } from './config.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { ASK_HOOK_SECONDS, answer, askingHost, questions } from './cmd-ask.js';
import { askingDir, harnessFile } from './cmd-harness.js';
import { helpFor } from './help.js';
import { runOn, stopOn, type Said } from './host-ask.js';
import { printable, shownName, stateWord } from './names.js';
import { codexKeptInstructions } from './codex-own.js';
import { freePort, wakeOpenCode, withPort } from './opencode.js';
import { checkOwnServer, giveNotice, openCodeMajor, serveOpenCode, servedFile, theirSession, watchSession } from './opencode2.js';
import { ACT_FOR_GIVEN, profileSays, systemPrompt } from './system-prompt.js';
import { agentFile, agentFileReady, configDir, dropIfEmpty } from './teams.js';

/** The channels --wake-on names (each given once, or 0.1.0's --listen '#a,#b'), checked. */
function wakeOn(ctx: Ctx): string[] {
  try { return listenList([...ctx.args.wakeOn, ...(ctx.args.listen !== undefined ? [ctx.args.listen] : [])].join(',') || undefined); } catch (e) {
    throw new UsageError(String((e as Error)?.message ?? e).replace('--listen names channels: \'#a,#b\'', '--wake-on names a channel'));
  }
}

/**
 * What konnect says as an agent starts in Codex when Codex's own config.toml names developer
 * instructions (codex-own.ts): this agent isn't given them, and passing them after `codex` adds them.
 */
export const codexKeptLine = (name: string, file: string) => `In Codex, ${name} isn't given the developer_instructions in ${printable(file)}: konnect gives Codex the agent's prompt in their place. `
  + `To add them, pass them after codex, and konnect puts them after its own: konnect agent run ${name} codex -c 'developer_instructions="…"'`;

/** What konnect says of the level: levelLines, unless a flag the person gave the harness for the same thing stands in its place. */
function levelWords(runs: Runs, tool: Tool, extra: string[], o: { profile?: string; several?: boolean }): string[] {
  if (runs.level !== undefined && levelArgs(tool, runs.level, extra).length < levelArgs(tool, runs.level, []).length) {
    return [`The level konnect would set (${runs.level}) was not set${levelArgs(tool, runs.level, extra).length ? ' in full' : ''}: the flag you gave ${tool} for the same thing stands.`];
  }
  return levelLines(runs, { tool, ...o });
}

/**
 * What the profile adds to the harness's start on this machine (section 11): its MCP servers that
 * can start here, with a line for each left out; the model it names for this harness; and, for
 * OpenCode, the system prompt in a file it reads as instructions.
 */
function profileStart(ctx: Ctx, team: string, name: string, tool: Tool, profile: Profile | null | undefined, prompt: string): { more: ProfileStart; said: string[] } {
  // What the service sent is checked as the service checks it: anything else is left out, and said.
  const checked = (profile?.mcp ?? []).flatMap((m): (ProfileMcp | Error)[] => { try { return [checkMcpServer(m)]; } catch (e) { return [e as Error]; } });
  const { servers, said } = serversFor(tool, checked.filter((m): m is ProfileMcp => !(m instanceof Error)), ctx.env);
  for (const e of checked) if (e instanceof Error) said.unshift(`An MCP server of profile ${profile!.name} is left out: ${e.message}. Update konnect on this machine.`);
  const model = profile?.models?.[tool];
  const instructionsFile = tool === 'opencode' && prompt.trim() ? writeInstructions(agentFileReady(team, name, ctx.env), name, prompt) : undefined;
  // Codex's developer instructions are one value, and konnect's replace the ones its own configuration names: said, with how to add them.
  const codexKept = tool === 'codex' && prompt.trim() ? codexKeptInstructions(ctx.env) : undefined;
  if (codexKept) said.push(codexKeptLine(name, codexKept));
  return { more: { ...(servers.length ? { mcp: servers } : {}), ...(model ? { model } : {}), ...(instructionsFile ? { instructionsFile } : {}) }, said };
}

/**
 * What konnect says of the team's guidance as an agent starts (docs/plans/konnect-control-board.md,
 * step 5): its version and who set it, where the level is said. Nothing for a team with none.
 */
export function guidanceLines(team: string, config: AgentConfig | null | undefined, several = false): string[] {
  const g = config?.guidance;
  if (!g?.text.trim()) return [];
  return [`${several ? 'Each is' : 'It is'} told the guidance of ${team} (version ${g.version}${g.set_by ? `, set by @${printable(g.set_by)}` : ''}), after konnect's own words and before your instructions.`];
}
/** What sets the agent's system prompt, from this command line: saidHere, below. */
/** The agents of yours --directed-by names, checked: each a name alone, and only for an agent that carries out your messages, started on this machine. */
function directedBy(ctx: Ctx): string[] {
  const given = ctx.args.directedBy ?? [];
  if (!given.length) return [];
  if ((ctx.args.actFor ?? ACT_FOR_GIVEN) !== 'me') throw new UsageError(`--directed-by is for an agent that carries out your messages: leave out --act-for ${ctx.args.actFor}`);
  if (ctx.args.on !== undefined) throw new UsageError('konnect agent run --on takes no --directed-by yet: start the agent on that machine to set who directs it');
  return [...new Set(given.map((w) => {
    try { return checkLabel(w); } catch { throw new UsageError(`--directed-by names an agent of yours by its name alone, such as lead (${printable(w)} isn't one)`); }
  }))];
}
/**
 * Set in the background session of an OpenCode agent that was asked for from elsewhere: konnect
 * agent run runs there, in front of OpenCode (startInBackground), and is to hold it as the machine
 * that hosts said, at ask and with no leads of the profile's, not as a start typed on this machine.
 */
const ASKED = 'KONNECT_ASKED';
const askedElsewhere = (ctx: Ctx) => !!ctx.env[ASKED];

/**
 * What sets the agent's system prompt: the command line's own options, and where it gives none, the
 * profile's (`p`). The level is the profile's, read where the harness is started (levelFor, in levels.ts).
 */
const saidHere = (ctx: Ctx, p?: Profile | null): Said => {
  // What the profile sets where nothing is typed: worked out in the one place konnect's app reads it from too (system-prompt.ts).
  const says = profileSays(p, { ...(ctx.args.actFor ? { actFor: ctx.args.actFor } : {}) });
  const actFor = says.actFor;
  if (ctx.args.directedBy?.length && actFor !== 'me') throw new UsageError(`--directed-by is for an agent that carries out your messages, and profile ${p?.name} says it carries out ${actFor === 'team' ? 'the team\'s' : 'nobody\'s'}: add --act-for me`);
  // The profile's leads go only where the command line's would: to an agent that carries out its owner's messages, started on this machine.
  const leads = ctx.args.directedBy ? directedBy(ctx) : ctx.args.on === undefined && !askedElsewhere(ctx) ? says.directedBy : [];
  const wakes = ctx.args.wakeOn.length || ctx.args.listen !== undefined ? wakeOn(ctx) : says.wakeOn;
  return { actFor, ...(leads.length ? { directedBy: leads } : {}), wakeOn: wakes, systemPrompt: ctx.args.systemPrompt };
};

/**
 * What agents named `bases` run under, read as the person before anything is added or started: for
 * each, their instructions, the memory index, and the profile `--profile` names or, without it, the
 * one kept for it (configFor); `--profile ''` is none. `--profile` naming no profile of theirs is
 * refused, and so is one given against a service that keeps none; without it, such a service gives
 * nothing, and the agent starts as it always did.
 */
async function configsFor(ctx: Ctx, team: string, bases: string[]): Promise<Map<string, AgentConfig | null>> {
  const named = ctx.args.profile;
  if (named !== undefined && named !== '' && !PROFILE.test(named)) throw new UsageError(`${printable(named)} isn't a profile's name: lowercase letters, digits and -, at most 24 characters, such as researcher (or '' for none)`);
  const found = new Map<string, AgentConfig | null>();
  const person = await ctx.openAsPerson(team);
  try {
    for (const base of new Set(bases)) {
      try { found.set(base, named !== undefined ? await person.agentConfig(named || undefined) : await configFor(person, base)); } catch (e) {
        if (e instanceof ProfileGone) throw new Refused(e.message);
        if (!(e instanceof NotYet)) throw e;
        if (named) throw new NotYet(`${e.message}, so --profile ${named} can't be used with it: leave --profile out`);
        found.set(base, null);
      }
    }
    // A profile copied from another team may name channels this one hasn't (docs/plans/konnect-agent-config.md, 7):
    // the person is told as it starts, and the agent is neither woken by them nor told of them.
    const profiles = [...found.values()].flatMap((c) => (c?.profile?.wake_on.length ? [c.profile] : []));
    if (profiles.length) {
      let here: Set<string> | undefined;
      try { here = new Set((await person.channels()).map((ch) => ch.channel)); } catch { /* not known: left as the profile says */ }
      const said = new Set<string>();
      for (const p of here ? profiles : []) {
        const gone = p.wake_on.filter((ch) => !here!.has(ch));
        if (!gone.length) continue;
        p.wake_on = p.wake_on.filter((ch) => here!.has(ch));
        if (said.has(p.name)) continue;
        said.add(p.name);
        ctx.err(`Profile ${p.name} wakes its agent on ${gone.map((ch) => `#${printable(ch)}`).join(', ')}, which ${team} doesn't have: skipped. konnect profile set ${p.name} --wake-on <channels> changes it.`);
      }
    }
  } finally { await person.close(); }
  if (named && [...found.values()].some((c) => !c?.profile)) throw new Refused(`you have no profile ${named}: konnect profile list shows yours, and konnect profile set ${named} --instructions <text> makes one`);
  return found;
}

/**
 * Keeps `--profile` as the profile each of `names` runs with in the team from now on
 * (konjir_set_agent_profile), once they are added. False when the service keeps none (an older
 * one): the entry then names the profile itself (KONNECT_PROFILE). `elsewhere`: agents another
 * machine adds, of which those not added yet are left to it.
 */
async function keepProfile(ctx: Ctx, team: string, names: string[], elsewhere = false): Promise<boolean> {
  const named = ctx.args.profile;
  if (named === undefined) return true;
  const person = await ctx.openAsPerson(team);
  try {
    for (const name of names) {
      try { await person.setAgentProfile(name, named); } catch (e) {
        if (e instanceof NotYet) return false;
        if (elsewhere && e instanceof Refused && /has no agent/.test(e.message)) continue;
        throw e;
      }
    }
  } finally { await person.close(); }
  return true;
}

/** The agent's own name, from `name`, `@you/name` or `you/name`; an owner given is kept, to be checked against the person. */
const label = (given: string | undefined, usage: string): { name: string; owner?: string } => {
  if (given === undefined) throw new UsageError(usage);
  const word = given.replace(/^@/, '');
  const slash = word.indexOf('/');
  try { return { name: checkLabel(slash < 0 ? word : word.slice(slash + 1)), ...(slash < 0 ? {} : { owner: word.slice(0, slash) }) }; } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); }
};

/** These commands are about your own agents: one named as someone else's is refused, never taken for yours of that name. */
const mine = (given: { name: string; owner?: string }, me: string) => {
  if (given.owner !== undefined && given.owner.toLowerCase() !== me.toLowerCase()) throw new Refused(`@${printable(given.owner)}/${given.name} is ${printable(given.owner)}'s agent, not yours: only its owner can add, run or remove it`);
};

/**
 * The agents, in the team and logged in on this machine: each made if it is new. An agent whose
 * login is kept here and still works needs no browser; the rest are allowed on one page of the
 * service's, together.
 */
async function ready(ctx: Ctx, team: string, givens: { name: string; owner?: string }[], command: string): Promise<{ owner: string; agents: { name: string; made: boolean }[] }> {
  // The person's own login to the team, checked first: the agents' setup page logs them in again, in the browser.
  const person = await ctx.openAsPerson(team);
  const owner = person.me.actor;
  await person.close();
  for (const g of givens) mine(g, owner);
  const names = givens.map((g) => g.name);
  if (new Set(names).size !== names.length) throw new UsageError(`konnect ${command}: an agent is named twice`);
  const made = new Map<string, boolean>();
  for (const name of names) {
    if (!existsSync(agentFile(team, name, ctx.env))) continue;
    try {
      const kept = await TeamClient.open(team, ctx.url, agentFile(team, name, ctx.env), { kind: 'agent', label: name, owner });
      await kept.close();
      made.set(name, false);
    } catch { /* set up afresh below */ }
  }
  const missing = names.filter((n) => !made.has(n));
  if (missing.length) {
    ctx.needsTerminal(`konnect ${command}`);
    for (const r of await setUpAgents(team, ctx.url, missing, { open: ctx.io.open, log: ctx.err, env: ctx.env }, `run konnect ${command} again`)) made.set(r.label, r.made);
  }
  return { owner, agents: names.map((name) => ({ name, made: made.get(name)! })) };
}

/** The background session an agent's harness runs in on this machine: one for each agent in each team. */
export const sessionName = (team: string, name: string) => `konnect_${team}_${name}`;
/**
 * What konnect 0.7.0 and earlier named it. Still looked for, so an agent one of them started is
 * listed, looked in on and stopped; never given to a new session, since two agents could share one
 * (team a-b's agent c, and team a's agent b-c). Neither a team's name nor an agent's holds a '_',
 * so no two share today's.
 */
export const earlierSessionName = (team: string, name: string) => `konnect-${team}-${name}`;

/** Runs a program, giving its exit status and what it printed; -1 when it isn't installed. */
export const exec = (ctx: Ctx) => ctx.io.exec ?? ((cmd: string, args: string[], cwd: string) => new Promise<{ code: number; out: string }>((resolve) => {
  let out = '';
  const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: ctx.env as NodeJS.ProcessEnv });
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('error', (e) => resolve({ code: (e as { code?: string }).code === 'ENOENT' ? -1 : 1, out: String(e.message) }));
  child.on('close', (code) => resolve({ code: code ?? 1, out }));
}));

/** What keeps a background harness on this machine: tmux when it is installed, else screen, else nothing. */
export async function multiplexer(ctx: Ctx): Promise<'tmux' | 'screen' | undefined> {
  if ((await exec(ctx)('tmux', ['-V'], ctx.cwd)).code !== -1) return 'tmux';
  if ((await exec(ctx)('screen', ['-v'], ctx.cwd)).code !== -1) return 'screen';
  return undefined;
}

/**
 * A session's own line in what `screen -ls` prints: `<pid>.<name>`, from the start of the line. A
 * name is only ever read there, so a session someone named `x1.konnect-…` is never taken for
 * `konnect-…` with the pid 1.
 */
const screenLine = (session: string) => new RegExp(`^\\s*(\\d+)\\.${session}\\s`, 'm');

/** Whether the background session is there. */
export async function running(ctx: Ctx, kind: 'tmux' | 'screen', session: string): Promise<boolean> {
  if (kind === 'tmux') return (await exec(ctx)('tmux', ['has-session', '-t', `=${session}`], ctx.cwd)).code === 0;
  return screenLine(session).test((await exec(ctx)('screen', ['-ls'], ctx.cwd)).out);
}

/** The session the agent's harness runs in on this machine now, by today's name or the earlier one; undefined when it isn't running. */
export async function sessionOf(ctx: Ctx, kind: 'tmux' | 'screen', team: string, name: string): Promise<string | undefined> {
  for (const s of [sessionName(team, name), earlierSessionName(team, name)]) if (await running(ctx, kind, s)) return s;
  return undefined;
}

/** The entry that runs `konnect mcp` for the agent: no token, only what names it and sets its system prompt. */
function entryFor(ctx: Ctx, team: string, name: string, said: Said, profile?: string, runs?: { harness: string; level?: string }) {
  const self = (ctx.io.self ?? (() => konnectCommand(undefined, ctx.env)))();
  if (self.keep) keepKonnect(self.keep);
  return {
    command: self.command, args: [...self.args, 'mcp'],
    env: entryEnv({
      team, label: name, wakeOn: said.wakeOn, actFor: said.actFor, directedBy: said.directedBy, systemPrompt: said.systemPrompt, ...(profile ? { profile } : {}), ...(runs ? { runs } : {}), url: ctx.urlFor(team),
      ...(ctx.env.KONNECT_CONFIG_DIR ? { configDir: resolve(ctx.env.KONNECT_CONFIG_DIR) } : ctx.env.XDG_CONFIG_HOME ? { xdgConfigHome: ctx.env.XDG_CONFIG_HOME } : {}),
    }),
  };
}

/** What a background session is to run: a program, its arguments, and environment to add. */
interface Kept { cmd: string; args: string[]; env: Record<string, string> }

/** How long after a background session is started konnect looks whether it is still there: one that ended at once started nothing. */
const START_LOOK_MS = 800;

/** The names every session of one multiplexer on this machine goes by. */
export async function sessions(ctx: Ctx, kind: 'tmux' | 'screen'): Promise<string[]> {
  if (kind === 'tmux') {
    const r = await exec(ctx)('tmux', ['list-sessions', '-F', '#{session_name}'], ctx.cwd);
    return r.code === 0 ? r.out.split('\n').map((l) => l.trim()).filter(Boolean) : [];
  }
  return [...(await exec(ctx)('screen', ['-ls'], ctx.cwd)).out.matchAll(/^\s*\d+\.(\S+)/gm)].map((m) => m[1]);
}

/**
 * A session as screen itself knows it, `<pid>.<name>`. screen takes a name as the start of one, so
 * a name alone could reach another session that begins with it (helper, helper-1); this names one.
 */
async function screenId(ctx: Ctx, session: string): Promise<string | undefined> {
  const pid = screenLine(session).exec((await exec(ctx)('screen', ['-ls'], ctx.cwd)).out)?.[1];
  return pid === undefined ? undefined : `${pid}.${session}`;
}

/** How long what a session runs is given to end after each signal, and how often konnect looks. */
const END_WAIT_MS = 1_500, END_LOOK_MS = 100;

/**
 * The process groups a background session's windows run: each window's own process leads a group
 * of its own, with the harness and what the harness started in it. Only a process that is seen to
 * be one is given: a window's process as tmux names it, or a child of screen's own process, and in
 * both cases the leader of its group. Never this command's own group, nor its parent's.
 */
async function sessionGroups(ctx: Ctx, kind: 'tmux' | 'screen', session: string): Promise<number[]> {
  let panes: number[] | undefined;
  let parent: number | undefined;
  if (kind === 'tmux') {
    const r = await exec(ctx)('tmux', ['list-panes', '-s', '-t', `=${session}`, '-F', '#{pane_pid}'], ctx.cwd);
    if (r.code !== 0) return [];
    panes = r.out.split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n > 1);
  } else {
    const id = await screenId(ctx, session);
    parent = id === undefined ? undefined : Number(id.slice(0, id.indexOf('.')));
    if (parent === undefined || !Number.isInteger(parent) || parent <= 1) return [];
  }
  const ps = await exec(ctx)('ps', ['-eo', 'pid=,ppid=,pgid='], ctx.cwd);
  if (ps.code !== 0) return [];
  return ps.out.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length === 3 && r.every((n) => Number.isInteger(n)))
    .filter(([pid, ppid, pgid]) => pid > 1 && pgid === pid && pid !== process.pid && pid !== process.ppid && (panes ? panes.includes(pid) : ppid === parent))
    .map(([pid]) => pid);
}

/**
 * Ends a background session: that one, and no other whose name begins with its name. What it runs
 * is ended first, by konnect itself, since closing the session doesn't everywhere do it: on macOS,
 * screen leaves a harness running with no terminal. Each window's group is hung up on, as a closed
 * terminal would, then told to end, then ended, with a moment between for it to go by itself.
 */
export async function endSession(ctx: Ctx, kind: 'tmux' | 'screen', session: string): Promise<{ code: number; out: string }> {
  const signal = ctx.io.signal ?? ((pid: number, sig: NodeJS.Signals | 0) => { try { process.kill(pid, sig); return true; } catch { return false; } });
  const groups = await sessionGroups(ctx, kind, session);
  const left = () => groups.filter((g) => signal(-g, 0));
  for (const sig of ['SIGHUP', 'SIGTERM', 'SIGKILL'] as const) {
    for (const g of left()) signal(-g, sig);
    for (let waited = 0; waited < END_WAIT_MS && left().length; waited += END_LOOK_MS) await ctx.pause(END_LOOK_MS);
    if (!left().length) break;
  }
  // The session closes by itself when what it ran has ended; one that is still there is closed.
  if (!await running(ctx, kind, session)) return { code: 0, out: '' };
  if (kind === 'tmux') return exec(ctx)('tmux', ['kill-session', '-t', `=${session}`], ctx.cwd);
  const id = await screenId(ctx, session);
  return id ? exec(ctx)('screen', ['-S', id, '-X', 'quit'], ctx.cwd) : { code: 0, out: '' };
}

/**
 * Starts `kept` in a background session of its own, in this folder. The multiplexer is given only
 * konnect's own plumbing, where konnect keeps its files, and a file's name; never the words to run,
 * and never the folder. tmux reads an argument that ends in ';' as the end of its command and runs
 * what follows as another of its own, and it runs `#(...)` in the folder it is told to start in: so
 * a system prompt, a folder's name, or anything else a person (or a request from another machine)
 * wrote, never goes on its command line. What is to run, and where, waits in a file of its own
 * (`<stem>.<random>.start.json`), the person's alone, which `konnect _start` reads once and removes.
 */
export async function inSession(ctx: Ctx, kind: 'tmux' | 'screen', session: string, stem: string, kept: Kept): Promise<{ code: number; out: string }> {
  const self = (ctx.io.self ?? (() => konnectCommand(undefined, ctx.env)))();
  if (self.keep) keepKonnect(self.keep);
  const file = `${resolve(stem)}.${randomBytes(6).toString('hex')}.start.json`;
  // tmux gives a session its own server's environment, not this command's: where konnect keeps its
  // files goes with the session, or `konnect _start` would look for the file somewhere else.
  const line = ['env', `KONNECT_CONFIG_DIR=${resolve(configDir(ctx.env))}`, self.command, ...self.args, '_start', file];
  const odd = line.find((w) => w.endsWith(';'));
  if (odd !== undefined) throw new Error(`konnect can't start a background session from a path that ends in ';' (${printable(odd)})`);
  writeFileSync(file, JSON.stringify({ ...kept, cwd: ctx.cwd }), { mode: 0o600, flag: 'wx' });
  const went = kind === 'tmux' ? await exec(ctx)('tmux', ['new-session', '-d', '-s', session, ...line], ctx.cwd) : await exec(ctx)('screen', ['-dmS', session, ...line], ctx.cwd);
  if (went.code !== 0) rmSync(file, { force: true });
  return went;
}

/**
 * `konnect _start <file>`: plumbing, run inside a background session. Runs what `inSession` kept in
 * the file, in the folder it names, in this terminal, and exits as it does. Only a file konnect
 * itself wrote is run: one in konnect's own config folder, the person's own, that no one else can
 * write.
 */
export async function startKept(ctx: Ctx, rest: string[]) {
  const [given] = rest;
  const plumbing = new Error('konnect _start is plumbing: konnect runs it inside a background session, with a file it wrote');
  if (given === undefined || rest.length !== 1) throw plumbing;
  const file = resolve(given);
  if (!file.startsWith(resolve(configDir(ctx.env)) + sep) || !basename(file).endsWith('.start.json')) throw plumbing;
  let kept: Kept & { cwd?: unknown };
  try {
    const st = lstatSync(file);
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid()) || (st.mode & 0o022)) throw plumbing;
    kept = JSON.parse(readFileSync(file, 'utf8')) as Kept & { cwd?: unknown };
  } catch { throw plumbing; } finally { rmSync(file, { force: true }); }
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (!kept || typeof kept.cmd !== 'string' || !strings(kept.args) || !kept.env || typeof kept.env !== 'object' || !strings(Object.values(kept.env)) || typeof kept.cwd !== 'string' || !isAbsolute(kept.cwd)) throw plumbing;
  const code = await (ctx.io.start ?? ((c, dir) => startTool(c, dir, ctx.env)))({ cmd: kept.cmd, args: kept.args, env: kept.env }, kept.cwd);
  if (code === -1) throw new Error(`${printable(kept.cmd)} isn't installed here (it isn't on PATH), so nothing was started`);
  process.exitCode = code;
}

/**
 * Starts `tool` as the agent in a background session on this machine, in this folder: for
 * `konnect agent run --background`, and for a machine that hosts, when it is asked. The agent's
 * login is kept here already. Returns the session, and the file an old entry was taken out of.
 */
export async function startInBackground(ctx: Ctx, kind: 'tmux' | 'screen', a: {
  team: string; owner: string; name: string; tool: Tool; extra: string[]; said: Said;
  /** What it runs under, when whoever starts it has read it: null for a service that keeps none. Left out (a machine that hosts), it is read with the agent's own login. */
  config?: AgentConfig | null;
  /**
   * A machine that hosts, asked from elsewhere: the profile a request names (read here, from the
   * service), and that it was asked for, so it runs at ask whatever the profile says. A level an
   * earlier konnect's request names is not followed. `again`: the request is carried out again, by
   * the machine itself, so the profile kept for the agent since goes before the one it named.
   */
  asked?: { profile?: string; again?: boolean };
  /** The profile the entry names itself: when the service keeps none for the agent (an older one). */
  entryProfile?: string;
}): Promise<{ session: string; dropped?: string; profile?: string; profileKept: boolean; runs: Runs }> {
  const { team, name, tool, said } = a;
  const config = a.config !== undefined ? a.config : await configAsAgent(ctx, team, name, a.owner, a.asked?.profile, a.asked?.again);
  const profile = config?.profile?.name;
  // Whether the service keeps this profile for the agent. Only one it doesn't keep, and that the start itself named, is
  // named to what is started: a name there is what the agent falls back to when none is kept, so any other would bring a
  // profile back after its person chose none.
  const profileKept = profile !== undefined && (a.config !== undefined ? a.entryProfile === undefined : config?.agent?.profile === profile);
  const unkept = profileKept ? undefined : a.config !== undefined ? a.entryProfile : a.asked?.profile;
  // The level its harness is held to: the profile's; ask when the start was asked from elsewhere.
  const runs = levelFor({ tool, profile: config?.profile, elsewhere: a.asked !== undefined });
  const entry = entryFor(ctx, team, name, said, unkept, { harness: tool, ...(runs.level ? { level: runs.level } : {}) });
  const server = serverName(name);
  const prompt = systemPrompt({ team, name, owner: a.owner, actFor: said.actFor, directedBy: said.directedBy, wakeOn: said.wakeOn, own: said.systemPrompt, ...(config ? { config } : {}) });
  if (config) keepConfig(configFile(agentFile(team, name, ctx.env)), config);
  // OpenCode runs here as konnect agent run in front of it (below), which gives it the profile's settings itself.
  const start = tool === 'opencode' ? { more: {}, said: [] } : profileStart(ctx, team, name, tool, config?.profile, prompt);
  for (const line of start.said) ctx.err(`${name}: ${line}`);
  let run;
  try { run = toolCommand(tool, server, entry, a.extra, prompt, harnessFile(team, name, ctx.env), runs.level, askHook(team, name, ctx.env), undefined, { ...start.more, read: versionsRead(config) }); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); }
  const session = sessionName(team, name);
  // Looked at now: allowing agents in the browser can take minutes, and another run may have started this one meanwhile.
  if (await sessionOf(ctx, kind, team, name)) throw new Refused(`your agent ${name} is running in the background here already, so it wasn't started again.`);
  const dropped = tool === 'claude' ? dropOldEntry(ctx.cwd, server, name) : undefined;
  // Where this konnect keeps its logins and which service it talks to go with the session, whatever the multiplexer's own environment says.
  const carried = Object.fromEntries(Object.entries({ KONNECT_URL: ctx.urlFor(team), KONNECT_CONFIG_DIR: ctx.env.KONNECT_CONFIG_DIR ? resolve(ctx.env.KONNECT_CONFIG_DIR) : undefined, XDG_CONFIG_HOME: ctx.env.XDG_CONFIG_HOME }).filter((e): e is [string, string] => !!e[1]));
  let kept: Kept;
  if (tool === 'opencode') {
    // OpenCode is woken by the konnect that started it, so in the background it is konnect that
    // runs there, with OpenCode in front of it; the others run by themselves.
    const self = (ctx.io.self ?? (() => konnectCommand(undefined, ctx.env)))();
    kept = { cmd: self.command, args: [...self.args, '--team', team, 'agent', 'run', '--act-for', said.actFor ?? 'nobody', ...(said.directedBy ?? []).flatMap((l) => ['--directed-by', l]), ...(unkept ? ['--profile', unkept] : []), ...said.wakeOn.flatMap((c) => ['--wake-on', c]), ...(said.systemPrompt !== undefined ? ['--system-prompt', said.systemPrompt] : []), name, tool, ...a.extra], env: { ...carried, ...(a.asked !== undefined ? { [ASKED]: '1' } : {}) } };
  } else {
    // konnect commands run inside the harness act as the agent, never as the person; the hook that wakes it reads the same.
    kept = { cmd: run.cmd, args: run.args, env: { ...carried, ...run.env, ...entry.env } };
  }
  const went = await inSession(ctx, kind, session, join(dirname(agentFileReady(team, name, ctx.env)), name), kept);
  if (went.code !== 0) throw new Error(`${kind} couldn't start ${tool} in the background as ${name}: ${went.out.trim() || `it exited with ${went.code}`}.`);
  // A session that is gone a moment later started nothing: the harness isn't installed, or it refused its command line.
  await ctx.pause(START_LOOK_MS);
  if (!await running(ctx, kind, session)) throw new Error(`${tool} ended as soon as it was started in the background as ${name}: run konnect agent run ${name} ${tool} in a terminal here to see why.`);
  return { session, ...(dropped ? { dropped } : {}), ...(profile ? { profile } : {}), profileKept, runs };
}

/**
 * What the agent runs under, read with its own login on this machine: for a machine that hosts,
 * where nobody's own session reads it. With no profile `named`, what was last kept when the service
 * can't be asked, and nothing against a service that keeps none. A request that names a profile
 * is carried out only with what the service says now: the profile it names must be the person's, and
 * a read that fails starts nothing, since what was kept may be another profile's. Carried out
 * `again`, it gives way to the profile the service keeps for the agent, chosen since, and a read
 * that fails starts nothing whether or not it named one.
 */
async function configAsAgent(ctx: Ctx, team: string, name: string, owner: string, named?: string, again = false): Promise<AgentConfig | null> {
  const file = agentFile(team, name, ctx.env);
  let config: AgentConfig | null;
  try {
    const c = await TeamClient.open(team, ctx.url, file, { kind: 'agent', label: name, owner });
    // Whether --count named it isn't known here, so a name that ends in a number is read as one it did.
    try { config = await configFor(c, name, named); } finally { await c.close(); }
    // A schedule this konnect can't run won't fire in the agent: said here, where it starts.
    for (const line of unrunnableSays(config?.profile)) ctx.err(`${name}: ${line}`);
  } catch (e) {
    if (e instanceof ProfileGone) throw e;
    if (e instanceof NotYet) {
      if (named !== undefined) throw new Error(`the service keeps no profiles yet, so profile ${named} can't be read`);
      return null;
    }
    if (named !== undefined || again) throw new Error(`what ${name} runs under couldn't be read from the service just now, so it wasn't started: try again`);
    return readKept(configFile(file))?.config ?? null;
  }
  // What the service gave is checked before it says how the agent starts, or is shown: its shape, and its profile's name.
  if (!isConfig(config) || (config.profile !== null && !PROFILE.test(config.profile.name))) throw new Error(`what ${name} runs under isn't what konnect reads from the service, so it wasn't started: update konnect on this machine`);
  if (named !== undefined && config.profile?.name !== named && !(again && config.agent?.profile)) throw new Error(`you have no profile ${named}: konnect profile list shows yours`);
  return config;
}

/**
 * OpenCode's major version on this machine, from `opencode --version`, which starts nothing (2.x
 * prints `opencode v2.6.3`). Undefined when it prints none, which is read as 1: today's way.
 */
async function openCodeVersion(ctx: Ctx): Promise<number | undefined> {
  if (ctx.io.openCodeVersion) return ctx.io.openCodeVersion();
  const r = await exec(ctx)('opencode', ['--version'], ctx.cwd);
  if (r.code === -1) throw new Error(`opencode isn't installed here (no opencode on PATH). Install ${INSTALL.opencode}, then run this again.`);
  return openCodeMajor(r.out);
}

/** What Claude Code's hook that asks from elsewhere needs, on a machine that hosts in the team; undefined on one that doesn't (cmd-ask.ts). */
function askHook(team: string, name: string, env: Record<string, string | undefined>): { host: string; seconds: number; marks: string } | undefined {
  const host = askingHost(team, env);
  return host === undefined ? undefined : { host, seconds: ASK_HOOK_SECONDS, marks: askingDir(team, name, env) };
}

export async function agent(ctx: Ctx, verb: string | undefined, rest: string[]) {
  if (verb === undefined) throw new UsageError(helpFor(['agent']));
  if (!['list', 'add', 'run', 'attach', 'stop', 'remove', 'questions', 'answer'].includes(verb)) throw new UsageError(`konnect agent has no ${printable(verb)}: it is list, add, run, attach, stop, remove, questions or answer`);
  ctx.personOnly(`agent ${verb}`);
  if (verb === 'questions') return questions(ctx, rest);
  if (verb === 'answer') return answer(ctx, rest);
  const team = ctx.team();

  if (verb === 'list') {
    if (rest.length) throw new UsageError(`konnect agent list: unknown ${printable(rest.join(' '))}`);
    const client = await ctx.open(team);
    try {
      const mine = (await client.members()).filter((m) => m.kind === 'agent' && m.owner === client.me.actor)
        .map((m) => { const full = shownName(m); const name = full.slice(full.indexOf('/') + 1); return { name, connected: m.here, ...(m.state !== undefined ? { state: m.state } : {}), word: stateWord(m), set_up_here: existsSync(agentFile(team, name, ctx.env)), running_here: false, running_on: [] as string[] }; });
      const kind = mine.length ? await multiplexer(ctx) : undefined;
      if (kind) for (const a of mine) a.running_here = !!await sessionOf(ctx, kind, team, a.name);
      // And on the person's other machines that are hosting now, as each last said.
      const hosting = mine.length ? (await client.hosts().catch(() => [])).filter((h) => h.serving) : [];
      for (const a of mine) a.running_on = hosting.filter((h) => h.running.includes(a.name)).map((h) => h.name);
      // A harness that is there and has said nothing is starting, or waiting at a question nobody has answered: not "not running".
      for (const a of mine) if (a.state === null && (a.running_here || a.running_on.length)) a.word = 'not answering';
      ctx.print(mine.map(({ word: _, ...a }) => a), () => {
        if (!mine.length) return `You have no agents in team ${team}. Add one with: konnect agent run <name> claude`;
        const width = Math.max(...mine.map((a) => a.name.length)) + 3;
        return mine.map((a) => `${printable(a.name).padEnd(width)}${a.word.padEnd(14)}${(a.set_up_here ? 'set up here' : '').padEnd(14)}${[...(a.running_here ? ['running here, in the background'] : []), ...(a.running_on.length ? [`running on ${a.running_on.map(printable).join(', ')}`] : [])].join('; ')}`.trimEnd()).join('\n');
      });
    } finally { await client.close(); }
    return;
  }

  if (verb === 'add') {
    if (!rest.length) throw new UsageError('konnect agent add <name>...: name the agent, such as konnect agent add reviewer');
    // A harness's name after an agent's is someone meaning agent run, not an agent to be called claude.
    const harness = rest.slice(1).find((w) => (HARNESSES as readonly string[]).includes(w));
    if (harness) throw new UsageError(`konnect agent add <name>: unknown ${harness}. To start a harness with it: konnect agent run ${printable(rest[0])} ${harness}`);
    const givens = rest.map((w) => label(w, 'konnect agent add <name>...'));
    wakeOn(ctx); directedBy(ctx); // checked before an agent is added: a wrong command line does nothing
    // The profile each runs with: its settings go in the entry, and `konnect mcp` reads its instructions as it starts.
    const configs = await configsFor(ctx, team, givens.map((g) => g.name));
    for (const g of givens) saidHere(ctx, configs.get(g.name)?.profile);
    const r = await ready(ctx, team, givens, `agent add ${givens.map((g) => g.name).join(' ')}`);
    const kept = await keepProfile(ctx, team, r.agents.map((a) => a.name));
    const entry = { mcpServers: Object.fromEntries(r.agents.map((a) => [serverName(a.name), { type: 'stdio', ...entryFor(ctx, team, a.name, saidHere(ctx, configs.get(a.name)?.profile), kept ? undefined : configs.get(a.name)?.profile?.name) }])) };
    const one = r.agents.length === 1;
    const profileOf = (name: string) => configs.get(name)?.profile?.name;
    ctx.print({ team, ...(one ? { agent: `${r.owner}/${r.agents[0].name}`, added: r.agents[0].made, ...(profileOf(r.agents[0].name) ? { profile: profileOf(r.agents[0].name) } : {}) } : { agents: r.agents.map((a) => ({ agent: `${r.owner}/${a.name}`, added: a.made, ...(profileOf(a.name) ? { profile: profileOf(a.name) } : {}) })) }), entry }, () => [
      one
        ? `Your agent @${printable(r.owner)}/${r.agents[0].name} is ${r.agents[0].made ? 'added to' : 'in'} team ${team}, and logged in on this machine.`
        : `Your agents ${r.agents.map((a) => `@${printable(r.owner)}/${a.name}`).join(', ')} are in team ${team}, and logged in on this machine.`,
      ...r.agents.filter((a) => profileOf(a.name)).map((a) => `${one ? 'It' : a.name} runs with your profile ${profileOf(a.name)}: the entry holds its settings, and its instructions are read as the agent starts.`),
      // An entry is for a harness konnect doesn't start, so konnect holds it to no level.
      ...[...new Set(r.agents.flatMap((a) => { const p = configs.get(a.name)?.profile; return p?.permissions ? [`Profile ${p.name}'s permissions (${p.permissions.level}) are not set by an entry: what that harness does without asking is its own settings'. konnect agent run sets them.`] : []; }))],
      one ? 'Put this entry in the harness it runs in (an MCP server):' : 'Put each entry in the harness that agent runs in (an MCP server):',
      '',
      JSON.stringify(entry, null, 2),
    ].join('\n'));
    return;
  }

  if (verb === 'run') {
    const given = label(rest[0], 'konnect agent run <name> <harness> [<argument>...]: name the agent, then claude, codex or opencode');
    const [, harness, ...extra] = rest;
    if (harness === undefined) throw new UsageError(`konnect agent run ${given.name} <harness>: say what to run it in: claude, codex or opencode`);
    if (!(HARNESSES as readonly string[]).includes(harness)) {
      throw new UsageError(`konnect agent run starts claude, codex or opencode, and ${printable(harness)} is none of them. For another harness: konnect agent add ${given.name}, and put the entry it prints there. For a script: konnect --agent ${given.name} send ...`);
    }
    const tool = harness as Tool;
    wakeOn(ctx); directedBy(ctx); // checked before the agent is added: a wrong command line does nothing
    // --count: several agents at once, <name>-1 to <name>-<count>, each in the background; one page allows them all.
    const count = ctx.args.count;
    if (count !== undefined && !ctx.args.background && ctx.args.on === undefined) throw new UsageError('konnect agent run --count starts several harnesses, which one terminal can\'t hold: add --background');
    let givens = [given];
    if (count !== undefined) {
      try { givens = Array.from({ length: count }, (_, i) => ({ ...given, name: checkLabel(`${given.name}-${i + 1}`) })); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); }
    }
    // What each runs under: the profile --profile names, which every one --count starts runs with, else the one kept for each.
    const configs = await configsFor(ctx, team, givens.map((g) => g.name));
    const configOf = (name: string) => configs.get(name) ?? configs.get(given.name) ?? null;
    for (const g of givens) saidHere(ctx, configOf(g.name)?.profile); // checked before anything is added
    // --on: on another machine of yours that is hosting, in the background there. Nothing after the harness is sent:
    // a profile travels as its name, that machine reads the profile itself, and the agent runs there at ask.
    if (ctx.args.on !== undefined) {
      if (extra.length) throw new UsageError(`konnect agent run --on sends no arguments for the harness (${printable(extra.join(' '))}): what an agent may do on another machine is set on that machine. Leave them out`);
      await keepProfile(ctx, team, givens.map((g) => g.name), true);
      return runOn(ctx, team, givens, tool, saidHere(ctx, configOf(given.name)?.profile), mine, `agent run --on ${ctx.args.on}${count !== undefined ? ` --count ${count}` : ''} ${given.name} ${tool}`,
        { ...(ctx.args.profile ? { profile: ctx.args.profile } : {}) });
    }
    // The level each is held to here: its profile's, else ask; ask when a machine that hosts started this (ASKED).
    const runsOf = (name: string): Runs => levelFor({ tool, profile: configOf(name)?.profile, elsewhere: askedElsewhere(ctx) });
    const kind = ctx.args.background ? await multiplexer(ctx) : undefined;
    if (ctx.args.background) {
      if (!kind) throw new Error('konnect agent run --background keeps the harness in tmux or screen, and neither is installed here: install tmux, or run it without --background');
      for (const g of givens) {
        if (await sessionOf(ctx, kind, team, g.name)) throw new Refused(`your agent ${g.name} is running in the background here already: look in with konnect agent attach ${g.name}, or stop it with konnect agent stop ${g.name}`);
      }
    }
    const r = await ready(ctx, team, givens, `agent run${ctx.args.background ? ' --background' : ''}${count !== undefined ? ` --count ${count}` : ''} ${given.name} ${tool}`);
    const kept = await keepProfile(ctx, team, r.agents.map((a) => a.name));
    const said: string[] = [];
    const started: { agent: string; session: string; permissions?: Level }[] = [];
    for (const a of r.agents) {
      const name = a.name;
      const config = configOf(name);
      const here = saidHere(ctx, config?.profile);
      if (kind) {
        // In the background: in a terminal of its own that outlives this one, to look in on and to stop.
        try {
          const s = await startInBackground(ctx, kind, { team, owner: r.owner, name, tool, extra, said: here, config, ...(kept ? {} : { entryProfile: config?.profile?.name }) });
          if (s.dropped) said.push(`Took ${serverName(name)} out of ${printable(s.dropped)}, where an earlier konnect wrote it: Claude Code is given it on its command line now.`);
          started.push({ agent: `${r.owner}/${name}`, session: s.session, ...(s.runs.level ? { permissions: s.runs.level } : {}) });
        } catch (e) {
          // Those started before one that fails keep running: said, so none is left running unknown.
          if (started.length && e instanceof Error) e.message += ` ${started.map((s) => s.agent.slice(s.agent.indexOf('/') + 1)).join(', ')} ${started.length === 1 ? 'is' : 'are'} running in the background: konnect agent stop <name> ends one.`;
          throw e;
        }
        continue;
      }
      const profile = config?.profile?.name;
      const runs = runsOf(name);
      const entry = entryFor(ctx, team, name, here, kept ? undefined : profile, { harness: tool, ...(runs.level ? { level: runs.level } : {}) });
      const server = serverName(name);
      const prompt = systemPrompt({ team, name, owner: r.owner, actFor: here.actFor, directedBy: here.directedBy, wakeOn: here.wakeOn, own: here.systemPrompt, ...(config ? { config } : {}) });
      // What its system prompt was made from, kept beside its login: what a later change is told from.
      if (config) keepConfig(configFile(agentFile(team, name, ctx.env)), config);
      // OpenCode 2 is started on a server of the agent's own (opencode2.ts); 1 as it always was.
      const openCode = tool === 'opencode' ? await openCodeVersion(ctx) : undefined;
      const two = openCode !== undefined && openCode >= 2;
      if (two) { try { checkOwnServer(extra); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); } }
      const start = profileStart(ctx, team, name, tool, config?.profile, prompt);
      said.push(...start.said);
      let run;
      try { run = toolCommand(tool, server, entry, extra, prompt, harnessFile(team, name, ctx.env), runs.level, askHook(team, name, ctx.env), openCode, { ...start.more, read: versionsRead(config) }); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); }
      const dropped = tool === 'claude' ? dropOldEntry(ctx.cwd, server, name) : undefined;
      if (dropped) said.push(`Took ${server} out of ${printable(dropped)}, where an earlier konnect wrote it: Claude Code is given it on its command line now.`);
      ctx.err([
        `Your agent @${printable(r.owner)}/${name} is ${a.made ? 'added to' : 'in'} team ${team}${profile ? `, and runs with your profile ${profile}` : ''}.`,
        ...levelWords(runs, tool, extra, { profile }),
        ...guidanceLines(team, config),
        ...said,
        ...(tool === 'codex' ? [!codexStartsBare(extra)
          ? 'Codex 0.149 or later is woken by messages once the agent has used one of its konnect tools; an earlier Codex receives at the start of each turn.'
          : 'Codex starts with a first turn that receives what waits. From then on messages wake it (Codex 0.149 or later; an earlier one receives at the start of each turn).'] : []),
      ].join('\n'));
      // OpenCode is woken from here: it is started on a port of its own, and konnect stays beside it,
      // submitting the notice of new messages as a prompt.
      let stopWaking: (() => Promise<void>) | undefined;
      if (two) {
        // OpenCode 2: its server first, with konnect's configuration and the session the agent runs in; then
        // the terminal app, joined to both. konnect gives notices through the server, and follows what the session is doing.
        const { session, rest } = theirSession(run.args);
        const port = await (ctx.io.port ?? freePort)();
        let served;
        try {
          served = await (ctx.io.serveOpenCode ?? serveOpenCode)({ cwd: ctx.cwd, env: ctx.env, config: { ...run.env, ...entry.env }, port, ...(session ? { session } : {}) });
        } catch (e) { throw new Error(`konnect couldn't start OpenCode's server for ${name}, so nothing was started: ${(e as Error)?.message ?? e}`); }
        const joined = served.terminal(rest);
        run = { ...run, args: joined.args, env: { ...run.env, ...joined.env } };
        let idleAt: number | undefined = Date.now();
        const unwatch = (ctx.io.watchOpenCode ?? watchSession)({ ...served, path: servedFile(agentFile(team, name, ctx.env), name), idleFrom: (at) => { idleAt = at; } });
        const waking = await (ctx.io.wakeOpenCode ?? wakeOpenCode)({ team, url: ctx.url, file: agentFile(team, name, ctx.env), label: name, owner: r.owner, port, wakeOn: here.wakeOn.join(',') || undefined, ...(profile && !kept ? { profile } : {}), give: (text) => giveNotice(served, text), idleSince: () => idleAt })
          .catch((e: unknown) => { ctx.err(`konnect can't wake ${name} in OpenCode (${(e as Error)?.message ?? e}): it receives at the start of each turn`); return undefined; });
        // When the terminal app ends, so does the server konnect started. The session stays in OpenCode's own history.
        stopWaking = async () => { await waking?.(); unwatch(); await served.stop(); };
      } else if (tool === 'opencode') {
        const settled = await withPort(run.args, ctx.io.port ?? freePort);
        run = { ...run, args: settled.args };
        // Nothing is written to the terminal from here on: it is OpenCode's.
        stopWaking = await (ctx.io.wakeOpenCode ?? wakeOpenCode)({ team, url: ctx.url, file: agentFile(team, name, ctx.env), label: name, owner: r.owner, port: settled.port, wakeOn: here.wakeOn.join(',') || undefined, ...(profile && !kept ? { profile } : {}) })
          .catch((e: unknown) => { ctx.err(`konnect can't wake ${name} in OpenCode (${(e as Error)?.message ?? e}): it receives at the start of each turn`); return undefined; });
      }
      // konnect commands run inside the harness act as the agent, never as the person; the hook that wakes it reads the same.
      let code: number;
      try { code = await (ctx.io.start ?? ((c, dir) => startTool(c, dir, ctx.env)))({ ...run, env: { ...run.env, ...entry.env } }, ctx.cwd); } finally { await stopWaking?.(); }
      if (code === -1) throw new Error(`${tool} isn't installed here (no ${tool} on PATH). Install ${INSTALL[tool]}, then run this again. To start it yourself: ${shellLine([run.cmd, ...run.args])}`);
      process.exitCode = code;
      return;
    }
    const first = r.agents[0].name;
    const ran = r.agents.map((a) => [a.name, configOf(a.name)?.profile ?? null] as const);
    const leave = kind === 'tmux' ? 'Ctrl-b d' : 'Ctrl-a d';
    ctx.print(count === undefined ? { team, agent: started[0].agent, harness: tool, session: started[0].session, in: kind, ...(started[0].permissions ? { permissions: started[0].permissions } : {}) } : { team, harness: tool, in: kind, agents: started }, () => [
      count === undefined
        ? `Your agent @${printable(r.owner)}/${first} is ${r.agents[0].made ? 'added to' : 'in'} team ${team}, and ${tool} is running as it in the background (${kind} session ${started[0].session}).`
        : `Your agents ${r.agents.map((a) => `@${printable(r.owner)}/${a.name}`).join(', ')} are in team ${team}, and ${tool} is running as each in the background (${kind} sessions ${started[0].session} to ${started.at(-1)!.session}).`,
      ...said.map((l) => l.replace(': Claude Code is given it on its command line now.', '.')),
      ...(new Set(ran.map(([, p]) => p?.name)).size === 1
        ? (ran[0][1] ? [`${count === undefined ? 'It runs' : 'Each runs'} with your profile ${ran[0][1].name}.`] : [])
        : ran.map(([n, p]) => (p ? `${n} runs with your profile ${p.name}.` : `${n} runs with no profile.`))),
      // The level, as each got it: said once when they all got the same.
      ...(() => {
        const each = ran.map(([n, p]) => [n, levelWords(runsOf(n), tool, extra, { profile: p?.name, several: count !== undefined })] as const);
        return new Set(each.map(([, l]) => l.join('\n'))).size === 1 ? each[0][1] : each.flatMap(([n, l]) => l.map((line) => `${n}: ${line.replace(/^Each runs/, 'It runs')}`));
      })(),
      // The team's guidance is the same for each.
      ...guidanceLines(team, configOf(first), count !== undefined),
      `  konnect agent attach ${first}     look in on it; ${leave} leaves it running`,
      `  konnect agent stop ${first}       end it`,
      ...(tool === 'claude' ? ['The first time in a folder, Claude Code asks whether to trust it: attach once and answer.'] : []),
    ].join('\n'));
    return;
  }

  if (verb === 'attach' || verb === 'stop') {
    const given = label(rest[0], `konnect agent ${verb} <name>: name the agent running in the background`);
    if (rest.length > 1) throw new UsageError(`konnect agent ${verb} <name>: unknown ${printable(rest.slice(1).join(' '))}`);
    if (ctx.args.on !== undefined) return stopOn(ctx, team, given, mine);
    const kind = await multiplexer(ctx);
    const session = kind ? await sessionOf(ctx, kind, team, given.name) : undefined;
    // Stopped by its person here: a machine that hosts doesn't start it again when it comes back, running now or not.
    const forgot = verb === 'stop' ? forgetEverywhere(team, given.name, ctx.env) : [];
    if ((!kind || !session) && forgot.length) {
      ctx.print({ team, agent: given.name, stopped: false, forgotten: forgot }, () => `Your agent ${given.name} isn't running in the background on this machine. This machine (${forgot.join(', ')}) no longer starts it again when it comes back.`);
      return;
    }
    if (!kind || !session) throw new Refused(`your agent ${given.name} isn't running in the background on this machine: konnect agent run --background ${given.name} <harness> starts it`);
    if (verb === 'stop') {
      const r = await endSession(ctx, kind, session);
      if (r.code !== 0) throw new Error(`${kind} couldn't end ${session}: ${r.out.trim() || `it exited with ${r.code}`}`);
      ctx.print({ team, agent: given.name, stopped: true }, () => `Stopped your agent ${given.name}'s harness here. It stays in team ${team}.`);
      return;
    }
    // The terminal is the harness's until it is left (tmux: Ctrl-b d; screen: Ctrl-a d).
    const attach = kind === 'tmux' ? { cmd: 'tmux', args: ['attach-session', '-t', `=${session}`], env: {} } : { cmd: 'screen', args: ['-r', await screenId(ctx, session) ?? session], env: {} };
    process.exitCode = await (ctx.io.start ?? ((c, dir) => startTool(c, dir, ctx.env)))(attach, ctx.cwd);
    return;
  }

  // remove
  const given = label(rest[0], 'konnect agent remove <name>: name one agent of yours');
  const name = given.name;
  if (rest.length > 1) throw new UsageError(`konnect agent remove <name>: unknown ${printable(rest.slice(1).join(' '))}`);
  const client = await ctx.open(team);
  let r;
  try {
    mine(given, client.me.actor);
    r = await client.removeAgent(name);
  } catch (e) {
    if (e instanceof NotYet) throw e;
    if (e instanceof Refused) throw new Refused(e.message.replace(/kolab (\S+)/g, 'team $1'));
    throw e;
  } finally { await client.close(); }
  // Its login is revoked: what konnect kept of it here goes too.
  await logout(ctx.url, { path: agentFileReady(team, name, ctx.env), forget: true }).catch(() => undefined);
  rmSync(configFile(agentFile(team, name, ctx.env)), { force: true });
  dropIfEmpty(agentFile(team, name, ctx.env));
  forgetEverywhere(team, name, ctx.env);
  ctx.print(r, () => `Removed your agent ${name} from team ${team}: ${r.ended} session${r.ended === 1 ? '' : 's'} ended.`);
}

