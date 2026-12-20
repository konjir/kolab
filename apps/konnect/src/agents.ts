/**
 * `konnect agent add|run`: an agent of the person's, in their team, with konnect's tools
 * (`konnect mcp`), started in the harness they use.
 *
 * 1. The agent is made if it is new, and logged in, by konnect's setup page, the same flow `team
 *    connect` uses (@konjir/login's setup: one page in the browser, scope
 *    `konjir team:<team> setup:<label>`, which mints the agent's own login).
 * 2. Its login is kept where `konnect mcp` reads it, `<config>/agents/<team>/<label>.json`.
 * 3. The MCP entry runs `konnect mcp` with the team and the agent in its environment, and no token.
 *    Nothing is written in the folder: Claude Code takes it on its command line (--mcp-config),
 *    Codex as `-c mcp_servers.…`, OpenCode in OPENCODE_CONFIG_CONTENT.
 * 4. The harness is started in this folder. Claude Code is also passed, in --settings, the hook that
 *    wakes its idle session when a message comes for the agent (cmd-wake.ts), the hooks that say
 *    when its turn waits for its person or has failed (cmd-harness.ts), leave to call the
 *    agent's own tools, and the agent's system prompt (--append-system-prompt). Codex is given
 *    the prompt as its developer instructions, with the person's own after it (codex-own.ts), and
 *    OpenCode in a file it reads as instructions. A harness given the prompt so, in a conversation
 *    it starts, is given what people wrote once: its `konnect mcp` is told (KONNECT_PROMPT=given,
 *    with the versions that prompt was made from), and serves konnect's own part and where the rest
 *    is. One asked to carry on a conversation it already has is not: it may hold that
 *    conversation's first prompt, so its `konnect mcp` serves the whole. Codex 0.149 or
 *    later is woken by `konnect mcp` itself, which queues a notice for its session with `codex queue`
 *    (mcp.ts), and an earlier Codex receives at the start of each turn. OpenCode is woken by the
 *    konnect that started it, from beside it: OpenCode 1 through its terminal app (opencode.ts),
 *    OpenCode 2 through a server konnect starts for the agent (opencode2.ts).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { ownDeveloperInstructions } from './codex-own.js';
import { keepSignIn, revokeIssued, setup } from '@konjir/login';
import { HARNESSES as KNOWN, namedIn, namesOf, type Harness, type ProfileMcp } from './mcp-check.js';
import type { Level } from './args.js';
import { printable } from './names.js';
import { agentFileReady, configDir } from './teams.js';
import { keepCopy } from './update.js';

/** The tools konnect starts an agent in: mcp-check.ts's list, the same as @konjir/types's, which the app and the service read. */
export type Tool = Harness;
export const HARNESSES: readonly Tool[] = KNOWN;

/** The scope of konnect's setup page for the agents `labels` in a team. */
export const agentSetupScope = (team: string, ...labels: string[]) => `konjir team:${team} ${labels.map((label) => `setup:${label}`).join(' ')}`;

/** The name the agent's MCP server goes by in its tool. */
export const serverName = (label: string) => `konnect-${label}`;

/** An agent's label: as konnect allows one. */
export function checkLabel(label: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(label)) throw new Error(`${printable(label)} isn't an agent's name: lowercase letters, digits and -, at most 24 characters, such as reviewer`);
  return label;
}

/** What a setup issued: the client the logins were issued to, what was discovered of the service, and each agent's login. */
export interface Issued {
  client: Parameters<typeof keepSignIn>[2]['client']; discovery?: Parameters<typeof keepSignIn>[2]['discovery'];
  agents: { label: string; agent: string; made: boolean; tokens: Parameters<typeof keepSignIn>[2]['tokens'] }[];
}

/**
 * Makes each agent that is new, and has each issued a login: one page of konnect's setup, in the
 * browser, where the person allows them all at once. Nothing is kept: the logins are returned, in
 * the order given, for whoever keeps them (setUpAgents here; a machine that hosts, for --on). When
 * the service issued any of them none, those it did issue are revoked, and this throws.
 */
export async function issueAgents(team: string, url: string, labels: string[], io: { open?: (u: URL) => void | Promise<void>; log: (l: string) => void }, again: string): Promise<Issued> {
  const named = labels.length === 1 ? `your agent ${labels[0]}` : `your agents ${labels.join(', ')}`;
  let done;
  try {
    done = await setup(url, {
      scope: agentSetupScope(team, ...labels), mint: true, clientName: 'konnect agent', open: io.open, log: io.log,
      opening: `Opening your browser to add ${named} to team ${team}. Check what the page names, then Allow.`,
      again,
    });
  } catch (e) {
    throw new Error(String((e as Error)?.message ?? e).replace(/run konjir connect again/g, again).replace(/konjir connect/g, 'konnect'));
  }
  const issued = labels.map((label) => done.agents.find((x) => x.label === label));
  const lacking = labels.filter((_, i) => !issued[i]?.tokens);
  if (lacking.length) {
    await revokeIssued(url, done.client, issued.flatMap((a) => (a?.tokens ? [a.tokens] : [])));
    throw new Error(`the service added ${lacking.join(', ')} but issued ${lacking.length === 1 ? 'it' : 'them'} no login, so none was kept: run the command again`);
  }
  return { client: done.client, ...(done.discovery ? { discovery: done.discovery } : {}), agents: issued.map((a) => ({ label: a!.label, agent: a!.agent, made: a!.made, tokens: a!.tokens! })) };
}

/**
 * Makes each agent that is new, and logs each in on this machine: each agent's own login is kept
 * in its file. Returns each one's stored name, in the order given. A login issued and not kept is
 * revoked, never left to lapse by itself: when keeping one fails, those not yet kept are revoked.
 */
export async function setUpAgents(team: string, url: string, labels: string[], io: { open?: (u: URL) => void | Promise<void>; log: (l: string) => void; env: Record<string, string | undefined> }, again = `run konnect agent add ${labels.join(' ')} again`): Promise<{ label: string; agent: string; made: boolean; file: string }[]> {
  const files = labels.map((label) => agentFileReady(team, label, io.env));
  const done = await issueAgents(team, url, labels, io, again);
  const out = [];
  for (const [i, label] of labels.entries()) {
    const a = done.agents[i];
    try {
      await keepSignIn(url, files[i], { client: done.client, tokens: a.tokens, ...(done.discovery ? { discovery: done.discovery } : {}) });
    } catch (e) {
      await revokeIssued(url, done.client, done.agents.slice(i).map((x) => x.tokens));
      throw new Error(`konnect couldn't keep ${label}'s login (${(e as Error)?.message ?? e})${i ? `; ${labels.slice(0, i).join(', ')} ${i === 1 ? 'is' : 'are'} added and logged in` : ''}: run the command again`);
    }
    out.push({ label, agent: a.agent, made: a.made, file: files[i] });
  }
  return out;
}

/** How this konnect runs, for an entry that starts `konnect mcp`. Tests give others. */
export interface Running { version?: string; execPath: string; script?: string; execArgv?: string[] }

// The published build (scripts/bundle.mjs) defines this as the package's version.
declare const KONNECT_VERSION: string | undefined;
const running = (): Running => ({ version: typeof KONNECT_VERSION === 'string' ? KONNECT_VERSION : undefined, execPath: process.execPath, script: process.argv[1], execArgv: process.execArgv });

/** A folder a package runner installs into for one run and clears by itself: npx's, pnpm's and yarn's dlx, bunx's. */
const RUN_ONCE = /^(_npx|dlx|dlx-.+|bunx-.+)$/;

/**
 * The command an entry runs `konnect mcp` with, as `konjir connect` resolved a published package:
 * the node running this konnect and its konnect.mjs where it is installed; when it runs from a
 * package runner's cache (npx), a copy konnect keeps in its config folder (`keep`), since the cache
 * is cleared under it, never `npx` in the project. From a checkout, the same node and flags (tsx's).
 */
export function konnectCommand(r: Running = running(), env: Record<string, string | undefined> = process.env): { command: string; args: string[]; keep?: { from: string; to: string } } {
  if (!r.script) return { command: r.execPath, args: [] };
  let real = r.script;
  try { real = realpathSync(r.script); } catch { /* as given */ }
  if (!r.version) return { command: r.execPath, args: [...(r.execArgv ?? []), real] };
  if (real.split(/[\\/]/).some((part) => RUN_ONCE.test(part))) {
    const to = resolve(configDir(env), 'bin', `konnect-${r.version}.mjs`);
    return { command: r.execPath, args: [to], keep: { from: real, to } };
  }
  return { command: r.execPath, args: [real] };
}

/** Keeps the copy konnectCommand's `keep` names: in konnect's own `bin/` folder, 0700; one with the same bytes already there is left. */
export function keepKonnect(keep: { from: string; to: string }) {
  keepCopy(keep.to, readFileSync(keep.from));
}

/**
 * The environment of the agent's `konnect mcp`: its team, its name, what sets its system prompt
 * (whose messages it carries out, the channels that wake it, the owner's own words), and the
 * service's URL when it isn't the hosted one. No token.
 */
export function entryEnv(o: { team: string; label: string; wakeOn?: string[]; actFor?: string; directedBy?: string[]; systemPrompt?: string; profile?: string; url?: string; configDir?: string; xdgConfigHome?: string; runs?: { harness: string; level?: string } }): Record<string, string> {
  return {
    KONNECT_TEAM: o.team, KONNECT_AGENT: o.label,
    // Where konnect keeps the agent's login, when it isn't the usual place: a harness needn't hand its own
    // environment on to the servers it starts (Codex doesn't), so the entry says it itself.
    ...(o.configDir ? { KONNECT_CONFIG_DIR: o.configDir } : o.xdgConfigHome ? { XDG_CONFIG_HOME: o.xdgConfigHome } : {}),
    // Both are always named, `nobody` and no lead too: `konnect mcp` reads them from its environment, and a
    // harness started inside another agent's session would otherwise hand on that agent's. An entry that
    // names neither is an older konnect's, and reads as nobody and no lead.
    KONNECT_ACT_FOR: o.actFor ?? 'nobody',
    KONNECT_DIRECTED_BY: (o.directedBy ?? []).join(','),
    // The profile it runs with, always named for the same reason, and empty unless the service keeps none for the agent (an older one): the service says which (config.ts).
    KONNECT_PROFILE: o.profile ?? '',
    // What konnect agent run started it in, said with its state (konjir_say_state's runs): named for the same reason, and empty in an entry agent add prints.
    KONNECT_RUNS: o.runs ? JSON.stringify(o.runs) : '',
    // Whether the harness was given the agent's system prompt itself, so `konnect mcp` needn't give it again, and the versions of
    // what that prompt was made from: named for the same reason, and empty here. toolCommand says `given`, and which versions,
    // where it hands the prompt over; an entry agent add prints never does.
    KONNECT_PROMPT: '',
    KONNECT_PROMPT_READ: '',
    ...(o.wakeOn?.length ? { KONNECT_WAKE_ON: o.wakeOn.join(',') } : {}),
    ...(o.systemPrompt?.trim() ? { KONNECT_SYSTEM_PROMPT: o.systemPrompt } : {}),
    ...(o.url ? { KONNECT_URL: o.url } : {}),
  };
}

/** The channels `--wake-on` names (KONNECT_WAKE_ON, as 'a,b'), checked. */
export function listenList(given: string | undefined): string[] {
  if (given === undefined) return [];
  const names = given.split(',').map((s) => s.trim().replace(/^#/, '')).filter(Boolean);
  for (const n of names) if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(n)) throw new Error(`--listen names channels: '#a,#b' (${printable(n)} isn't one)`);
  return [...new Set(names)];
}

/**
 * konnect 0.1.0 and 0.2.0 wrote the agent's entry in the folder's `.mcp.json`. Claude Code would
 * load it beside the one konnect now passes on its command line, under the same name, so that
 * entry, and only one konnect itself wrote (it runs `konnect mcp` for this agent), is taken out.
 * Returns the file when it did.
 */
export function dropOldEntry(dir: string, name: string, label: string): string | undefined {
  const path = join(dir, '.mcp.json');
  let doc: { mcpServers?: Record<string, { args?: unknown; env?: Record<string, unknown> }> } & Record<string, unknown>;
  try { doc = JSON.parse(readFileSync(path, 'utf8')); } catch { return undefined; }
  const entry = doc?.mcpServers?.[name];
  if (!entry || !Array.isArray(entry.args) || entry.args.at(-1) !== 'mcp' || entry.env?.KONNECT_AGENT !== label) return undefined;
  const { [name]: _, ...others } = doc.mcpServers!;
  const tmp = join(dir, `.mcp.json.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(tmp, `${JSON.stringify({ ...doc, mcpServers: others }, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
  renameSync(tmp, path);
  return path;
}

/** A TOML basic string: JSON's, but for DEL, which TOML wants escaped and JSON leaves as it is. */
const tomlString = (s: string) => JSON.stringify(s).replace(/\x7f/g, '\\u007f');
/** The TOML value of a string, an array of strings, or a table of strings, for Codex's `-c key=value`. */
const toml = (v: string | string[] | Record<string, string>): string => (typeof v === 'string' ? tomlString(v)
  : Array.isArray(v) ? `[${v.map((s) => tomlString(s)).join(', ')}]`
  : `{ ${Object.entries(v).map(([k, s]) => `${k} = ${tomlString(s)}`).join(', ')} }`);

/** The word `konnect mcp` reads in KONNECT_PROMPT when its harness was given the agent's system prompt as it started. */
export const PROMPT_GIVEN = 'given';

/**
 * Whether what follows the harness's name asks it to carry on a conversation it already has,
 * which may have begun without konnect's prompt or with an earlier one. Claude Code records a
 * conversation's system prompt on its first request and sends that record again when it is
 * resumed, whatever a later start passes (--system-prompt-snapshot, on by default), so a resumed
 * one is never said to have been given the prompt: its `konnect mcp` serves it whole, as it always
 * did. Each harness's own words for it, as its --help lists them (Claude Code 2.1.353, Codex
 * 0.179.0, OpenCode 2.6.3; --fork is OpenCode 1's too). Nothing after `--` is a flag. It errs
 * toward saying yes: a prompt told twice costs words, and one told nowhere costs the rules.
 */
export function carriesOn(tool: Tool, extra: string[]): boolean {
  const end = extra.indexOf('--');
  const flags = end < 0 ? extra : extra.slice(0, end);
  // Short flags may be written together (-pc). `carry` are the ones that carry on, `plain` the others that take no value; any other takes the rest of the word as its value.
  const short = (w: string, carry: string, plain: string) => {
    if (!/^-[A-Za-z]/.test(w)) return false;
    for (const letter of w.slice(1)) { if (carry.includes(letter)) return true; if (!plain.includes(letter)) return false; }
    return false;
  };
  if (tool === 'claude') return flags.some((w) => /^--(resume|continue|fork-session|from-pr|teleport)(=|$)/.test(w) || short(w, 'cr', 'hpv'));
  // Codex carries on with a subcommand, alone or after exec: a word by itself, where a prompt of several words never is.
  if (tool === 'codex') return flags.some((w) => w === 'resume' || w === 'fork');
  return flags.some((w) => /^--(continue|session|fork)(=|$)/.test(w) || short(w, 'cs', 'hv'));
}

/** What a profile adds to a harness's start (docs/plans/konnect-agent-config.md, 10 and 11). */
export interface ProfileStart {
  /** Its MCP servers, those this machine can start (serversFor): beside konnect's own. */
  mcp?: ProfileMcp[];
  /** The harness's own name for a model, the profile's for this harness. */
  model?: string;
  /** OpenCode: the file the agent's system prompt was written to, named by its full path (writeInstructions). */
  instructionsFile?: string;
  /**
   * The versions of what the prompt was made from (config.ts's versionsRead), told to the agent's
   * own server beside the word that the prompt was given: what the service holds as that server
   * starts is compared with them, and a difference is told to the agent. Not the profile's, but it
   * goes the same way.
   */
  read?: string;
}

/**
 * The profile's MCP servers a harness can be given on this machine, and a line for each left out:
 * one that names a variable not set where the harness starts (`env`), and, for Codex, a program's
 * variable kept under another name than the one it holds (`ROOT: ${HOME}`), which Codex can only
 * pass through under its own. No value is read: only whether a name is set.
 */
export function serversFor(tool: Tool, mcp: ProfileMcp[] | undefined, env: Record<string, string | undefined>): { servers: ProfileMcp[]; said: string[] } {
  const servers: ProfileMcp[] = [];
  const said: string[] = [];
  for (const s of mcp ?? []) {
    const unset = namesOf(s).filter((n) => env[n] === undefined || env[n] === '');
    if (unset.length) { said.push(`MCP server ${s.name} is left out: it needs ${unset.join(' and ')}, which ${unset.length === 1 ? 'isn\'t' : 'aren\'t'} set here.`); continue; }
    const renamed = tool === 'codex' ? Object.entries(s.env ?? {}).filter(([k, v]) => { const n = namedIn(v); return n && n.name !== k; }) : [];
    if (renamed.length) {
      const [k, v] = renamed[0];
      said.push(`In Codex, the agent starts without MCP server ${s.name}: ${k} is set from ${namedIn(v)!.name}, and Codex can only pass a variable on under its own name. Set it as ${namedIn(v)!.name} = \${${namedIn(v)!.name}}, or give ${k} a plain value.`);
      continue;
    }
    servers.push(s);
  }
  return { servers, said };
}

/**
 * Writes the agent's system prompt where OpenCode reads it as instructions: a file of the person's
 * own, beside the agent's login (0600), named to OpenCode by its full path. Returns the path.
 */
export function writeInstructions(loginFile: string, label: string, prompt: string): string {
  const path = join(dirname(loginFile), `${label}.instructions.md`);
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, prompt, { flag: 'wx', mode: 0o600 });
  renameSync(tmp, path);
  return path;
}

/** OpenCode's way of naming a variable in a value: {env:NAME}. */
const openCodeValue = (v: string) => v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, '{env:$1}');

/** Whether the person gave the harness a model of their own, after its name: theirs stands, as a level does. */
const ownModel = (tool: Tool, extra: string[]) => {
  const end = extra.indexOf('--');
  const flags = end < 0 ? extra : extra.slice(0, end);
  return flags.some((w, i) => /^--model(=|$)/.test(w) || ((tool === 'codex' || tool === 'opencode') && /^-m/.test(w)) || (tool === 'codex' && /^model\s*=/.test(w) && (flags[i - 1] === '-c' || flags[i - 1] === '--config')));
};

/** What OpenCode is told it may do at a level, by its own permission keys, and a rule for each server whose tools ask. */
function openCodePermission(level: Level | undefined, label: string, servers: ProfileMcp[]): Record<string, string> | undefined {
  if (level === undefined) return undefined;
  const asked = level === 'all' ? [] : servers.filter((s) => !s.unasked).map((s) => [`${s.name}_*`, 'ask']);
  const tools = level === 'all' ? { edit: 'allow', bash: 'allow', webfetch: 'allow' }
    : level === 'edits' ? { edit: 'allow', bash: 'ask', webfetch: 'ask' } : { edit: 'ask', bash: 'ask', webfetch: 'ask' };
  return { ...tools, [`${label}_*`]: 'allow', ...Object.fromEntries(asked) };
}

/** What the agent's own server is told when the harness is given the prompt: that it was, and the versions it was made from. */
const givenEnv = (given: boolean, more: ProfileStart): Record<string, string> => (given ? { KONNECT_PROMPT: PROMPT_GIVEN, KONNECT_PROMPT_READ: more.read ?? '' } : {});

/** Whether Codex is started with nothing of the person's own after its name, their developer instructions apart: then konnect gives it a first turn. */
export const codexStartsBare = (extra: string[]) => ownDeveloperInstructions(extra).rest.length === 0;

/**
 * How each tool is started with the agent's server, `extra` its own arguments after `--`: the
 * program, its arguments, and environment to add. Codex takes the server as `-c` overrides of
 * `mcp_servers.<name>`, OpenCode as OPENCODE_CONFIG_CONTENT; neither writes a file. A profile's
 * MCP servers, model and instructions go to each in its own way (`more`, section 11).
 *
 * The agent's system prompt (`prompt`) is handed to the harness itself: Claude Code's
 * --append-system-prompt, Codex's developer instructions, OpenCode's instructions file
 * (`more.instructionsFile`). Where it is, and the harness starts a conversation of its own, the
 * agent's `konnect mcp` is told so (KONNECT_PROMPT=given, and in KONNECT_PROMPT_READ the versions
 * the prompt was made from, `more.read`) and serves konnect's own part without what people wrote
 * (mcp.ts), so the model holds that once. Asked to carry on a conversation (`carriesOn`), the
 * harness may not hold this prompt at all, so nothing is said to have been given.
 */
export function toolCommand(tool: Tool, name: string, entry: { command: string; args: string[]; env: Record<string, string> }, extra: string[], prompt?: string, harnessFile?: string, level?: Level, /** Claude Code, on a machine that hosts: the machine's name, the hook's time limit and where its questions are marked (cmd-ask.ts). */ ask?: { host: string; seconds: number; marks: string }, /** OpenCode's major version, as `opencode --version` says it: 2 and on are started on a server of the agent's own (opencode2.ts). */ openCode?: number, more: ProfileStart = {}): { cmd: string; args: string[]; env: Record<string, string> } {
  const allowed = levelArgs(tool, level, extra);
  const servers = more.mcp ?? [];
  const model = more.model && !ownModel(tool, extra) ? more.model : undefined;
  if (tool === 'claude') {
    // Everything Claude Code needs is on its command line, for this session alone: nothing is written
    // in the folder or in the person's settings. The server (--mcp-config), then --settings with the
    // hook that wakes the idle session (cmd-wake.ts) and leave to call the agent's own tools, so a
    // turn that starts with nobody there isn't stopped at a permission question.
    const hook = { type: 'command', command: shellLine([entry.command, ...entry.args.slice(0, -1), 'wake']), async: true, asyncRewake: true, timeout: WAKE_HOOK_SECONDS };
    // And, when konnect is told where it keeps them (`harnessFile`), the hooks that say the turn
    // waits for its person or has failed (cmd-harness.ts): each runs apart from the turn (async),
    // so none answers a question for the person. Claude Code tells a hook that it asks, never that
    // it was answered, so what shows the turn has moved on takes it away: the end of the tool call
    // that asked or the turn's next one, which konnect tells from any other's, and a prompt the
    // person sends. A tool call's start and end come for every tool call, so konnect is started
    // only while something is kept.
    const konnect = [entry.command, ...entry.args.slice(0, -1)];
    const says = { type: 'command', command: shellLine([...konnect, '_harness']), async: true };
    // On a machine that hosts, a second hook that Claude Code waits for carries the question to the
    // person's paired devices and gives their answer (cmd-ask.ts); at `all` nothing is asked. A tool
    // call's end and the turn's going on also take the question's mark away, so they run while one is there.
    const asks = ask && harnessFile !== undefined && level !== 'all' ? { type: 'command', command: shellLine([...konnect, '_ask', ask.host]), timeout: ask.seconds } : undefined;
    const ended = harnessFile === undefined ? undefined : { type: 'command', command: `[ ! -e ${shellLine([harnessFile])} ]${asks ? ` && [ ! -e ${shellLine([ask!.marks])} ]` : ''} || ${shellLine([...konnect, '_harness'])}`, async: true };
    const moved = harnessFile === undefined ? undefined : { type: 'command', command: shellLine(asks ? ['rm', '-rf', harnessFile, ask!.marks] : ['rm', '-f', harnessFile]), async: true };
    const ours = {
      permissions: { allow: [`mcp__${name}`, ...servers.filter((s) => s.unasked).map((s) => `mcp__${s.name}`)] },
      hooks: {
        SessionStart: [{ hooks: [hook] }], Stop: [{ hooks: [hook] }],
        ...(moved && ended ? {
          PermissionRequest: [{ hooks: [says, ...(asks ? [asks] : [])] }], Notification: [{ hooks: [says] }], StopFailure: [{ hooks: [says] }],
          PreToolUse: [{ hooks: [ended] }], PostToolUse: [{ hooks: [ended] }], PostToolUseFailure: [{ hooks: [ended] }], UserPromptSubmit: [{ hooks: [moved] }],
        } : {}),
      },
    };
    const merged = withSettings(extra, ours);
    const settings = merged.settings;
    // The agent's system prompt, as Claude Code's own (added to it, with any the person passes after it).
    const rest: string[] = [];
    let theirs: string | undefined;
    for (let i = 0; i < merged.rest.length; i++) {
      const w = merged.rest[i];
      if (w === '--append-system-prompt' && merged.rest[i + 1] !== undefined) theirs = merged.rest[++i];
      else if (w.startsWith('--append-system-prompt=')) theirs = w.slice('--append-system-prompt='.length);
      else rest.push(w);
    }
    const said = [prompt, theirs].filter((x): x is string => !!x?.trim()).join('\n\n');
    // konnect's own prompt is in it, in a conversation that starts here: the agent's server is told, and doesn't give it a second time.
    const given = givenEnv(!!prompt?.trim() && !carriesOn(tool, extra), more);
    // The profile's servers beside konnect's own, their values as written: Claude Code reads ${NAME} itself.
    const theirs_ = Object.fromEntries(servers.map((s) => [s.name, s.url !== undefined
      ? { type: 'http', url: s.url, ...(s.headers ? { headers: s.headers } : {}) }
      : { type: 'stdio', command: s.command, args: s.args ?? [], ...(s.env ? { env: s.env } : {}) }]));
    const server = { mcpServers: { ...theirs_, [name]: { type: 'stdio', command: entry.command, args: entry.args, env: { ...entry.env, ...given, KONNECT_WAKE: 'hook' } } } };
    // --mcp-config takes several values, so an option always follows it: the person's own first word is never read as one.
    return { cmd: 'claude', args: ['--mcp-config', JSON.stringify(server), '--settings', JSON.stringify(settings), ...(said ? ['--append-system-prompt', said] : []), ...(model ? ['--model', model] : []), ...allowed, ...rest], env: {} };
  }
  if (tool === 'codex') {
    // Everything Codex needs is on its command line, as overrides of its configuration for this
    // session alone: the server; leave to call the agent's own tools, so a turn that starts with
    // nobody there isn't stopped at a question; and, to the server, that it wakes this session
    // itself (KONNECT_WAKE=codex: mcp.ts queues a message for it with `codex queue`).
    const key = `mcp_servers.${name}`;
    // Its system prompt goes to Codex as its developer instructions (below), in a session that starts here: the agent's server is told, and doesn't give it a second time.
    const given = givenEnv(!!prompt?.trim() && !carriesOn(tool, extra), more);
    const args = ['-c', `${key}.command=${toml(entry.command)}`, '-c', `${key}.args=${toml(entry.args)}`, '-c', `${key}.env=${toml({ ...entry.env, ...given, KONNECT_WAKE: 'codex' })}`, '-c', `${key}.default_tools_approval_mode="approve"`];
    // The profile's servers: a secret by the variable's name, in Codex's own words for one, so konnect never reads it.
    for (const s of servers) {
      const k = `mcp_servers.${s.name}`;
      const set = (field: string, v: string | string[] | Record<string, string>) => args.push('-c', `${k}.${field}=${toml(v)}`);
      if (s.url !== undefined) {
        set('url', s.url);
        const plain: Record<string, string> = {};
        const named: Record<string, string> = {};
        for (const [h, v] of Object.entries(s.headers ?? {})) {
          const n = namedIn(v);
          if (n?.bearer) set('bearer_token_env_var', n.name);
          else if (n) named[h] = n.name;
          else plain[h] = v;
        }
        if (Object.keys(plain).length) set('http_headers', plain);
        if (Object.keys(named).length) set('env_http_headers', named);
      } else {
        set('command', s.command!);
        if (s.args?.length) set('args', s.args);
        const plain = Object.fromEntries(Object.entries(s.env ?? {}).filter(([, v]) => !namedIn(v)));
        const named = Object.entries(s.env ?? {}).flatMap(([, v]) => namedIn(v)?.name ?? []);
        if (Object.keys(plain).length) set('env', plain);
        if (named.length) set('env_vars', named);
      }
      args.push('-c', `${k}.default_tools_approval_mode=${toml(s.unasked ? 'approve' : 'prompt')}`);
    }
    // Its system prompt, as Codex's developer instructions. That is one value, and the last one given replaces the
    // rest, so a -c of the person's for the same key is taken out of what they typed and joined after konnect's
    // here, a blank line between, as Claude Code's --append-system-prompt is (codex-own.ts).
    const own = prompt?.trim() ? ownDeveloperInstructions(extra) : { rest: extra };
    if (prompt?.trim()) args.push('-c', `developer_instructions=${toml([prompt, own.theirs].filter((x): x is string => !!x?.trim()).join('\n\n'))}`);
    if (model) args.push('--model', model);
    // Codex names a session only once it has a turn, and tells its tools the name with each call:
    // started with nothing of the person's own, it is given a first turn that receives what waits,
    // which is also how konnect learns which session to wake.
    // Their own developer instructions are konnect's to give (above), so they are nothing of the person's own for Codex to start with.
    return { cmd: 'codex', args: [...args, ...allowed, ...(own.rest.length ? own.rest : [CODEX_FIRST_PROMPT])], env: {} };
  }
  // konnect wakes OpenCode itself, from beside it (opencode.ts), so the server is told not to (KONNECT_WAKE; `hook` is Claude Code's alone, whose hook also says when it waits).
  // OpenCode 2's server says what the session is doing, which konnect keeps for the agent's server to say (`served`); and
  // 2.x leaves a server's tools to be searched for unless told not to (codemode), where konnect's must be in front of the model.
  const two = openCode !== undefined && openCode >= 2;
  const theirs = Object.fromEntries(servers.map((s) => [s.name, s.url !== undefined
    ? { type: 'remote', url: s.url, ...(s.headers ? { headers: Object.fromEntries(Object.entries(s.headers).map(([h, v]) => [h, openCodeValue(v)])) } : {}), enabled: true }
    : { type: 'local', command: [s.command!, ...(s.args ?? [])], ...(s.env ? { environment: Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k, openCodeValue(v)])) } : {}), enabled: true }]));
  // What it does unasked: OpenCode allows whatever no rule names, so each level is written out, with konnect's own tools allowed and the profile's asked unless their switch is on.
  const permission = openCodePermission(level, name, servers);
  return {
    cmd: 'opencode', args: extra,
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        $schema: 'https://opencode.ai/config.json',
        ...(model ? { model } : {}),
        ...(more.instructionsFile ? { instructions: [more.instructionsFile] } : {}),
        ...(permission ? { permission } : {}),
        mcp: { ...theirs, [name]: { type: 'local', command: [entry.command, ...entry.args], environment: { ...entry.env, ...givenEnv(!!more.instructionsFile && !carriesOn(tool, extra), more), KONNECT_WAKE: two ? 'served' : 'beside' }, enabled: true, ...(two ? { codemode: false } : {}) } },
      }),
    },
  };
}

/**
 * Each harness's own flags that say what it does without asking: when the person passes one after
 * the harness's name, theirs stands. Claude Code has one setting, so any of its flags replaces
 * konnect's. Codex has two, the sandbox and the approvals: a flag for one leaves konnect's for the
 * other, and a flag that sets both replaces both.
 */
const OWN_MODE = /^(--permission-mode|--dangerously-skip-permissions)(=|$)/;
const OWN_SANDBOX = /^(-s.*|--sandbox(=.*)?)$/;
const OWN_APPROVAL = /^(-a.*|--ask-for-approval(=.*)?)$/;
const OWN_BOTH = /^(--approve-for-me|--full-auto|--yolo|--dangerously-bypass-approvals-and-sandbox)$/;

/**
 * A level (levels.ts) as the harness's own flags, put before the person's. konnect names the mode
 * itself, `ask` too, rather than leave it to the harness's default. `ask` is each harness asking
 * before it changes anything; `edits` also edits files in its folder unasked; `all` asks nothing.
 * OpenCode has no such flags: it is held to the level by rules in its configuration (toolCommand). With no level, nothing is added. Only the
 * person's words before a lone `--` are read as flags.
 */
export function levelArgs(tool: Tool, level: Level | undefined, extra: string[]): string[] {
  if (level === undefined) return [];
  // OpenCode is held to it in its configuration (toolCommand), not by a flag.
  if (tool === 'opencode') return [];
  const end = extra.indexOf('--');
  const flags = end < 0 ? extra : extra.slice(0, end);
  if (tool === 'claude') return flags.some((w) => OWN_MODE.test(w)) ? [] : ['--permission-mode', level === 'ask' ? 'default' : level === 'all' ? 'bypassPermissions' : 'acceptEdits'];
  // Codex: -c sandbox_mode=… and -c approval_policy=… are the same two settings, said the long way.
  const config = flags.filter((w, i) => flags[i - 1] === '-c' || flags[i - 1] === '--config');
  const both = flags.some((w) => OWN_BOTH.test(w));
  const sandbox = both || flags.some((w) => OWN_SANDBOX.test(w)) || config.some((w) => /^sandbox_mode\s*=/.test(w));
  const approval = both || flags.some((w) => OWN_APPROVAL.test(w)) || config.some((w) => /^approval_policy\s*=/.test(w));
  if (level === 'all') return sandbox || approval ? [] : ['--dangerously-bypass-approvals-and-sandbox'];
  return [...(sandbox ? [] : ['--sandbox', level === 'ask' ? 'read-only' : 'workspace-write']), ...(approval ? [] : ['--ask-for-approval', 'on-request'])];
}

/** What Codex is started with when the person gives it nothing of their own. */
export const CODEX_FIRST_PROMPT = 'Receive your konnect messages now with konnect_receive, and answer any that are for you. Then end your turn: a new one starts by itself when a message arrives for you.';

/** How long Claude Code lets the wake hook wait: 20 days, after which the next turn starts another. */
const WAKE_HOOK_SECONDS = 1_728_000;

type Settings = { permissions?: { allow?: unknown[] } & Record<string, unknown>; hooks?: Record<string, unknown[]> } & Record<string, unknown>;

/**
 * Claude Code takes one --settings: when the person passes their own after the harness's name,
 * konnect's are merged into theirs (their hooks and permissions kept, konnect's added) and one is
 * passed. Theirs may be JSON or a file of it; anything else is refused, never dropped.
 */
export function withSettings(extra: string[], ours: Settings): { settings: Settings; rest: string[] } {
  const rest: string[] = [];
  let theirs: Settings = {};
  for (let i = 0; i < extra.length; i++) {
    const w = extra[i];
    const given = w === '--settings' ? extra[++i] : w.startsWith('--settings=') ? w.slice('--settings='.length) : undefined;
    if (given === undefined) { if (w === '--settings') throw new Error('--settings needs a file or JSON'); rest.push(w); continue; }
    let text = given;
    if (!given.trim().startsWith('{')) { try { text = readFileSync(given, 'utf8'); } catch { throw new Error(`konnect couldn't read the --settings file ${printable(given)}, which it merges its own into`); } }
    try { theirs = JSON.parse(text) as Settings; } catch { throw new Error('the --settings you passed isn\'t JSON, so konnect can\'t add its own to it'); }
    if (!theirs || typeof theirs !== 'object' || Array.isArray(theirs)) throw new Error('the --settings you passed isn\'t a JSON object, so konnect can\'t add its own to it');
  }
  const hooks: Record<string, unknown[]> = { ...(theirs.hooks ?? {}) };
  for (const [event, list] of Object.entries(ours.hooks ?? {})) hooks[event] = [...(Array.isArray(hooks[event]) ? hooks[event] : []), ...list];
  const allow = [...(Array.isArray(theirs.permissions?.allow) ? theirs.permissions.allow : []), ...(ours.permissions?.allow ?? [])];
  return { settings: { ...theirs, permissions: { ...(theirs.permissions ?? {}), allow }, hooks }, rest };
}

/** What to install when a tool isn't on PATH. */
export const INSTALL: Record<Tool, string> = {
  claude: 'Claude Code: npm install -g @anthropic-ai/claude-code',
  codex: 'Codex: npm install -g @openai/codex',
  opencode: 'OpenCode: npm install -g opencode-ai',
};

/** A command line fit to paste in a shell. */
export const shellLine = (words: string[]) => words.map((w) => (/^[A-Za-z0-9_./:=@,%+-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`)).join(' ');

/**
 * Starts the tool in `cwd`, its terminal its own, and resolves with its exit code; -1 when it
 * couldn't start because it isn't installed (ENOENT). Ctrl-C is the tool's to handle.
 */
export function startTool(c: { cmd: string; args: string[]; env: Record<string, string> }, cwd: string, env: Record<string, string | undefined>): Promise<number> {
  return new Promise((resolveExit) => {
    const ignore = () => undefined;
    process.on('SIGINT', ignore);
    const child = spawn(c.cmd, c.args, { cwd, stdio: 'inherit', env: { ...env, ...c.env } as NodeJS.ProcessEnv });
    const done = (code: number) => { process.off('SIGINT', ignore); resolveExit(code); };
    child.on('error', (e) => done((e as { code?: string }).code === 'ENOENT' ? -1 : 1));
    child.on('exit', (code, signal) => done(code ?? (signal ? 128 : 1)));
  });
}
