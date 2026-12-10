/**
 * How far an agent goes without asking, on this machine: the level it runs at, and the machine's
 * allowance, which caps a level that didn't come from someone typing it here.
 *
 *   konnect host allow [<level>]      the most this machine accepts from a profile or a request
 *
 * A level is `ask`, `edits`, `tools` or `all` (args.ts), each wider than the one before. It comes
 * from one of three places:
 *
 *   typed       `--permissions <level>` on `konnect agent run`, at this machine: used as given
 *   a request   `konnect agent run --on <machine> --permissions <level>`, from another machine
 *   a profile   the `permissions` of the profile the agent runs with
 *
 * A level from a request or a profile is capped by the allowance, which is `ask` until the person
 * raises it here, with `konnect host allow`, as themselves. Nothing else raises it: not a request,
 * not a profile, not the service, and not an agent (the command is refused to one). It is kept in
 * konnect's config folder (`allowance.json`, the person's alone), and anything there that isn't a
 * level reads as `ask`: any other key or shape, a file or a folder that is a link or that someone
 * else may write. What runs on this machine as the person can write that file, as it can write the
 * harness's own settings: the allowance bounds what arrives from elsewhere.
 *
 * `tools` is `edits` and the tools a profile names, in the harness's own allow rules. The rules
 * are only ever the profile's, read from the service by the machine the agent starts on; a request
 * carries none. So at `tools` whoever can write the profile chooses what runs unasked, and a rule
 * that names no bound (`*`, `Bash`, `Bash(*)`) would make `tools` the same as `all`: such a rule is
 * dropped, and said to be (boundedRules).
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEVELS, type Level } from './args.js';
import { printable } from './names.js';
import type { Tool } from './agents.js';
import type { Profile } from './config.js';
import { configDir } from './teams.js';

/** Where the machine's allowance is kept. */
export const allowanceFile = (env: Record<string, string | undefined> = process.env) => join(configDir(env), 'allowance.json');

/** The most this machine accepts from a profile or a request: `ask` until set, and whenever what is kept isn't a level konnect wrote, the person's alone. */
export function allowance(env: Record<string, string | undefined> = process.env): Level {
  const file = allowanceFile(env);
  try {
    // A folder that is a link, or that someone else owns or may write, holds nothing konnect trusts for this.
    if (!ownFolder(configDir(env))) return 'ask';
    const st = lstatSync(file);
    // A file someone else owns or may write, or a link to one, says nothing here.
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid()) || (st.mode & 0o022)) return 'ask';
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { level?: unknown } | null;
    // Exactly what konnect wrote: one key, a level. Anything beside it, and it isn't konnect's.
    if (!kept || typeof kept !== 'object' || Array.isArray(kept) || Object.keys(kept).length !== 1 || !Object.hasOwn(kept, 'level')) return 'ask';
    const level = kept.level;
    return typeof level === 'string' && Object.hasOwn(RANK, level) ? level as Level : 'ask';
  } catch { return 'ask'; }
}

/** A folder itself, no link to one, the person's own, which nobody else may write. */
function ownFolder(dir: string): boolean {
  try {
    const st = lstatSync(dir);
    return st.isDirectory() && !(process.getuid && st.uid !== process.getuid()) && !(st.mode & 0o022);
  } catch { return false; }
}

/** Keeps the machine's allowance. */
export function keepAllowance(level: Level, env: Record<string, string | undefined> = process.env) {
  const dir = configDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!ownFolder(dir)) throw new Error(`konnect keeps this machine's allowance in ${printable(dir)}, which must be a folder of your own that nobody else may write, and no link to one: it is not, so the allowance stays ask`);
  const file = allowanceFile(env);
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify({ level }), { mode: 0o600, flag: 'wx' });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

const RANK: Record<Level, number> = { ask: 0, edits: 1, tools: 2, all: 3 };
/** The narrower of two levels. */
export const narrower = (a: Level, b: Level): Level => (RANK[a] <= RANK[b] ? a : b);

/** What each level lets an agent do without asking. */
export const LEVEL_SAYS: Record<Level, string> = {
  ask: 'it asks before it changes anything, but for what its harness\'s own settings already allow',
  edits: 'it edits files in its folder without asking',
  tools: 'it edits files in its folder and uses the tools its profile names without asking',
  all: 'it asks nothing, and does whatever its harness can',
};

/** The levels konnect can hold each harness to. OpenCode: none yet (its own configuration says what it does unasked). Codex: no named tools. */
const CAN: Record<Tool, readonly Level[]> = { claude: LEVELS, codex: ['ask', 'edits', 'all'], opencode: [] };

/** The most rules, and the longest, a profile's `tools` names: what the service keeps. */
const MAX_RULES = 50, MAX_RULE = 200;

/** Tools that only read or write files: a rule for one is bounded by any path that isn't everything. A rule for any other tool (one that runs commands or reaches the network, or one konnect doesn't know) must open with words of its own. */
const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'Glob', 'Grep', 'LS', 'NotebookEdit', 'NotebookRead']);

/**
 * Whether an allow rule names a bound: a tool and, in parentheses, what of it, such as
 * `Bash(npm test:*)` or `Read(docs/**)`. Not `*`, not a tool alone (`Bash`, `WebFetch`,
 * `mcp__files`), not a tool with everything in its parentheses (`Bash(*)`, `Bash(:*)`,
 * `Read(/**)`), and, for a tool that isn't a file tool, nothing that opens with a wildcard
 * (`Bash(*test)` is any command that ends in test).
 */
export function bounded(rule: string): boolean {
  const m = /^([A-Za-z][A-Za-z0-9_-]*)\((.*)\)$/s.exec(rule.trim());
  if (!m) return false;
  const what = m[2].trim().replace(/^domain:/, '').trim();
  // Nothing but wildcards and what joins them: everything.
  if (!/[^\s*?:/.~\\]/.test(what)) return false;
  return FILE_TOOLS.has(m[1]) || !/^[*?:]/.test(what);
}

/** A profile's `tools` rules, sorted: those konnect passes to the harness, and those it drops because they name no bound, or aren't a rule the service would keep. */
export function boundedRules(p: Profile | null | undefined): { rules: string[]; dropped: string[] } {
  if (p?.permissions?.level !== 'tools' || !Array.isArray(p.permissions.allow)) return { rules: [], dropped: [] };
  const rules: string[] = [], dropped: string[] = [];
  for (const r of p.permissions.allow.slice(0, MAX_RULES) as unknown[]) {
    // eslint-disable-next-line no-control-regex
    const ok = typeof r === 'string' && r.trim().length > 0 && r.length <= MAX_RULE && !/[\u0000-\u001f\u007f]/.test(r);
    if (ok && bounded(r)) { if (!rules.includes(r)) rules.push(r); } else if (typeof r === 'string' && r.trim()) { const shown = printable(r).replace(/\n/g, '?').slice(0, 60); if (!dropped.includes(shown)) dropped.push(shown); }
  }
  return { rules, dropped };
}

/** The allow rules of a profile whose level is `tools` that konnect passes on: each a line of its own, as the harness writes its rules, and each naming a bound. Undefined when it names none. */
export function toolRules(p: Profile | null | undefined): string[] | undefined {
  const { rules } = boundedRules(p);
  return rules.length ? rules : undefined;
}

/** The level an agent runs at, and how it came to be that. */
export interface Runs {
  /** The level its harness is held to; undefined when konnect sets none, and the harness runs as it is set up on this machine. */
  level?: Level;
  /** With `tools`: the profile's allow rules. */
  allow?: string[];
  /** The profile's rules that were not passed on, as they name no bound: said whenever its `tools` was what was asked. */
  dropped?: string[];
  /** Where the level came from. */
  from?: 'typed' | 'request' | 'profile';
  /** What was asked for, when the machine's allowance made it less. */
  asked?: Level;
  /** The allowance that capped it. */
  allowed?: Level;
  /** What the profile asks for, when the harness can't be held to it and a narrower level it can was taken instead. */
  narrowed?: Level;
  /** What the profile asks for, when konnect can hold this harness to no level at all: nothing was set. */
  unset?: Level;
}

/**
 * The level an agent starts at. `typed` is `--permissions` at this machine, used as given;
 * `requested` is another machine's, and `profile` the profile's own, each capped by `allowed`, the
 * machine's allowance. A typed or requested level the harness can't be held to is refused by name
 * (levelArgs, in agents.ts, when the harness's command line is made), and so is `tools` with no
 * profile that names any. A profile's level is never a reason to start nothing: one the harness
 * can't be held to becomes the widest narrower one it can, and with none, nothing is set and that
 * is said. No path gives more than was asked, or than the allowance when it applies.
 */
export function levelFor(o: { tool: Tool; typed?: Level; requested?: Level; profile?: Profile | null; allowed: Level }): Runs {
  const { rules: bound, dropped: unbound } = boundedRules(o.profile);
  const rules = bound.length ? bound : undefined;
  const dropped = unbound.length ? { dropped: unbound } : {};
  const noRules = (flag: string) => new Error(unbound.length
    ? `${flag} tools allows the tools a profile names, and profile ${o.profile?.name} names none with a bound (${unbound.slice(0, 5).join(', ')}): each rule names a tool and, in parentheses, what of it, such as Bash(npm test:*)`
    : `${flag} tools allows the tools a profile names, and ${o.profile ? `profile ${o.profile.name} names none` : 'this agent runs with no profile'}: konnect profile set <name> --permissions tools --allow <rule> names them`);
  if (o.typed !== undefined) {
    if (o.typed === 'tools' && !rules) throw noRules('--permissions');
    return { level: o.typed, from: 'typed', ...(o.typed === 'tools' ? { allow: rules, ...dropped } : {}) };
  }
  const asked = o.requested ?? o.profile?.permissions?.level;
  if (asked === undefined || !Object.hasOwn(RANK, asked)) return {};
  const from = o.requested !== undefined ? 'request' as const : 'profile' as const;
  if (from === 'request' && asked === 'tools' && !rules) throw noRules('--permissions');
  let level = narrower(asked, o.allowed);
  // `tools` with no rules to name them (a profile that asks for all, on a machine that allows tools) is edits.
  const none = level === 'tools' && !rules;
  if (none) level = 'edits';
  // Said when the profile's tools would have run here: its rules that were dropped, and that it runs at edits when none was left.
  const said = asked === 'tools' && RANK[o.allowed] >= RANK.tools ? dropped : {};
  const capped = RANK[level] < RANK[asked] && !(none && asked === 'tools' && RANK[o.allowed] >= RANK.tools) ? { asked, allowed: o.allowed } : {};
  if (from === 'profile' && !CAN[o.tool].includes(level)) {
    const can = [...CAN[o.tool]].filter((l) => RANK[l] < RANK[level]).sort((a, b) => RANK[b] - RANK[a])[0];
    if (can === undefined) return { unset: asked };
    return { level: can, from, narrowed: level, ...capped };
  }
  return { level, from, ...(level === 'tools' ? { allow: rules } : {}), ...capped, ...said };
}

const HARNESS: Record<Tool, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

/**
 * What konnect says of the level where an agent starts: nothing for one typed here (the person
 * just chose it), and for one from a profile or a request, the level, and why it is less than was
 * asked. `where` names the machine when it isn't this one.
 */
export function levelLines(runs: Runs, o: { tool: Tool; profile?: string; several?: boolean; where?: string }): string[] {
  const it = o.several ? 'Each' : 'It';
  const whose = runs.from === 'request' ? 'the request' : `profile ${o.profile ?? ''}`.trim();
  const machine = o.where ?? 'this machine';
  const raise = (to: Level) => (o.where ? `konnect host allow ${to}, run on ${o.where}, raises it` : `konnect host allow ${to} raises it`);
  if (runs.unset !== undefined) return [`${whose[0].toUpperCase()}${whose.slice(1)}'s permissions (${runs.unset}) are not set for ${HARNESS[o.tool]}, which konnect can't hold to a level yet: it runs as it is set up ${o.where ? `on ${o.where}` : 'here'}.`];
  const dropped = runs.dropped?.length
    ? [`Not allowed, as ${runs.dropped.length === 1 ? 'it names' : 'they name'} no bound: ${runs.dropped.slice(0, 5).join(', ')}${runs.dropped.length > 5 ? ` and ${runs.dropped.length - 5} more` : ''}. A rule names a tool and, in parentheses, what of it, such as Bash(npm test:*).${runs.level === 'edits' && runs.asked === undefined && runs.narrowed === undefined ? ` None of ${whose}'s rules is left, so it runs at edits.` : ''}`]
    : [];
  if (runs.level === undefined) return [];
  if (runs.from === 'typed') return dropped;
  return [
    ...dropped,
    ...(runs.asked !== undefined ? [`${whose[0].toUpperCase()}${whose.slice(1)} asks for ${runs.asked}; ${machine} allows ${runs.allowed}: running at ${runs.level}. ${raise(runs.asked)}.`] : []),
    ...(runs.narrowed !== undefined ? [`${HARNESS[o.tool]} can't be held to ${runs.narrowed}, so it runs at ${runs.level}, which is less.`] : []),
    `${it} runs at ${runs.level}${runs.asked === undefined && !(runs.dropped?.length && runs.level === 'edits') ? `, as ${whose} says` : ''}: ${LEVEL_SAYS[runs.level]}.`,
  ];
}
