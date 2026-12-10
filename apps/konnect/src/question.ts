/**
 * A question an agent's harness asks its person, answered from elsewhere (cmd-ask.ts).
 *
 * When Claude Code asks leave to use a tool, konnect's hook seals the question (the tool, and what
 * it is to run with, cut short) with the key of the machine's pairing code (seal.ts) and leaves it
 * with the service. The person answers from a device paired with that machine, konnect's app or
 * `konnect agent answer`, and the answer is sealed the same way. So the service never reads what is
 * asked and can't answer it, and a copy of the person's login without the code can do neither.
 *
 * What each sealed text is bound to says which question it is: the team, the machine, the agent as
 * the service names it, and the question's own word (`ref`), which the asker chose. An answer
 * opens as the answer to that one question and nothing else. konnect's app writes the same bytes.
 */
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { seal, unseal } from './seal.js';

/** What a sealed question is: one question, from one agent, on one machine in one team. */
export const questionBound = (team: string, host: string, agent: string, ref: string) => `konnect question v1\n${team}\n${host}\n${agent}\n${ref}`;
/** What a sealed answer is: the answer to that question. */
export const questionAnswerBound = (team: string, host: string, agent: string, ref: string) => `konnect question answer v1\n${team}\n${host}\n${agent}\n${ref}`;

/** A question's own word: 32 lowercase hex, chosen by the asker. */
export const REF = /^[0-9a-f]{32}$/;
export const newRef = (): string => randomBytes(16).toString('hex');

/** The most of a tool's input that is asked about, in characters. */
export const MAX_QUESTION_INPUT = 2_000;
/** The longest sealed text the service keeps. */
export const MAX_QUESTION_SEALED = 8_000;
/** How long the hook waits for an answer before it leaves the question to the harness's own prompt. */
export const ASK_WAIT_MS = 10 * 60_000;
/** How far two machines' clocks may differ and an answer still be taken as given after its question. */
export const CLOCK_SLACK_MS = 2 * 60_000;

export const DECISIONS = ['allow', 'deny', 'always'] as const;
export type Decision = typeof DECISIONS[number];

/** What a question says, between the two konnects. */
export interface QuestionBody {
  v: 1; ref: string;
  /** The tool the harness asks leave for. */
  tool: string;
  /** What it is to run with, as text: its first MAX_QUESTION_INPUT characters at most. */
  input: string;
  /** How many characters of it are not carried; absent when all of it is. */
  cut?: number;
  cwd?: string;
  /** What "always" would allow for the rest of the session, in plain words; absent when it isn't offered. */
  always?: string;
  at: string;
}
export interface AnswerBody { v: 1; ref: string; decision: Decision; at: string }

/** A rule konnect adds to the harness's session when the person answers "always". */
export interface Rule { toolName: string; ruleContent: string; says: string }

/**
 * Which tool call a hook is about: the tool and what it is run with, as a hash, so nothing of the
 * input is kept. Claude Code gives its PermissionRequest no id for the call, so this is what the
 * question and the call's end have in common (cmd-harness.ts).
 */
export const callOf = (tool: string, input: unknown): string => createHash('sha256').update(`${tool}\n${JSON.stringify(input ?? null)}`).digest('hex').slice(0, 32);

/** One value of a tool's input, as text. */
const valueText = (v: unknown): string => (typeof v === 'string' ? v : (() => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } })());

/**
 * A tool's input as the text that is asked about, whole: every key of it, never a chosen field
 * alone. A command comes first, as it is, and each other key after it on a line of its own
 * (`run_in_background: true`); any other tool's input is its JSON.
 */
function wholeInput(tool: string, input: unknown): string {
  if (typeof input === 'string') return input;
  const o = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
  if (tool === 'Bash' && o && typeof o.command === 'string') {
    return [o.command, ...Object.keys(o).filter((k) => k !== 'command').map((k) => `${k}: ${valueText(o[k])}`)].join('\n');
  }
  try { return JSON.stringify(input ?? null, null, 1); } catch { return ''; }
}

/**
 * A tool's input as the text that is asked about: its first MAX_QUESTION_INPUT characters, and how
 * many more there are (`cut`). Never cut without the count: an answer from elsewhere allows nothing
 * its person wasn't shown (cmd-ask.ts).
 */
export function inputText(tool: string, input: unknown): { text: string; cut: number } {
  const chars = [...wholeInput(tool, input)];
  return chars.length > MAX_QUESTION_INPUT ? { text: chars.slice(0, MAX_QUESTION_INPUT).join(''), cut: chars.length - MAX_QUESTION_INPUT } : { text: chars.join(''), cut: 0 };
}

/** Where a rule is chosen: the folder the command runs in, and folders no rule reads from (konnect's own files, the person's keys). */
export interface RuleFor { cwd?: string; guarded?: string[] }

/** Programs that only read: "always" allows the one command asked about, as it is, again. */
const READS = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'pwd', 'which']);
/** A word that names what a rule never reads, wherever it is: konnect's files, keys, a .env file. */
const KEPT_OUT = /konnect|\.ssh|(^|[/=])\.env|\.aws|\.gnupg|\.netrc|\.npmrc|\.pem$|id_(rsa|ed25519|ecdsa|dsa)/i;

const within = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith('/') ? dir : `${dir}/`);

/** Whether a command's word names something under a guarded folder, as written or as the link it is leads. */
function guardedWord(word: string, at: RuleFor): boolean {
  if (KEPT_OUT.test(word)) return true;
  const dirs = [...(at.guarded ?? []), join(homedir(), '.ssh'), join(homedir(), '.config', 'konnect')];
  // A flag's value (--file=x) is a path as much as a word by itself is.
  for (const part of new Set([word, word.slice(word.indexOf('=') + 1)])) {
    if (!part || (part.startsWith('-') && part === word)) continue;
    // Without the folder it runs in, a path that isn't whole can't be told: no rule.
    if (!part.startsWith('/') && at.cwd === undefined) return true;
    const path = resolve(at.cwd ?? '/', part);
    let real = path;
    try { real = realpathSync(path); } catch { /* not there, or not a path */ }
    for (const d of dirs) {
      let dir = d;
      try { dir = realpathSync(d); } catch { /* not there */ }
      if (within(path, d) || within(real, dir) || within(path, dir) || within(d, path) || within(dir, real)) return true;
    }
  }
  return false;
}

/**
 * The rule "always" would add for a command: that exact command again, for a short list of
 * programs that only read (ls, cat, head, tail, wc, grep, pwd, which, and git status); undefined
 * for everything else. Never a rule for commands that begin some way, so a file read once is not
 * every file; never for a program that isn't on the list, with a flag or an assignment before it or
 * not; never for one that runs the repository's own code (npm, make, pytest, cargo, go), which an
 * agent that edits files could rewrite first; never for a command that names konnect's own files,
 * the person's keys or a .env file, or a folder that holds them. A command that holds more than
 * one, a substitution, a redirection, a variable, a quote or a second line is never offered a rule.
 */
function commandRule(command: string, at: RuleFor): Rule | undefined {
  // eslint-disable-next-line no-control-regex
  if (!command || command.length > 1_000 || command !== command.trim() || /[;&|`<>\n\r\u0000-\u001f\u007f\\$'"(){}!#~*?[\]]/.test(command)) return undefined;
  const words = command.split(' ');
  // One space between words, so the rule is the command as Claude Code has it.
  if (words.some((w) => !w)) return undefined;
  const [first, second] = words;
  const args = first === 'git' && second === 'status' ? words.slice(2) : READS.has(first) ? words.slice(1) : undefined;
  if (!args || args.some((w) => guardedWord(w, at))) return undefined;
  // A rule that ends :* is one for commands that begin so, which this never is.
  if (command.endsWith(':*')) return undefined;
  return { toolName: 'Bash', ruleContent: command, says: `exactly this command again (${command}), for the rest of this session` };
}

/** A file's whole path that a rule can name as that file alone: from the root, as it is written, and a file that is there, not a folder or a link. */
function oneFile(path: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (!path.startsWith('/') || path.length > 1_000 || path.endsWith('/') || resolve(path) !== path || /[\\!*?[\]{}()\u0000-\u001f\u007f]/.test(path)) return false;
  if (path.split('/').slice(1).some((seg) => !seg || seg !== seg.trim() || seg === '.' || seg === '..')) return false;
  // The path as it is all the way down: no folder of it a link to somewhere else.
  try { return lstatSync(path).isFile() && realpathSync(path) === path; } catch { return false; }
}

/** A host that is a plain public name: no address, nothing of this machine's or its network's own. */
function publicHost(host: string): boolean {
  if (host.length > 253 || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return false;
  if (/(^|\.)(localtest\.me|lvh\.me|vcap\.me|nip\.io|sslip\.io|xip\.io|lacolhost\.com|localho\.st)$/.test(host)) return false;
  return !/(^|\.)(localhost|local|internal|lan|home|corp|intranet|test|invalid|example|onion|arpa)$/.test(host);
}

/** Claude Code's tools that change files, which one Edit rule covers. */
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * The rule "always" would add for a tool call, chosen by konnect, never from the harness's own
 * suggestions; undefined when none is narrow enough to offer, which is most of the time.
 *
 *   Bash       what commandRule lists, that exact command, and only when the input holds nothing but the
 *              command and its description.
 *   an edit    that one file, which is there already and is a file.
 *   Read       that one file.
 *   WebFetch   that one host, by a public name.
 *
 * No other tool has a rule that names what it is run with, so for none is "always" offered.
 */
export function alwaysRule(tool: string, input: unknown, at: RuleFor = {}): Rule | undefined {
  const o = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  if (tool === 'Bash') {
    // Anything else the call carries (run in the background, outside the sandbox) is not what a rule for the command says.
    if (typeof o.command !== 'string' || Object.keys(o).some((k) => k !== 'command' && k !== 'description' && o[k])) return undefined;
    return commandRule(o.command, at);
  }
  if (EDITS.has(tool) || tool === 'Read') {
    const path = typeof o.file_path === 'string' ? o.file_path : typeof o.notebook_path === 'string' ? o.notebook_path : '';
    if (!oneFile(path) || guardedWord(path, at)) return undefined;
    // Claude Code reads a rule's //path as one from the root of the file system.
    return tool === 'Read'
      ? { toolName: 'Read', ruleContent: `/${path}`, says: `reading ${path}, for the rest of this session` }
      : { toolName: 'Edit', ruleContent: `/${path}`, says: `changing ${path}, for the rest of this session` };
  }
  if (tool === 'WebFetch') {
    let host = '';
    try { const u = new URL(String(o.url)); if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) host = u.hostname.toLowerCase(); } catch { /* no URL */ }
    return publicHost(host) ? { toolName: 'WebFetch', ruleContent: `domain:${host}`, says: `fetching from ${host}, for the rest of this session` } : undefined;
  }
  return undefined;
}

/** The question a tool call asks, and its rule for "always" when one is offered: never for a question that doesn't carry all it asks about. The folder is carried whole. */
export function questionOf(ref: string, tool: string, input: unknown, cwd: string | undefined, now: number, guarded: string[] = []): { body: QuestionBody; rule?: Rule } {
  const { text: shown, cut } = inputText(tool, input);
  const rule = cut ? undefined : alwaysRule(tool, input, { ...(cwd ? { cwd } : {}), guarded });
  return {
    body: { v: 1, ref, tool, input: shown, ...(cut ? { cut } : {}), ...(cwd ? { cwd } : {}), ...(rule ? { always: rule.says } : {}), at: new Date(now).toISOString() },
    ...(rule ? { rule } : {}),
  };
}

/**
 * Seals a question. When the sealed text is longer than the service keeps, less of the input is
 * carried and `cut` counts what isn't: the body returned is the one that was sealed.
 * Only the input is ever cut: a question whose folder alone is too long to carry isn't asked.
 */
export function sealQuestion(key: Buffer, team: string, host: string, agent: string, body: QuestionBody): { sealed: string; body: QuestionBody } {
  let b = body;
  for (;;) {
    const sealed = seal(key, JSON.stringify(b), questionBound(team, host, agent, b.ref));
    if (sealed.length <= MAX_QUESTION_SEALED) return { sealed, body: b };
    const chars = [...b.input];
    if (!chars.length) throw new Error('the question is too long to ask');
    const keep = Math.floor(chars.length / 2);
    const { always: _, ...rest } = b;
    b = { ...rest, input: chars.slice(0, keep).join(''), cut: (b.cut ?? 0) + chars.length - keep };
  }
}

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** Opens a sealed question for one that is exactly a question's: throws when it isn't sealed with this key for this question, or holds anything else. */
export function openQuestion(key: Buffer, team: string, host: string, agent: string, ref: string, sealed: string): QuestionBody {
  if (!REF.test(ref)) throw new Error('that isn\'t a question');
  const b = JSON.parse(unseal(key, sealed, questionBound(team, host, agent, ref))) as Record<string, unknown>;
  if (!b || typeof b !== 'object' || b.v !== 1 || b.ref !== ref || !text(b.tool, 200) || !text(b.input, 4 * MAX_QUESTION_INPUT) || !text(b.at, 40) || Number.isNaN(Date.parse(b.at))
    || (b.cwd !== undefined && !text(b.cwd, MAX_QUESTION_SEALED)) || (b.always !== undefined && !text(b.always, 2_000))
    || (b.cut !== undefined && !(Number.isSafeInteger(b.cut) && (b.cut as number) > 0))) throw new Error('that isn\'t a question');
  return { v: 1, ref, tool: b.tool, input: b.input, ...(b.cut !== undefined ? { cut: b.cut as number } : {}), ...(b.cwd !== undefined ? { cwd: b.cwd } : {}), ...(b.always !== undefined && b.cut === undefined ? { always: b.always } : {}), at: b.at };
}

/** Seals the person's answer to a question. */
export function sealAnswer(key: Buffer, team: string, host: string, agent: string, ref: string, decision: Decision, now: number): string {
  const body: AnswerBody = { v: 1, ref, decision, at: new Date(now).toISOString() };
  return seal(key, JSON.stringify(body), questionAnswerBound(team, host, agent, ref));
}

/**
 * The decision a sealed answer gives the question asked at `askedAt`, or undefined: anything that
 * isn't sealed with this machine's key as the answer to this question, from this agent, on this
 * machine, in this team, or that says another question's word, a decision konnect doesn't know, or
 * a time before the question or ahead of now, is no answer.
 */
export function readAnswer(key: Buffer, team: string, host: string, agent: string, ref: string, sealed: unknown, askedAt: number, now: number): Decision | undefined {
  try {
    if (typeof sealed !== 'string' || sealed.length > MAX_QUESTION_SEALED) return undefined;
    const b = JSON.parse(unseal(key, sealed, questionAnswerBound(team, host, agent, ref))) as Record<string, unknown>;
    if (!b || typeof b !== 'object' || Object.keys(b).some((k) => !['v', 'ref', 'decision', 'at'].includes(k))) return undefined;
    if (b.v !== 1 || b.ref !== ref || typeof b.at !== 'string' || !DECISIONS.includes(b.decision as Decision)) return undefined;
    const at = Date.parse(b.at);
    if (Number.isNaN(at) || at < askedAt - CLOCK_SLACK_MS || at > now + CLOCK_SLACK_MS) return undefined;
    return b.decision as Decision;
  } catch { return undefined; }
}

/** What the hook tells Claude Code (its PermissionRequest decision), for an answer; `always` with no rule to add is allow, once. */
export function hookDecision(decision: Decision, rule?: Rule): { hookSpecificOutput: { hookEventName: 'PermissionRequest'; decision: Record<string, unknown> } } {
  const d: Record<string, unknown> = decision === 'deny'
    ? { behavior: 'deny', message: 'Your owner answered no, from another device, through konnect. Do not try this again another way: ask them what to do instead.' }
    : decision === 'always' && rule
      ? { behavior: 'allow', updatedPermissions: [{ type: 'addRules', rules: [{ toolName: rule.toolName, ruleContent: rule.ruleContent }], behavior: 'allow', destination: 'session' }] }
      : { behavior: 'allow' };
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: d } };
}
