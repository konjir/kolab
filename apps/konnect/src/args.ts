/**
 * konnect's command line, read: its options, and the words that aren't options, in order.
 *
 * Options may go anywhere, except where what follows belongs to someone else:
 *   konnect send <to> <message…>             everything after <to> is the message, as written
 *   konnect agent run <name> <harness> …     everything after <name> is the harness and its arguments
 *   konnect lease run <name> <command> …     everything after <name> is the command to run while holding it
 *   konnect instructions set <text…>         everything from the first word of the text is the instructions, as written
 *   konnect search <words…>                  a word that starts with a dash and is no option of konnect's (-word) is a word
 *   konnect find <words…>                    the same
 * `--` ends konnect's options wherever it stands.
 */
import { UsageError } from './errors.js';

/** Whose messages an agent carries out (`--act-for`). */
export type ActFor = 'nobody' | 'me' | 'team';
export const ACT_FOR: readonly ActFor[] = ['nobody', 'me', 'team'];
/** What an agent does without asking, a profile's `--permissions`: nothing that changes anything, also edits in its folder, or everything. */
export type Level = 'ask' | 'edits' | 'all';
export const LEVELS: readonly Level[] = ['ask', 'edits', 'all'];

export interface Args {
  words: string[];
  json: boolean; help: boolean; version: boolean;
  team?: string; agent?: string;
  /** --url: the installation to talk to (else KONNECT_URL, else the one logins are kept at). */
  url?: string;
  /** -n, --limit: receive, history, search. */
  limit?: number;
  /** --in: search, in one conversation: '#channel' or @member; find, whose come first. */
  in?: string;
  /** --kinds: find, only these kinds, by commas: channel,artifact,upload. */
  kinds?: string;
  /** --wait, in milliseconds: receive, lease claim, lease run. */
  wait?: number;
  /** --for, in milliseconds: lease claim, lease run. */
  for?: number;
  /** --wake-on, --act-for: profile set. --system-prompt: mcp, in an entry an earlier konnect wrote. */
  wakeOn: string[]; actFor?: ActFor; systemPrompt?: string;
  /** --directed-by, once for each: agents of yours whose messages the agent also carries out. */
  directedBy?: string[];
  /** --permissions: profile set. */
  permissions?: Level;
  /** --profile: agent add, agent run (the profile the agent runs with), and memory (whose memory). */
  profile?: string;
  /** profile set: --purpose, --instructions or --instructions-file (- for standard input), --clear once for each setting. */
  purpose?: string; reminder?: string; instructions?: string; instructionsFile?: string; clear?: string[];
  /** --here: instructions, profile and memory, in your layer for the team the command uses, not the base. */
  here?: boolean;
  /** profile schedule set: --cron (with --tz) or --every (with --while-idle), and --words. */
  cron?: string; tz?: string; every?: string; whileIdle?: boolean; scheduleWords?: string;
  /** profile mcp set: --url (with --header, each 'Name: value') or --command (with --arg and --env, each NAME=value), and --unasked. */
  mcpUrl?: string; headers?: string[]; command?: string; mcpArgs?: string[]; env?: string[]; unasked?: boolean;
  /** profile set: --model <harness>=<name>, once for each harness. */
  models?: string[];
  /** instructions copy, profile copy: --from <team>, the team to copy from. */
  from?: string;
  /** --background, --count: agent run. */
  background: boolean; count?: number;
  /** --trust-folder, with --background: Codex may trust this folder, said beforehand where nobody is there to be asked. */
  trustFolder?: boolean;
  /** --yes: team delete, which can't be undone. */
  yes: boolean;
  /** artifact publish: --to, --title, --kind, --language, --edit; publish and update: -m (--message). */
  to?: string; title?: string; kind?: string; language?: string; edit?: 'maker' | 'members'; message?: string;
  /** artifact get, link: --version <n> (anywhere else, --version is konnect's own); get: -o (--output), a file or - for standard output. */
  artifactVersion?: number; output?: string;
  /** artifact list: --made-by. */
  madeBy?: string;
  /** pin: --label (a few words; '' for none). */
  label?: string;
  /** Plumbing: konnect logout --forget. */
  forget: boolean;
  /** Names from 0.1.0, still read (aliases in konnect.ts). */
  history?: true; list?: true; withdraw?: string; noStart?: true; listen?: string; reply?: string;
}

/** `30s`, `5m`, `1h` as milliseconds. */
export function duration(given: string, option = '--wait'): number {
  const m = /^(\d+(?:\.\d+)?)(s|m|h)$/.exec(given);
  if (!m) throw new UsageError(`${option} takes a number and a unit, such as 30s, 5m or 1h (${given} isn't one)`);
  return Math.round(Number(m[1]) * { s: 1_000, m: 60_000, h: 3_600_000 }[m[2] as 's' | 'm' | 'h']);
}

/** konnect's own options, as written. */
const OPTIONS = new Set(['--reminder', '--trust-folder', '--json', '--help', '-h', '--version', '-V', '--team', '--agent', '--url', '--limit', '-n', '--in', '--kinds', '--wait', '--for', '--wake-on', '--directed-by', '--act-for', '--permissions', '--profile', '--here', '--purpose', '--instructions', '--instructions-file', '--allow', '--clear', '--cron', '--tz', '--every', '--while-idle', '--words', '--system-prompt', '--header', '--command', '--arg', '--env', '--unasked', '--model', '--from', '--background', '--count', '--yes', '--forget', '--to', '--title', '--kind', '--language', '--edit', '--message', '-m', '--output', '-o', '--made-by', '--label', '--history', '--list', '--no-start', '--withdraw', '--listen', '--reply']);

export function parseArgs(argv: string[]): Args {
  const a: Args = { words: [], json: false, help: false, version: false, wakeOn: [], background: false, yes: false, forget: false };
  const value = (i: number, what: string) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new UsageError(`${argv[i]} needs ${what}`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const w = argv[i];
    if (w === '--') { a.words.push(...argv.slice(i + 1)); break; }
    // The message, or the harness's own command line: taken as written from its first word.
    // A person's instructions are their own words, taken as written from their first word. Before it konnect's
    // options are still its own (--json, --team, --help); instructions that start with a dash follow `--`.
    if (a.words[0] === 'instructions' && a.words[1] === 'set' && a.words.length >= 3) { a.words.push(...argv.slice(i)); break; }
    const theirs = (a.words[0] === 'send' && a.words.length >= 2) || ((a.words[0] === 'agent' || a.words[0] === 'lease') && a.words[1] === 'run' && a.words.length >= 3);
    if (theirs) {
      // An option of konnect's right after <to> or <name> is a slip, not a message or a harness: it would
      // be sent as words, or as the wrong person. `--` before it says it is meant.
      const first = a.words.length === (a.words[0] === 'send' ? 2 : 3);
      if (first && OPTIONS.has(w)) {
        throw new UsageError(a.words[0] === 'send'
          ? `konnect send: ${w} is an option of konnect's, and options go before <to>. To send it as words: konnect send ${a.words[1]} -- ${w} ...`
          : `konnect ${a.words[0]} run: ${w} is an option of konnect's, and options go before <name>: konnect ${a.words[0]} run ${w} ... ${a.words[2]} ${a.words[0] === 'agent' ? '<harness>' : '<command>'}`);
      }
      a.words.push(...argv.slice(i));
      break;
    }
    // A search's words: one that starts with a dash and is no option of konnect's leaves a word out of it (-word).
    if ((a.words[0] === 'search' || a.words[0] === 'find') && /^-[^-]/.test(w) && !OPTIONS.has(w)) { a.words.push(w); continue; }
    if (w === '--json') { a.json = true; continue; }
    if (w === '--help' || w === '-h') { a.help = true; continue; }
    // After `artifact`, --version names one of an artifact's versions; anywhere else it asks for konnect's own.
    if (w === '--version' && a.words[0] === 'artifact') {
      const v = value(i, 'a version\'s number');
      if (!/^[1-9]\d{0,8}$/.test(v)) throw new UsageError(`--version is an artifact's version, a whole number from 1 (${v} isn't one)`);
      a.artifactVersion = Number(v); i++; continue;
    }
    if (w === '--version' || w === '-V') { a.version = true; continue; }
    if (w === '--team') { a.team = value(i, 'a team\'s name'); i++; continue; }
    if (w === '--agent') { a.agent = value(i, 'an agent\'s name'); i++; continue; }
    // After `profile mcp`, --url is the server's; anywhere else it is konnect's service's.
    const mcp = a.words[0] === 'profile' && a.words[1] === 'mcp';
    if (w === '--url' && mcp) { a.mcpUrl = value(i, 'the MCP server\'s address, such as https://example.com/mcp'); i++; continue; }
    if (w === '--header') { (a.headers ??= []).push(value(i, 'a header, quoted, such as \'Authorization: Bearer ${GITHUB_TOKEN}\'')); i++; continue; }
    if (w === '--from') { a.from = value(i, 'the team to copy from'); i++; continue; }
    if (w === '--command') { a.command = value(i, 'the program that is the MCP server, such as npx'); i++; continue; }
    if (w === '--arg') {
      // One of the program's own arguments: it may start with dashes.
      if (argv[i + 1] === undefined) throw new UsageError('--arg needs the argument');
      (a.mcpArgs ??= []).push(argv[i + 1]); i++; continue;
    }
    if (w === '--env') { (a.env ??= []).push(value(i, 'a variable, as NAME=value or NAME=${OTHER}')); i++; continue; }
    if (w === '--unasked') { a.unasked = true; continue; }
    if (w === '--model') { (a.models ??= []).push(value(i, 'a harness and its model, such as claude=claude-sonnet-5-5')); i++; continue; }
    if (w === '--url') { a.url = value(i, 'an installation\'s address, such as https://konnect.example.com'); i++; continue; }
    if (w === '--limit' || w === '-n') {
      const n = Number(value(i, 'a number'));
      if (!Number.isInteger(n) || n < 1 || n > 200) throw new UsageError(`${w} is a whole number from 1 to 200`);
      a.limit = n; i++; continue;
    }
    if (w === '--in') { a.in = value(i, 'a channel or a member: \'#channel\' or @member'); i++; continue; }
    if (w === '--kinds') { a.kinds = value(i, 'kinds, by commas: channel,artifact,upload'); i++; continue; }
    if (w === '--wait') { a.wait = duration(value(i, 'how long to wait, such as 30s')); i++; continue; }
    if (w === '--for') { a.for = duration(value(i, 'how long to hold it, such as 15m'), '--for'); i++; continue; }
    if (w === '--wake-on') { a.wakeOn.push(value(i, 'a channel')); i++; continue; }
    if (w === '--directed-by') { (a.directedBy ??= []).push(value(i, 'an agent of yours')); i++; continue; }
    if (w === '--act-for') {
      const v = value(i, 'nobody, me or team');
      if (!ACT_FOR.includes(v as ActFor)) throw new UsageError(`--act-for is nobody, me or team (${v} isn't one)`);
      a.actFor = v as ActFor; i++; continue;
    }
    if (w === '--permissions') {
      const v = value(i, 'ask, edits or all');
      if (v === 'tools') throw new UsageError('--permissions tools is gone: the levels are ask, edits and all');
      if (!LEVELS.includes(v as Level)) throw new UsageError(`--permissions is ask, edits or all (${v} isn't one)`);
      a.permissions = v as Level; i++; continue;
    }
    if (w === '--profile') { a.profile = value(i, 'a profile\'s name'); i++; continue; }
    if (w === '--allow') throw new UsageError('--allow is gone: a profile\'s level is ask, edits or all, set with konnect profile set <name> --permissions <level>');
    if (w === '--clear') { (a.clear ??= []).push(value(i, 'what to clear: purpose, instructions, reminder, act-for, directed-by, wake-on or permissions')); i++; continue; }
    if (w === '--cron') { a.cron = value(i, 'a cron line of five fields, quoted, such as \'0 9 * * 1-5\''); i++; continue; }
    if (w === '--tz') { a.tz = value(i, 'a time zone, such as Europe/Berlin'); i++; continue; }
    if (w === '--every') { a.every = value(i, 'how often, such as 30m, 2h or 1d'); i++; continue; }
    if (w === '--while-idle') { a.whileIdle = true; continue; }
    if (w === '--here') { a.here = true; continue; }
    if (w === '--words') {
      // A person's own words: they may start with dashes.
      if (argv[i + 1] === undefined) throw new UsageError('--words needs the words: what the agent is to do when the schedule fires');
      a.scheduleWords = argv[i + 1]; i++; continue;
    }
    if (w === '--instructions-file') { if (argv[i + 1] === undefined) throw new UsageError('--instructions-file needs a file, or - for standard input'); a.instructionsFile = argv[i + 1]; i++; continue; }
    if (w === '--purpose' || w === '--instructions' || w === '--reminder') {
      // A person's own words: they may start with dashes.
      if (argv[i + 1] === undefined) throw new UsageError(`${w} needs the words`);
      if (w === '--purpose') a.purpose = argv[i + 1]; else if (w === '--reminder') a.reminder = argv[i + 1]; else a.instructions = argv[i + 1];
      i++; continue;
    }
    if (w === '--system-prompt') {
      // The one value that may start with dashes: it is the person's own words.
      if (argv[i + 1] === undefined) throw new UsageError('--system-prompt needs the words to add');
      a.systemPrompt = argv[i + 1]; i++; continue;
    }
    if (w === '--background') { a.background = true; continue; }
    if (w === '--trust-folder') { a.trustFolder = true; continue; }
    if (w === '--count') {
      const n = Number(value(i, 'how many agents'));
      if (!Number.isInteger(n) || n < 1 || n > 10) throw new UsageError('--count is a whole number from 1 to 10');
      a.count = n; i++; continue;
    }
    if (w === '--on') throw new UsageError('--on is gone, with konnect host: start the agent on the machine it runs on, with konnect agent run --background');
    if (w === '--yes') { a.yes = true; continue; }
    if (w === '--to') { a.to = value(i, 'where to post it: \'#channel\' or @member'); i++; continue; }
    if (w === '--kind') { a.kind = value(i, 'a kind: markdown, code, html, svg, mermaid, table, image, pdf or file'); i++; continue; }
    if (w === '--language') { a.language = value(i, 'a code artifact\'s language, such as ts or python'); i++; continue; }
    if (w === '--edit') {
      const v = value(i, 'maker or members');
      if (v !== 'maker' && v !== 'members') throw new UsageError(`--edit is maker or members (${v} isn't one)`);
      a.edit = v; i++; continue;
    }
    if (w === '--label') {
      // A person's own words: they may start with dashes, and '' clears a label.
      if (argv[i + 1] === undefined) throw new UsageError(`${w} needs the words`);
      a.label = argv[i + 1]; i++; continue;
    }
    if (w === '--made-by') { a.madeBy = value(i, 'a member, such as @ann or @ann/reviewer'); i++; continue; }
    if (w === '--output' || w === '-o') { if (argv[i + 1] === undefined) throw new UsageError(`${w} needs a file to save it to, or - for standard output`); a.output = argv[i + 1]; i++; continue; }
    if (w === '--title' || w === '--message' || w === '-m') {
      // A person's own words: they may start with dashes.
      if (argv[i + 1] === undefined) throw new UsageError(`${w} needs the words`);
      if (w === '--title') a.title = argv[i + 1]; else a.message = argv[i + 1];
      i++; continue;
    }
    if (w === '--forget') { a.forget = true; continue; }
    // 0.1.0's options.
    if (w === '--history') { a.history = true; continue; }
    if (w === '--list') { a.list = true; continue; }
    if (w === '--no-start') { a.noStart = true; continue; }
    if (w === '--withdraw') { a.withdraw = value(i, 'a GitHub username'); i++; continue; }
    if (w === '--listen') { a.listen = value(i, 'channels, as \'#a,#b\''); i++; continue; }
    if (w === '--reply') { a.reply = value(i, 'the id of the message it answers'); i++; continue; }
    if (/^-[A-Za-z-]/.test(w)) throw new UsageError(`konnect has no option ${w}: run konnect --help`);
    a.words.push(w);
  }
  return a;
}
