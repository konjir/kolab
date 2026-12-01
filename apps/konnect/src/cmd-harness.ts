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
 * turn has moved on: a tool call that starts or ends and a prompt the person sends (each a hook
 * that only removes the file, harnessHooks), an answer to a server's question (here), and the next
 * turn's end or session's start (`konnect wake`). It talks to nobody, writes nothing to the
 * terminal, and never fails the harness: a hook that can't be read does nothing.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hookInput } from './cmd-wake.js';
import type { Ctx } from './context.js';
import { agentFile } from './teams.js';

/** What a harness said that needs the agent's owner, and its note. */
export interface HarnessSaid { state: 'blocked' | 'failed'; note?: string }

/** The longest note kept (the service's MAX_AGENT_STATE_NOTE), in characters. */
export const MAX_NOTE = 200;

/** Where it is kept: beside the agent's login. */
export const harnessFile = (team: string, label: string, env: Record<string, string | undefined>) => join(dirname(agentFile(team, label, env)), `${label}.harness.json`);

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

/**
 * What a hook's input says of the harness: blocked or failed, with a note; `asks`, the tool it is
 * about to ask leave for; `clear` when a question was answered; undefined for anything else
 * (another notification, or input that isn't a hook's).
 */
export function readHook(text: string): HarnessSaid | { asks: string } | 'clear' | undefined {
  let h: { hook_event_name?: unknown; notification_type?: unknown; message?: unknown; error?: unknown; tool_name?: unknown };
  try { h = JSON.parse(text) as typeof h; } catch { return undefined; }
  if (!h || typeof h !== 'object') return undefined;
  if (h.hook_event_name === 'Notification' && typeof h.notification_type === 'string') {
    if (ANSWERED.has(h.notification_type)) return 'clear';
    if (!BLOCKED.has(h.notification_type)) return undefined;
    const note = noteOf(h.message);
    return { state: 'blocked', ...(note ? { note } : {}) };
  }
  // It is about to ask leave to use a tool: not yet a question that waits, only which tool.
  if (h.hook_event_name === 'PermissionRequest') { const asks = toolOf(h.tool_name); return asks ? { asks } : undefined; }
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
    const file = harnessFile(team, label, ctx.env);
    let keep: object = said;
    if ('state' in said && said.state === 'blocked') {
      // The tool it asked about a moment ago, when it named one: said with the harness's words.
      let asks: string | undefined;
      try { asks = toolOf((JSON.parse(readFileSync(file, 'utf8')) as { asks?: unknown }).asks); } catch { /* it named none */ }
      const note = asks ? noteOf(`${(said.note ?? 'It asks leave').replace(/[.\s]+$/, '')} to use ${asks}`) : said.note;
      keep = { state: 'blocked', ...(note ? { note } : {}) };
    }
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...keep, at: new Date().toISOString() }), { mode: 0o600 });
    renameSync(tmp, file);
  } catch { /* left unsaid */ }
}
