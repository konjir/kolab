/**
 * `konnect _harness`: plumbing, run by the agent's harness as a hook (Claude Code: PermissionRequest,
 * Notification and StopFailure hooks, which `konnect agent run <name> claude` passes on the command
 * line). It keeps,
 * beside the agent's login, what the harness says that needs the agent's owner:
 *
 *   blocked   the turn has stopped at a question only the owner can answer, in the harness: leave
 *             to use a tool, or a question the agent or one of its servers asked
 *   failed    the turn ended in an error (the model's service refused, or couldn't be reached)
 *
 * with a note, in the harness's own words. Claude Code says that it asks only once the question has
 * waited a few seconds (its Notification), so one answered at once is never said; it names the tool
 * it asks about earlier and apart (its PermissionRequest), which is kept until then, for the note:
 * the tool's name, never what it was to be run with. The agent's server (`konnect mcp`) reads it and says it
 * to the service as the agent's state, so the owner sees it in `konnect status`, `konnect agent
 * list` and konnect's app without looking in on the harness.
 *
 * Nothing says that a question was answered, so what was kept is taken away by whatever shows the
 * turn has moved on:
 *
 *   - the end of a tool call that asked (PostToolUse or PostToolUseFailure), told from another
 *     call's by the tool and what it was to run with, kept only as a hash; with several calls
 *     asking, the turn waits until the last of them has ended
 *   - the turn's own next tool call (PreToolUse, outside any subagent): whatever was answered, yes
 *     with other input or no with what to do instead, the turn has gone on
 *   - a subagent's tool call, when what was asked was leave to start a subagent: it runs
 *   - an answer to a server's question, a prompt the person sends (a hook that only removes the
 *     file), and the next turn's end, session's start, or waking (`konnect wake`)
 *
 * A tool call inside a subagent otherwise says nothing of the turn's own question, nor of a turn
 * that failed. Two things are still said late: a call that was given leave reads as blocked until
 * it ends, and someone who says no and nothing more leaves the harness waiting for their next
 * prompt, blocked until they send it.
 *
 * The hooks run apart from the turn and from each other, so the one that says a question waits may
 * finish after the one that says its tool call ended. The second therefore leaves word that it was
 * answered, which the first heeds for ANSWERED_MS. And a tool named with no question said within
 * ASKED_MS was answered at once: it is forgotten.
 *
 * It talks to nobody, writes nothing to the terminal, and never fails the harness: a hook that
 * can't be read does nothing.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hookInput } from './cmd-wake.js';
import type { Ctx } from './context.js';
import { callOf } from './question.js';
import { agentFile } from './teams.js';

/** What a harness said that needs the agent's owner, and its note. */
export interface HarnessSaid { state: 'blocked' | 'failed'; note?: string }

/** The longest note kept (the service's MAX_AGENT_STATE_NOTE), in characters. */
export const MAX_NOTE = 200;

/** Where it is kept: beside the agent's login. */
export const harnessFile = (team: string, label: string, env: Record<string, string | undefined>) => join(dirname(agentFile(team, label, env)), `${label}.harness.json`);

/**
 * Where the questions left with the service to be answered from elsewhere are marked (cmd-ask.ts):
 * a folder beside the agent's login, one empty file for each, named for the tool call that asks and
 * the question's own word. The hook that asked waits while its file is there; whatever shows the
 * question was answered in the harness takes the file away, and the hook then withdraws it.
 */
export const askingDir = (team: string, label: string, env: Record<string, string | undefined>) => join(dirname(agentFile(team, label, env)), `${label}.asking`);
/** A question's mark: `<call>.<ref>`. */
const MARK = /^[0-9a-f]{32}\.[0-9a-f]{32}$/;
/** How long a question has to have waited before the turn's next tool call says it was answered: the calls of one answer start together. */
export const ASKING_SETTLE_MS = 5_000;

/** Marks that the question `ref` waits for the tool call `call`. */
export function markAsking(team: string, label: string, env: Record<string, string | undefined>, call: string, ref: string) {
  const dir = askingDir(team, label, env);
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, `${call}.${ref}`), '', { mode: 0o600 });
}
/** Whether that question is still marked as waiting. */
export function stillAsking(team: string, label: string, env: Record<string, string | undefined>, call: string, ref: string): boolean {
  try { statSync(join(askingDir(team, label, env), `${call}.${ref}`)); return true; } catch { return false; }
}
/**
 * Takes marks away: those of one tool call (`call`), or with `but` every one that has waited
 * ASKING_SETTLE_MS and is of another call. The folder goes with its last mark.
 */
export function doneAsking(team: string, label: string, env: Record<string, string | undefined>, which: { call: string; ref?: string } | { but: string }, now = Date.now()) {
  const dir = askingDir(team, label, env);
  let marks: string[] = [];
  try { marks = readdirSync(dir).filter((f) => MARK.test(f)); } catch { return; }
  for (const m of marks) {
    const [call, ref] = m.split('.');
    let gone: boolean;
    if ('call' in which) gone = call === which.call && (which.ref === undefined || ref === which.ref);
    else { try { gone = call !== which.but && now - statSync(join(dir, m)).mtimeMs > ASKING_SETTLE_MS; } catch { gone = false; } }
    if (gone) try { rmSync(join(dir, m), { force: true }); } catch { /* left */ }
  }
  try { rmdirSync(dir); } catch { /* still holds one */ }
}

/** A note fit to keep and to show on one line: no control characters, at most MAX_NOTE characters. */
export function noteOf(given: unknown): string | undefined {
  if (typeof given !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const words = [...given.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()];
  if (!words.length) return undefined;
  return words.length > MAX_NOTE ? `${words.slice(0, MAX_NOTE - 1).join('')}…` : words.join('');
}

/** A tool's name as a harness gives one (Bash, mcp__server__tool), or undefined: it becomes part of a note. */
const toolOf = (given: unknown): string | undefined => (typeof given === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(given) ? given : undefined);

/** How long word that a question was answered stops a late hook from saying it still waits. */
export const ANSWERED_MS = 30_000;
/** How long a tool named, with no question said, is kept: Claude Code says a question waits within seconds, or it was answered. */
export const ASKED_MS = 30_000;
/** Claude Code's tools that start a subagent. */
const SUBAGENT_TOOLS = new Set(['Agent', 'Task']);

/** What the file holds, whichever hook wrote it last: `calls`, the tool calls that asked and haven't ended. */
interface Kept { state?: unknown; note?: unknown; asks?: unknown; calls?: unknown; answered?: unknown; at?: unknown }
const callsOf = (k: Kept): string[] => (Array.isArray(k.calls) ? k.calls.filter((c): c is string => typeof c === 'string').slice(-20) : []);
const ageOf = (k: Kept): number => Date.now() - Date.parse(String(k.at));
const kept = (file: string): Kept => { try { const k = JSON.parse(readFileSync(file, 'utf8')) as Kept; return k && typeof k === 'object' ? k : {}; } catch { return {}; } };
const keep = (file: string, what: object) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...what, at: new Date().toISOString() }), { mode: 0o600 });
  renameSync(tmp, file);
};

/** What the agent's harness last said that needs its owner; undefined when nothing does. */
export function harnessSaid(team: string, label: string, env: Record<string, string | undefined>): HarnessSaid | undefined {
  try {
    const s = JSON.parse(readFileSync(harnessFile(team, label, env), 'utf8')) as { state?: unknown; note?: unknown };
    if (s?.state !== 'blocked' && s?.state !== 'failed') return undefined;
    const note = noteOf(s.note);
    return { state: s.state, ...(note ? { note } : {}) };
  } catch { return undefined; }
}

/** Takes away what was kept: the turn has moved on. */
export function clearHarness(team: string, label: string, env: Record<string, string | undefined>) {
  try { rmSync(harnessFile(team, label, env), { force: true }); } catch { /* nothing kept */ }
}

/** Claude Code's notifications that mean the turn waits for its person. Its `idle_prompt` is not one: that harness has ended its turn, and a message starts another. */
const BLOCKED = new Set(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);
/** Those that mean a question was answered. */
const ANSWERED = new Set(['elicitation_complete', 'elicitation_response']);

/** How a turn that ended in an error is said, by what Claude Code names the error. */
const FAILURES: Record<string, string> = {
  rate_limit: 'the model\'s service is at its rate limit',
  authentication_failed: 'the harness isn\'t logged in to its model',
  oauth_org_not_allowed: 'the harness\'s login isn\'t allowed for its organization',
  account_on_hold: 'the model account is on hold',
  billing_error: 'the model account has a billing problem',
  invalid_request: 'the model\'s service refused the request',
  model_not_found: 'the model it was set to use wasn\'t found',
  server_error: 'the model\'s service had an error',
  max_output_tokens: 'its answer ran past the model\'s output limit',
  cloud_credential_error: 'the harness\'s cloud credentials didn\'t work',
};

/** What a hook's input says of the harness (readHook). */
export type Hooked = (HarnessSaid & { leave?: true }) | { asks: string; call: string } | { ended: string; sub: boolean } | { started: string } | 'clear';

/**
 * What a hook's input says of the harness: blocked or failed, with a note (`leave` when the
 * question is leave to use a tool); `asks`, the tool it is about to ask leave for, and which call;
 * `ended`, the tool call that has ended (`sub` when inside a subagent); `started`, the tool call
 * the turn itself begins; `clear` when a question was answered; undefined for anything else
 * (another notification, a subagent's tool call beginning, or input that isn't a hook's).
 */
export function readHook(text: string): Hooked | undefined {
  let h: { hook_event_name?: unknown; notification_type?: unknown; message?: unknown; error?: unknown; tool_name?: unknown; tool_input?: unknown; agent_id?: unknown };
  try { h = JSON.parse(text) as typeof h; } catch { return undefined; }
  if (!h || typeof h !== 'object') return undefined;
  if (h.hook_event_name === 'Notification' && typeof h.notification_type === 'string') {
    if (ANSWERED.has(h.notification_type)) return 'clear';
    if (!BLOCKED.has(h.notification_type)) return undefined;
    const note = noteOf(h.message);
    return { state: 'blocked', ...(note ? { note } : {}), ...(h.notification_type === 'permission_prompt' ? { leave: true as const } : {}) };
  }
  // It is about to ask leave to use a tool: not yet a question that waits, only which tool, and which call.
  if (h.hook_event_name === 'PermissionRequest') { const asks = toolOf(h.tool_name); return asks ? { asks, call: callOf(asks, h.tool_input) } : undefined; }
  // A tool call has ended, well or not: if it is the one that asked, the question was answered.
  // Claude Code names the subagent (agent_id) only on a hook that fires inside one.
  const sub = typeof h.agent_id === 'string' && h.agent_id !== '';
  if (h.hook_event_name === 'PostToolUse' || h.hook_event_name === 'PostToolUseFailure') { const tool = toolOf(h.tool_name); return tool ? { ended: callOf(tool, h.tool_input), sub } : undefined; }
  // The turn itself begins a tool call: after a question, it has gone on.
  if (h.hook_event_name === 'PreToolUse' && !sub) { const tool = toolOf(h.tool_name); return tool ? { started: callOf(tool, h.tool_input) } : undefined; }
  if (h.hook_event_name === 'StopFailure') {
    const note = typeof h.error === 'string' ? FAILURES[h.error] ?? noteOf(h.error.replace(/_/g, ' ')) : undefined;
    return { state: 'failed', ...(note ? { note } : {}) };
  }
  return undefined;
}

export async function harness(ctx: Ctx, rest: string[]): Promise<void> {
  if (rest.length) throw new Error(`konnect _harness: unknown ${rest.join(' ')}`);
  if (ctx.as.kind !== 'agent') throw new Error('konnect _harness is plumbing: an agent\'s harness runs it as a hook, and KONNECT_AGENT names the agent');
  const { label } = ctx.as;
  const said = readHook(await (ctx.io.hookInput ?? hookInput)());
  if (said === undefined) return;
  // A hook never fails its harness: what can't be kept is left unsaid.
  try {
    const team = ctx.team();
    if (said === 'clear') return clearHarness(team, label, ctx.env);
    // A question left with the service to be answered from elsewhere (cmd-ask.ts) was answered here: the call that
    // asked has ended, or the turn has gone on to another. Its mark goes, and the hook that waits on it withdraws it.
    try {
      if (typeof said === 'object' && 'ended' in said) doneAsking(team, label, ctx.env, { call: said.ended });
      else if (typeof said === 'object' && 'started' in said) doneAsking(team, label, ctx.env, { but: said.started }, ctx.io.now?.() ?? Date.now());
    } catch { /* left to its hook's own time limit */ }
    const file = harnessFile(team, label, ctx.env);
    let was = kept(file);
    // A tool named a while ago with no question said since was answered at once.
    if (was.state === undefined && was.asks !== undefined && ageOf(was) > ASKED_MS) { clearHarness(team, label, ctx.env); was = {}; }
    const calls = callsOf(was);
    const blocked = was.state === 'blocked';
    if ('started' in said) {
      // A turn that begins a tool call after it failed has failed no more.
      if (was.state === 'failed') return clearHarness(team, label, ctx.env);
      // Only a question that waits is answered by the turn going on: the calls of one answer start together, before any question is said to wait.
      if (blocked && calls.length && !calls.includes(said.started)) keep(file, { answered: true });
      return;
    }
    if ('ended' in said) {
      if (was.state === 'failed') { if (!said.sub) clearHarness(team, label, ctx.env); return; }
      if (calls.length) {
        // Leave to start a subagent was given once the subagent runs a tool.
        const given = said.sub && SUBAGENT_TOOLS.has(String(was.asks));
        // Another tool call's end (a subagent's, or one that ran beside it) says nothing of the question.
        if (!given && !calls.includes(said.ended)) return;
        const left = given ? [] : calls.filter((c) => c !== said.ended);
        // Others still ask. Otherwise it was answered, and a hook still on its way to say that it waits is told so.
        return keep(file, left.length ? { ...(blocked ? { state: 'blocked', ...(typeof was.note === 'string' ? { note: was.note } : {}) } : {}), asks: was.asks, calls: left } : { answered: true });
      }
      // A question that named no tool call is answered by any tool call's end in the turn itself.
      if (blocked && said.sub) return;
      return clearHarness(team, label, ctx.env);
    }
    if ('asks' in said) {
      // One more call asks; a question already said to wait still does.
      return keep(file, { ...(blocked ? { state: 'blocked', ...(typeof was.note === 'string' ? { note: was.note } : {}) } : {}), asks: said.asks, calls: [...calls.filter((c) => c !== said.call), said.call] });
    }
    if (said.state === 'failed') return keep(file, { state: 'failed', ...(said.note ? { note: said.note } : {}) });
    if (!said.leave) return keep(file, { state: 'blocked', ...(said.note ? { note: said.note } : {}) });
    // Leave to use a tool. The call it asked for may have ended already, this hook being the slower: then nothing waits.
    if (was.answered === true && ageOf(was) < ANSWERED_MS) return;
    // The tool it named a moment ago, said with the harness's words unless they name it already.
    const asks = toolOf(was.asks);
    const words = said.note ?? 'It asks leave';
    const note = asks && !words.includes(asks) ? noteOf(`${words.replace(/[.\s]+$/, '')} to use ${asks}`) : said.note;
    keep(file, { state: 'blocked', ...(note ? { note } : {}), ...(asks ? { asks } : {}), ...(calls.length ? { calls } : {}) });
  } catch { /* left unsaid */ }
}
