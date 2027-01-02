/**
 * What every command shares: how its input and output reach the person, which service and team it
 * works in, and whom it acts as.
 *
 * The installation is the first of: --url, KONNECT_URL, the one its logins are kept at (konnectUrl).
 * The team is the first of: --team, KONNECT_TEAM, the one team logged in to on this machine.
 * A command acts as the person, unless --agent or KONNECT_AGENT names an agent of theirs; then it
 * uses that agent's own login (its file, or KONNECT_CREDENTIALS).
 */
import { keptSignIns, safeUrl } from '@konjir/login';
import type { Args } from './args.js';
import { Refused, SignInError, TeamClient, type As } from './client.js';
import { NoTerminal, UsageError } from './errors.js';
import type { McpOptions } from './mcp.js';
import { TEAM, printable } from './names.js';
import { EXAMPLE_URL, agentFile, allTeams, checkTeam, checkUrl, teamFile, teamsAt, wellFormedUrl } from './teams.js';

/** How a command's input and output reach the person: for tests. */
export interface IO {
  cwd?: string;
  env?: Record<string, string | undefined>;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** Writes bytes to standard output as they are, for `konnect artifact get -o -`; by default, this process's. */
  write?: (bytes: Uint8Array) => void;
  /** Sends the person's browser to the login page; by default it is opened. */
  open?: (u: URL) => void | Promise<void>;
  /** The message, when `konnect send` is given none; by default, standard input. */
  stdin?: () => Promise<string>;
  /** The person's answer to `question`, typed at the terminal (`konnect channel delete`); by default asked on standard error and read from standard input, when it is a terminal. */
  answer?: (question: string) => Promise<string>;
  /** Serves `konnect mcp`; by default over this process's stdio. */
  serve?: (opts: McpOptions) => Promise<void>;
  /** Starts an agent's harness (claude, codex, opencode); by default in this terminal. -1: it isn't installed. */
  start?: (c: { cmd: string; args: string[]; env: Record<string, string> }, cwd: string) => Promise<number>;
  /** How this konnect runs, for the agent's MCP entry; by default this process. */
  self?: () => { command: string; args: string[]; keep?: { from: string; to: string } };
  /** Waits between looks for a message (`--wait`); by default a timer. */
  pause?: (ms: number) => Promise<void>;
  /** Whether a person is at a terminal, so a browser may be opened or a question asked (Codex's, of a folder's trust); by default, whether one is. */
  terminal?: boolean;
  /** The system this machine runs, for what an earlier `konnect host` left on it; by default this process's. */
  platform?: string;
  /** Runs a program and gives its exit status and what it printed; -1 when it isn't installed. By default it is run. */
  exec?: (cmd: string, args: string[], cwd: string) => Promise<{ code: number; out: string }>;
  /** Sends a signal to a process, or with a negative number to a group of them, and says whether any took it; signal 0 only asks. By default it is sent. */
  signal?: (pid: number, signal: NodeJS.Signals | 0) => boolean;
  /** Codex's own settings (codex-trust.ts): which folders it was told to trust; by default Codex is asked, started in `cwd`. */
  codexSettings?: (cwd: string) => import('./codex-trust.js').CodexSettings;
  /** A free port for OpenCode's own server, and what wakes OpenCode on it; by default a real port and konnect's own waker (opencode.ts). */
  port?: () => Promise<number>;
  wakeOpenCode?: (o: import('./opencode.js').OpenCodeWake) => Promise<() => Promise<void>>;
  /** OpenCode's major version on this machine, and how its 2.x server is started (opencode2.ts); by default `opencode --version` is run, and `opencode serve`. */
  openCodeVersion?: () => Promise<number | undefined>;
  serveOpenCode?: typeof import('./opencode2.js').serveOpenCode;
  /** How OpenCode 2's session is followed (opencode2.ts's watchSession); by default its server is asked. */
  watchOpenCode?: typeof import('./opencode2.js').watchSession;
  /** The newest konnect on npm, for `konnect doctor`; undefined when it can't be asked. By default npm's registry is asked. */
  latest?: () => Promise<string | undefined>;
  /** The version this konnect runs as, for `konnect update`; by default the published build's. */
  running?: string;
  /** How npm's registry is asked, for `konnect update`; by default it is fetched. */
  fetch?: import('./update.js').Fetch;
  /** Checks a release's provenance, for `konnect update`; by default against Sigstore's root (provenance.ts). */
  provenance?: typeof import('./provenance.js').checkStatement;
  /** Starts konnect apart from this process, with these words, for the look for a release; by default it is started. */
  background?: (words: string[]) => void;
  /** The time; by default the clock's. */
  now?: () => number;
  /** Told how to end `konnect wake` quietly, as a signal would; for tests. */
  waking?: (end: () => void) => void;
  /** Opens a file in the person's editor and gives its exit status, for `edit`; by default $VISUAL, else $EDITOR, else vi, in this terminal. */
  edit?: (file: string) => Promise<number>;
  /** What the harness gives `konnect wake` on standard input; by default, standard input. */
  hookInput?: () => Promise<string>;
  /** Given what a waiting `konnect wake` does at each look (its claim, its schedules), to call by hand in place of its interval; for tests. */
  looks?: (look: () => void) => void;
}

export type Env = Record<string, string | undefined>;

/**
 * An installation's address as konnect keeps it: http(s), no user name or password, no query or
 * fragment, `/mcp` for no path, and written as the URL reads back (host lowercased, and so on). An
 * address with no scheme is https, so `konnect.example.com` will do.
 */
export function normalUrl(given: string, from = 'KONNECT_URL'): string {
  const such = `give the installation's address, such as ${EXAMPLE_URL}`;
  let u: URL;
  const written = /^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `https://${given}`;
  try { u = new URL(written); } catch { throw new UsageError(`${from} isn't a URL: ${such}`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new UsageError(`${from} is ${u.protocol.replace(/:$/, '')}: ${such}`);
  if (u.username || u.password) throw new UsageError(`${from} holds a user name or password: give the address without them; konnect logs in in the browser`);
  if (u.search || u.hash || given.includes('?') || given.includes('#')) throw new UsageError(`${from} holds a query or a fragment: give the installation's address alone`);
  if (u.pathname === '/') u.pathname = '/mcp';
  const url = u.toString();
  if (!wellFormedUrl(url)) throw new UsageError(`${from} isn't a URL konnect can keep: ${such}`);
  return url;
}

/**
 * An installation's address as a person types it to --url: its host alone for https at `/mcp`
 * (konnect.example.com), its origin for http, and the whole URL for any other path.
 */
export function addressOf(url: string): string {
  const u = new URL(url);
  if (u.pathname !== '/mcp') return url;
  return u.protocol === 'https:' ? u.host : u.origin;
}

/**
 * No installation of konnect is known here: none was given, and no login is kept at one. konnect
 * names no installation of its own, so it says how to give one.
 */
export class SetupNeeded extends SignInError {}

/** What konnect says when it knows no installation to talk to. */
export const SETUP_NEEDED = `konnect isn't set up with an installation yet. Your team's konnect runs at an address of its own, such as ${EXAMPLE_URL}: log in there once with konnect login --url <address> (or konnect team create <name> --url <address> for a new team), and konnect remembers it with your login. Your team's owner can tell you the address. To run an installation of your own, see https://github.com/konjir/kolab/tree/main/deploy/aws`;

/** The installations a login to `team` is kept at, as the person, and as the agent `as` names when it acts as one. */
function keptFor(team: string, env: Env, as?: As): string[] {
  const files = [teamFile(team, env)];
  if (as?.kind === 'agent') files.push(env.KONNECT_CREDENTIALS || agentFile(team, as.label, env));
  return [...new Set(files.flatMap((f) => keptSignIns(f)))];
}

/**
 * The installation konnect talks to: the one given (--url, else KONNECT_URL); else the one a login
 * to the team named (--team, KONNECT_TEAM, or the team a command names) is kept at; else the one
 * installation this machine keeps logins at. With none, konnect isn't set up (SetupNeeded); with
 * several and nothing to choose by, the person says which. A machine logged in to the hosted service
 * before konnect named no installation keeps talking to it, wherever its logins were kept.
 */
export function konnectUrl(env: Env, o: { given?: string; team?: string; as?: As } = {}): string {
  if (o.given !== undefined) return checkUrl(normalUrl(o.given, '--url'), '--url');
  if (env.KONNECT_URL) return checkUrl(normalUrl(env.KONNECT_URL), 'KONNECT_URL');
  if (o.team !== undefined && TEAM.test(o.team)) {
    const urls = keptFor(o.team, env, o.as);
    if (urls.length === 1) return urls[0];
    if (urls.length > 1) throw new UsageError(`you're logged in to a team named ${o.team} at ${urls.length} installations (${urls.map(safeUrl).join(', ')}): say which with --url <address>`);
  }
  const teams = allTeams(env);
  const urls = [...new Set(teams.flatMap((t) => t.urls))];
  if (urls.length === 1) return urls[0];
  if (!urls.length) throw new SetupNeeded(SETUP_NEEDED);
  const where = urls.map((u) => `${teams.filter((t) => t.urls.includes(u)).map((t) => t.team).join(', ')} at ${safeUrl(u)}`).join('; ');
  throw new UsageError(`you're logged in at ${urls.length} installations of konnect (${where}): say which team with --team <name> or KONNECT_TEAM, or which installation with --url <address>`);
}

/**
 * The team a command works in: --team, else KONNECT_TEAM, else the one team konnect keeps a login
 * for at `url`. Said plainly what to do when none or several could be meant.
 */
export function chooseTeam(given: string | undefined, url: string, env: Env): string {
  // A name that can't be a team's is a wrong command line (2), as konnect login <name> says it is.
  const named = (t: string) => { try { return checkTeam(t); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); } };
  if (given !== undefined) return named(given);
  if (env.KONNECT_TEAM) return named(env.KONNECT_TEAM);
  const teams = teamsAt(url, env);
  if (teams.length === 1) return teams[0];
  if (!teams.length) {
    const elsewhere = allTeams(env).filter((t) => !t.urls.includes(url));
    const hint = elsewhere.length ? ` (you are logged in to ${elsewhere.map((t) => `${t.team} at ${t.urls.map(safeUrl).join(', ')}`).join('; ')}: name the team with --team to use it)` : '';
    throw new SignInError(`you aren't logged in to a team: run konnect login, or konnect team create <name>${hint}`);
  }
  throw new UsageError(`you're logged in to ${teams.length} teams (${teams.join(', ')}): say which with --team <name>, or set KONNECT_TEAM`);
}

/** The agent `--agent` or KONNECT_AGENT names, as `<name>` or `<owner>/<name>`; undefined for the person. */
export function actingAs(args: Args, env: Env): As {
  // --agent with nothing after it names no agent, and is never a way to act as the person.
  if (args.agent !== undefined && !args.agent.trim()) throw new UsageError('--agent needs an agent\'s name: leave it out to act as yourself');
  // Nor is KONNECT_AGENT set to nothing: unset is the person, and empty is a mistake or a way around.
  if (args.agent === undefined && env.KONNECT_AGENT !== undefined && !env.KONNECT_AGENT.trim()) throw new UsageError('KONNECT_AGENT is set to nothing: unset it to act as yourself, or set it to an agent\'s name');
  const given = args.agent ?? env.KONNECT_AGENT;
  if (!given) return { kind: 'person' };
  const slash = given.indexOf('/');
  const label = slash < 0 ? given : given.slice(slash + 1);
  const owner = slash < 0 ? undefined : given.slice(0, slash);
  if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(label) || (owner !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._@-]*$/.test(owner))) {
    throw new UsageError(`${printable(given)} isn't an agent: give its name, or <owner>/<name>`);
  }
  return { kind: 'agent', label, ...(owner ? { owner } : {}) };
}

/** One command's run. */
export class Ctx {
  readonly env: Env;
  readonly cwd: string;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly as: As;
  private chosenUrl?: string;

  constructor(readonly args: Args, readonly io: IO) {
    this.env = io.env ?? process.env;
    this.cwd = io.cwd ?? process.cwd();
    this.out = io.out ?? ((l: string) => console.log(l));
    this.err = io.err ?? ((l: string) => console.error(l));
    this.as = actingAs(args, this.env);
  }

  /**
   * The installation this command talks to, for the team it names (--team, KONNECT_TEAM), if any.
   * Asked for only by a command that talks to one, so help, version and update need no installation.
   */
  get url(): string { return this.chosenUrl ??= this.urlFor(this.args.team ?? this.env.KONNECT_TEAM); }

  /** The installation for `team`, a team a command names itself (konnect login <team>, and so on). */
  urlFor(team: string | undefined): string { return konnectUrl(this.env, { given: this.args.url, team, as: this.as }); }

  get json() { return this.args.json; }

  /** Writes bytes to standard output as they are, not as a line. */
  write(bytes: Uint8Array) { if (this.io.write) this.io.write(bytes); else process.stdout.write(bytes); }

  /** Whether standard output is a terminal, where bytes that aren't text would garble it; never so when a test reads it. */
  get stdoutIsTerminal(): boolean { return this.io.out === undefined && this.io.write === undefined && !!process.stdout.isTTY; }

  /** Prints `value` as JSON with --json, else the lines. */
  print(value: unknown, lines: () => string) { this.out(this.json ? JSON.stringify(value, null, 2) : lines()); }

  /** The team this command works in. */
  team(): string { return chooseTeam(this.args.team, this.url, this.env); }

  /** Refuses a command an agent has no tool for, when run as one. */
  personOnly(command: string) {
    if (this.as.kind === 'agent') {
      throw new Refused(`konnect ${command} is a person's to run, and this command line is acting as agent ${this.as.label} (${this.args.agent !== undefined ? '--agent' : 'KONNECT_AGENT'}): an agent can send, receive, watch, read history, search, list channels and the team, and hold leases`);
    }
  }

  /** The login file of whoever this command acts as. */
  file(team: string): string {
    if (this.as.kind === 'agent') return this.env.KONNECT_CREDENTIALS || agentFile(team, this.as.label, this.env);
    return teamFile(team, this.env);
  }

  /** A session in `team`, as whoever this command acts as. */
  open(team: string = this.team()): Promise<TeamClient> {
    return TeamClient.open(team, this.urlFor(team), this.file(team), this.as);
  }

  /** A session as the person, whoever the command line says to act as: for what only the person may ask. */
  openAsPerson(team: string = this.team()): Promise<TeamClient> {
    return TeamClient.open(team, this.urlFor(team), teamFile(team, this.env));
  }

  /** Refuses to open a browser where no person is at a terminal to see it. */
  needsTerminal(why: string) {
    // KONNECT_TERMINAL=1 says a person is there though no terminal is: konnect's own end-to-end check, which plays one.
    const terminal = this.io.terminal ?? (this.io.open !== undefined || this.env.KONNECT_TERMINAL === '1' || !!process.stdin.isTTY || !!process.stderr.isTTY);
    if (!terminal) throw new NoTerminal(`${why} opens the browser, and this isn't run from a terminal: run it yourself, once`);
  }

  pause(ms: number): Promise<void> {
    return this.io.pause ? this.io.pause(ms) : new Promise((r) => setTimeout(r, ms));
  }
}
