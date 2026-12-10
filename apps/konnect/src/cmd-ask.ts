/**
 * Answering an agent's question from elsewhere.
 *
 *   konnect _ask <machine>                    plumbing: Claude Code's PermissionRequest hook, which waits
 *   konnect agent questions                   what your agents ask leave for, on machines this one is paired with
 *   konnect agent answer <agent> <ref> allow|deny|always [--on <machine>]
 *
 * `konnect agent run <name> claude` gives Claude Code this hook on a machine that hosts in the team
 * (`konnect host run`, once: it then has a pairing code). When Claude Code asks leave to use a
 * tool, it runs the hook and asks at its terminal at the same time; whichever answers first is
 * taken. The hook seals the question with the key of the machine's pairing code (question.ts),
 * leaves it with the service, and waits up to ten minutes for a sealed answer. Then, and on any
 * error, it says nothing: the harness's own question stands, as it does today, and the question is
 * taken back from the service.
 *
 * An answer is taken only when it opens with this machine's key as the answer to this question:
 * this team, this machine, this agent, this question's own word. The service holds the sealed
 * texts and can read neither; a copy of the person's login without the code can neither read a
 * question nor answer one. That is what sealing protects against: the service, and a sign-in
 * somewhere else. It does not protect against the agent itself. On the machine an agent runs on,
 * the person's login and the machine's code are both in konnect's files, so an agent that is
 * allowed to run commands there can act as its person, an answer to its own question among what
 * it could make. konnect closes the plain ways: `konnect agent answer` answers nothing that was
 * asked on the machine it is run on, an empty --agent is no way to be the person, the service
 * takes an answer from a person's session alone, and "always" is only ever one exact command that
 * reads, never one that names konnect's own files. None of that holds an agent already given a shell.
 *
 * A question that doesn't carry all of what it asks about (`cut`) can only be refused from
 * elsewhere: nothing is allowed that its person wasn't shown.
 *
 * Claude Code gives the hook no id for the tool call and doesn't tell it when the question was
 * answered at the terminal, so the hooks that say a tool call ended or the turn went on
 * (cmd-harness.ts) take the question's mark away, by the tool and a hash of what it was to run
 * with; this hook sees its mark gone and takes the question back. What that misses: a call given
 * leave at the terminal that runs for a long time is still asked about until it ends, and one
 * refused there with nothing more said, until the next prompt; an answer from elsewhere then
 * comes too late and Claude Code ignores it. Two calls of the same tool with the same input end
 * each other's questions.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Refused, type AgentQuestion, type TeamClient } from './client.js';
import { doneAsking, markAsking, stillAsking } from './cmd-harness.js';
import { thisMachine } from './cmd-host.js';
import { hookInput } from './cmd-wake.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { HOST_NAME, ago, checkHost, pairedCode } from './host-ask.js';
import { printable } from './names.js';
import { ASK_WAIT_MS, DECISIONS, REF, callOf, hookDecision, newRef, openQuestion, questionOf, readAnswer, sealAnswer, sealQuestion, type Decision, type QuestionBody } from './question.js';
import { CODE, keyOf } from './seal.js';
import { configDir, hostFile, pairFile } from './teams.js';

/** How often the hook looks for its answer, and whether its question was answered at the terminal: in its first minute, and after. */
export const ASK_LOOK_MS = 2_000;
export const ASK_LOOK_LATER_MS = 5_000;
export const ASK_LOOK_SOON_MS = 60_000;
/** How long Claude Code is told to wait for the hook, in seconds: the ten minutes, and time to take the question back. */
export const ASK_HOOK_SECONDS = Math.ceil(ASK_WAIT_MS / 1000) + 60;
/** Looks that may fail one after another before the hook gives up. */
const MAX_FAILED_LOOKS = 5;

/** The code this machine made for itself as `host` in `team`: its own, never one it was paired with. */
function ownCode(team: string, host: string, env: Record<string, string | undefined>): string | undefined {
  try {
    const code = (JSON.parse(readFileSync(hostFile(team, host, env), 'utf8')) as { code?: unknown }).code;
    return typeof code === 'string' && CODE.test(code) ? code : undefined;
  } catch { return undefined; }
}

/** The code this machine was given for `host`, by konnect host pair: never the code of a machine's own. */
function pairingCode(team: string, host: string, env: Record<string, string | undefined>): string | undefined {
  try {
    const code = (JSON.parse(readFileSync(pairFile(team, host, env), 'utf8')) as { code?: unknown }).code;
    return typeof code === 'string' && CODE.test(code) ? code : undefined;
  } catch { return undefined; }
}

/**
 * The name this machine hosts under in `team`, with a pairing code of its own: the one named for
 * the machine when it has hosted under several, else the first by name. Undefined when it has
 * never hosted there: nothing is paired with it, so nobody elsewhere could answer.
 */
export function askingHost(team: string, env: Record<string, string | undefined>): string | undefined {
  let names: string[] = [];
  try { names = readdirSync(dirname(hostFile(team, 'x', env))).filter((f) => /^[a-z0-9][a-z0-9-]{0,39}\.json$/.test(f)).map((f) => f.slice(0, -5)).sort(); } catch { return undefined; }
  const own = names.filter((n) => ownCode(team, n, env) !== undefined);
  const here = thisMachine();
  return here !== undefined && own.includes(here) ? here : own[0];
}

/** What Claude Code gives its PermissionRequest hook. */
function readAsk(text: string): { tool: string; input: unknown; cwd?: string } | undefined {
  let h: { hook_event_name?: unknown; tool_name?: unknown; tool_input?: unknown; cwd?: unknown };
  try { h = JSON.parse(text) as typeof h; } catch { return undefined; }
  if (!h || typeof h !== 'object' || h.hook_event_name !== 'PermissionRequest') return undefined;
  if (typeof h.tool_name !== 'string' || !/^[A-Za-z0-9_.:-]{1,80}$/.test(h.tool_name)) return undefined;
  return { tool: h.tool_name, input: h.tool_input, ...(typeof h.cwd === 'string' ? { cwd: h.cwd } : {}) };
}

/**
 * `konnect _ask <machine>`: the hook. It prints Claude Code's decision when the person answered
 * from elsewhere, and nothing otherwise; it never fails the harness.
 */
export async function ask(ctx: Ctx, rest: string[]): Promise<void> {
  if (rest.length !== 1 || !HOST_NAME.test(rest[0])) throw new Error('konnect _ask <machine> is plumbing: an agent\'s harness runs it as a hook');
  if (ctx.as.kind !== 'agent') throw new Error('konnect _ask is plumbing: an agent\'s harness runs it as a hook, and KONNECT_AGENT names the agent');
  const host = rest[0];
  const { label } = ctx.as;
  const now = () => ctx.io.now?.() ?? Date.now();
  let client: TeamClient | undefined;
  let asked: { call: string; ref: string } | undefined;
  let team: string | undefined;
  // Claude Code ends a hook that outlives its time with a signal: the question is taken back first.
  let ended = false;
  const end = () => { ended = true; };
  if (ctx.io.hookInput === undefined) { process.once('SIGTERM', end); process.once('SIGINT', end); }
  try {
    const given = readAsk(await (ctx.io.hookInput ?? hookInput)());
    if (!given) return;
    team = ctx.team();
    const code = ownCode(team, host, ctx.env);
    // Not a machine that hosts here: nobody is paired with it, and the harness's own question stands.
    if (!code) return;
    const key = keyOf(code, team, host);
    client = await ctx.open(team);
    const agent = client.me.actor;
    const ref = newRef();
    const askedAt = now();
    const { body, rule } = questionOf(ref, given.tool, given.input, given.cwd, askedAt, [configDir(ctx.env)]);
    const { sealed, body: sent } = sealQuestion(key, team, host, agent, body);
    await client.askQuestion(host, ref, sealed);
    asked = { call: callOf(given.tool, given.input), ref };
    markAsking(team, label, ctx.env, asked.call, ref);
    let failed = 0;
    while (!ended && now() - askedAt < ASK_WAIT_MS) {
      await ctx.pause(now() - askedAt < ASK_LOOK_SOON_MS ? ASK_LOOK_MS : ASK_LOOK_LATER_MS);
      // Answered at the terminal: the tool call ended, or the turn went on.
      if (ended || !stillAsking(team, label, ctx.env, asked.call, ref)) break;
      let read: { state: string; sealed?: string };
      try { read = await client.readAnswer(ref); failed = 0; } catch { if (++failed >= MAX_FAILED_LOOKS) break; continue; }
      if (read.state === 'open') continue;
      // Reading an answer took the question away, whatever the answer turns out to be.
      const ours = asked;
      asked = undefined;
      doneAsking(team, label, ctx.env, ours);
      if (read.state !== 'answered') return;
      const decision = readAnswer(key, team, host, agent, ref, read.sealed, askedAt, now());
      // Nothing that opens as this question's answer: as no answer, and the harness's own question stands.
      if (!decision) return;
      // A question that didn't carry all it asks about is only refused from elsewhere: nothing is allowed unseen.
      if (sent.cut && decision !== 'deny') return;
      // "Always" that was never offered allows this once.
      ctx.out(JSON.stringify(hookDecision(decision, sent.cut ? undefined : rule)));
      return;
    }
  } catch { /* the harness's own question stands */ } finally {
    if (asked && team !== undefined) {
      try { doneAsking(team, label, ctx.env, asked); } catch { /* left */ }
      // Not left for someone to answer once nothing waits for it.
      if (client) await Promise.race([client.withdrawQuestion(asked.ref).catch(() => undefined), new Promise((r) => setTimeout(r, 5_000).unref())]);
    }
    if (ctx.io.hookInput === undefined) { process.removeListener('SIGTERM', end); process.removeListener('SIGINT', end); }
    await client?.close().catch(() => undefined);
  }
}

// ---- the person's side, on a machine paired with the one that asks -------------------------------

/** A question as this machine reads it: opened, or why it can't be. */
interface Shown { agent: string; name: string; host: string; ref: string; asked_at: string; expires_at: string; question?: QuestionBody; unread?: string; /** Asked on this machine, which answers at its terminal. */ here?: boolean }

/** The agent's own name, from what the service calls it (`<owner>-<name>`). */
const nameOf = (agent: string, me: string) => (agent.startsWith(`${me}-`) ? agent.slice(me.length + 1) : agent);

function open(ctx: Ctx, team: string, me: string, q: AgentQuestion): Shown {
  const base = { agent: q.agent, name: nameOf(q.agent, me), host: q.host, ref: q.ref, asked_at: q.asked_at, expires_at: q.expires_at };
  if (!HOST_NAME.test(q.host) || !REF.test(q.ref)) return { ...base, unread: 'it isn\'t one this konnect can read' };
  const here = ownCode(team, q.host, ctx.env) !== undefined;
  const code = pairedCode(team, q.host, ctx.env);
  if (!code) return { ...base, unread: `this machine isn't paired with ${printable(q.host)}: pair it once with konnect host pair ${printable(q.host)} <code>` };
  try { return { ...base, ...(here ? { here } : {}), question: openQuestion(keyOf(code, team, q.host), team, q.host, q.agent, q.ref, q.sealed) }; } catch {
    return { ...base, unread: `it doesn't open with the code this machine keeps for ${printable(q.host)}: pair again with konnect host pair ${printable(q.host)} <code>` };
  }
}

const indented = (text: string) => printable(text).split('\n').map((l) => `      ${l}`).join('\n');
/** As much of a question's word as is shown: enough to tell it from the others, and to answer it by. */
const SHOWN_REF = 8;
const MIN_REF = 6;

/** What a question asks, as lines: the tool, what it is to run with, where, and what isn't shown. */
function asked(b: QuestionBody): string[] {
  return [
    indented(b.input),
    ...(b.cut ? [`    (${b.cut} more character${b.cut === 1 ? '' : 's'} not shown: answer at the machine to allow)`] : []),
    ...(b.cwd ? [`    in ${printable(b.cwd)}`] : []),
  ];
}

function lines(q: Shown, now: number): string {
  const head = `${printable(q.name)} on ${printable(q.host)}, ${ago(q.asked_at, now)}`;
  if (!q.question) return `${head}: asks something, and ${q.unread}`;
  const b = q.question;
  const short = q.ref.slice(0, SHOWN_REF);
  return [
    `${head}: asks leave to use ${printable(b.tool)}`,
    ...asked(b),
    q.here ? `    asked on this machine: answer at its terminal (konnect agent attach ${printable(q.name)}), or from a machine or phone paired with it (ref ${short})`
      : b.cut ? `    konnect agent answer ${printable(q.name)} ${short} deny` : `    konnect agent answer ${printable(q.name)} ${short} allow | deny${b.always ? ` | always (${printable(b.always)})` : ''}`,
  ].join('\n');
}

/** `konnect agent questions`. */
export async function questions(ctx: Ctx, rest: string[]): Promise<void> {
  if (rest.length) throw new UsageError(`konnect agent questions: unknown ${printable(rest.join(' '))}`);
  const team = ctx.team();
  const client = await ctx.open(team);
  try {
    const all = (await client.questions()).map((q) => open(ctx, team, client.me.actor, q));
    const now = ctx.io.now?.() ?? Date.now();
    ctx.print(all.map((q) => ({ agent: q.name, machine: q.host, ref: q.ref, asked_at: q.asked_at, expires_at: q.expires_at, ...(q.question ? { tool: q.question.tool, input: q.question.input, ...(q.question.cut ? { cut: q.question.cut } : {}), ...(q.question.cwd ? { cwd: q.question.cwd } : {}), ...(q.question.always ? { always: q.question.always } : {}) } : { unread: q.unread }) })),
      () => (all.length ? all.map((q) => lines(q, now)).join('\n\n') : `None of your agents in team ${team} is asking anything.`));
  } finally { await client.close(); }
}

/**
 * `konnect agent answer <agent> <ref> allow|deny|always [--on <machine>]`: the answer to one
 * question, named by its word as konnect agent questions shows it (or more of it), never to
 * whichever happens to wait. Not for a question asked on this machine: that one is answered at
 * its terminal, and from elsewhere means another machine or a phone paired with this one.
 */
export async function answer(ctx: Ctx, rest: string[]): Promise<void> {
  const usage = 'konnect agent answer <agent> <ref> allow|deny|always [--on <machine>]';
  const [name, ref, said, ...more] = rest;
  if (name === undefined || ref === undefined || said === undefined || more.length) throw new UsageError(`${usage}: name the agent, the question and your answer; konnect agent questions lists what waits, each with its ref`);
  if (!DECISIONS.includes(said as Decision)) throw new UsageError(`${usage}: ${printable(said)} isn't an answer`);
  if (!/^[0-9a-f]{6,32}$/.test(ref)) throw new UsageError(`${usage}: ${printable(ref)} isn't a question's ref: give it as konnect agent questions shows it, its first ${MIN_REF} characters at least`);
  const decision = said as Decision;
  const on = ctx.args.on !== undefined ? checkHost(ctx.args.on) : undefined;
  const team = ctx.team();
  const client = await ctx.open(team);
  try {
    const mine = (await client.questions()).filter((q) => (nameOf(q.agent, client.me.actor) === name || q.agent === name) && (on === undefined || q.host === on));
    const named = mine.filter((q) => typeof q.ref === 'string' && q.ref.startsWith(ref));
    if (!named.length) throw new Refused(`your agent ${printable(name)} has no question ${ref} waiting${on ? ` on ${on}` : ''}: it was answered, taken back, or waited over an hour. konnect agent questions lists what waits`);
    if (named.length > 1) throw new Refused(`your agent ${printable(name)} has ${named.length} questions that begin ${ref}: give more of the one you mean, as konnect agent questions --json shows it`);
    // Asked on this machine: the code here is the machine's own, which whatever runs here can read. Answered at its terminal.
    if (HOST_NAME.test(named[0].host) && ownCode(team, named[0].host, ctx.env) !== undefined) {
      throw new Refused(`that question was asked on this machine (${named[0].host}): answer it at the agent's own terminal here (konnect agent attach ${printable(name)}), or from another machine or a phone paired with this one`);
    }
    const q = open(ctx, team, client.me.actor, named[0]);
    if (!q.question) throw new Refused(`your agent ${printable(name)} asks something on ${printable(q.host)}, and ${q.unread}`);
    const b = q.question;
    if (b.cut && decision !== 'deny') throw new Refused(`that question doesn't show all it asks about (${b.cut} more character${b.cut === 1 ? '' : 's'}): answer at the machine to allow it, or deny it from here`);
    if (decision === 'always' && !b.always) throw new Refused(`always isn't offered for this question (${printable(b.tool)}): answer allow, for this once, or deny`);
    const code = pairingCode(team, q.host, ctx.env);
    if (!code) throw new Refused(`this machine isn't paired with ${printable(q.host)}: pair it once with konnect host pair ${printable(q.host)} <code>`);
    const sealed = sealAnswer(keyOf(code, team, q.host), team, q.host, q.agent, q.ref, decision, ctx.io.now?.() ?? Date.now());
    await client.answerQuestion(q.agent, q.ref, sealed);
    const left = mine.length - 1;
    ctx.print({ agent: q.name, machine: q.host, ref: q.ref, tool: b.tool, input: b.input, ...(b.cut ? { cut: b.cut } : {}), ...(b.cwd ? { cwd: b.cwd } : {}), ...(decision === 'always' ? { always: b.always } : {}), answered: decision, waiting: left }, () => [
      `Answered ${decision}: ${printable(q.name)} on ${printable(q.host)}, ${printable(b.tool)}`,
      ...asked(b),
      ...(decision === 'always' ? [`    always: ${printable(b.always!)}`] : []),
      'If it was answered at its own terminal first, that answer stands.',
      ...(left ? [`It has ${left} more waiting: konnect agent questions`] : []),
    ].join('\n'));
  } finally { await client.close(); }
}
