/**
 * A question one of the person's agents asks from a machine, answered from the phone
 * (docs/plans/konnect-feature-gaps.md, phase 9): the agent's harness is about to do something it
 * must ask about, nobody is at its terminal, and konnect on that machine leaves the question with
 * konnect's server, sealed with the machine's pairing code. The person is told, reads it here and
 * answers Allow, Deny or Always; the answer goes back sealed the same way.
 *
 * - konjir_list_questions {}: { questions }, each { agent, host, ref, sealed, asked_at, expires_at }.
 * - konjir_answer_question { agent, ref, sealed }: { answered: true }, once.
 *
 * The server never reads what is asked and can't answer it: it holds sealed text. So nothing it
 * says about a question is shown as the question. The agent, the machine and the ref it gives say
 * only which key to try and what the sealed text must be bound to; the tool, its input, the folder
 * and what Always would allow come from the opened text alone, and one that doesn't open with this
 * phone's code for that machine, or opens as something else, is shown as unreadable, with nothing
 * to press.
 *
 * As with pairing (hosts.ts), this is the phone's alone: a browser keeps no code, so it opens
 * nothing and says where to answer. What was opened lives in the screen that shows it, never in
 * the query cache, a route, a log or an error's words; an answer is sealed afresh each time.
 */
import type { Client } from '@modelcontextprotocol/client';
import { callNew, hasTool, KolabRefused } from './api';
import { CAN_PAIR, HOST_NAME, keyKept, type Mine } from './hosts';
import { SEALED, seal, unseal } from '@/seal';

/** A question that waits, as the server lists it: where it is from, and the sealed text. */
export interface Waiting { agent: string; host: string; ref: string; sealed: string; asked_at: string; expires_at: string }

/** An agent as the server names one in a question: its member name or its label. */
const AGENT = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
/** What names one question: the word konnect on the machine made for it, 32 lowercase hex, as the server and the command line take it. */
export const REF = /^[0-9a-f]{32}$/;
const time = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : undefined);

/** A question as the server lists it, or nothing when it isn't one: a name that is none, or text that isn't sealed. */
export function readWaiting(q: unknown): Waiting | undefined {
  if (!q || typeof q !== 'object') return undefined;
  const w = q as Record<string, unknown>;
  const [asked_at, expires_at] = [time(w.asked_at), time(w.expires_at)];
  if (typeof w.agent !== 'string' || !AGENT.test(w.agent) || typeof w.host !== 'string' || !HOST_NAME.test(w.host)) return undefined;
  if (typeof w.ref !== 'string' || !REF.test(w.ref) || typeof w.sealed !== 'string' || !SEALED.test(w.sealed) || !asked_at || !expires_at) return undefined;
  return { agent: w.agent, host: w.host, ref: w.ref, sealed: w.sealed, asked_at, expires_at };
}

export const questionsApi = (client: Client) => ({
  /** Whether this server keeps questions at all. */
  has: () => hasTool(client, 'konjir_list_questions'),
  list: async () => { const { questions } = await callNew<{ questions?: unknown }>(client, 'konjir_list_questions', {}); return (Array.isArray(questions) ? questions : []).flatMap((q) => readWaiting(q) ?? []); },
  answer: (agent: string, ref: string, sealed: string) => callNew<{ answered?: boolean }>(client, 'konjir_answer_question', { agent, ref, sealed }),
});
export type QuestionsApi = ReturnType<typeof questionsApi>;

/** What a sealed question is: one agent's, from one machine in one team, under its own word. As the command line binds it. */
export const questionBound = (team: string, host: string, agent: string, ref: string) => `konnect question v1\n${team}\n${host}\n${agent}\n${ref}`;
/** What a sealed answer is: the answer to that one question. */
export const questionAnswerBound = (team: string, host: string, agent: string, ref: string) => `konnect question answer v1\n${team}\n${host}\n${agent}\n${ref}`;

/** The most of a tool's input a question carries. */
export const MAX_QUESTION_INPUT = 2_000;
const MAX_TOOL = 200, MAX_CWD = 2_000, MAX_ALWAYS = 2_000;

/** What was asked, as the machine sealed it. */
export interface Asked {
  tool: string; input: string; cwd?: string; always?: string; at: string;
  /** How many characters of the tool's input the question doesn't carry; absent when it carries all of it. */
  cut?: number;
}
export type Decision = 'allow' | 'deny' | 'always';

/**
 * Text from a machine, as the phone shows it: no control characters but a new line and a tab, and
 * none of the marks that reorder or hide text (a command must read as what will run).
 */
export const cleaned = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, '');
const oneLine = (s: string) => cleaned(s).replace(/\s+/g, ' ').trim();

const BODY_KEYS = ['v', 'ref', 'tool', 'input', 'cwd', 'always', 'cut', 'at'];

/** The opened text as a question, or nothing: every part of the right kind and size, and its own word the one it was listed under. */
export function readAsked(text: string, ref: string): Asked | undefined {
  let b: unknown;
  try { b = JSON.parse(text); } catch { return undefined; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return undefined;
  const q = b as Record<string, unknown>;
  if (Object.keys(q).some((k) => !BODY_KEYS.includes(k))) return undefined;
  if (q.v !== 1 || q.ref !== ref || !REF.test(ref)) return undefined;
  if (q.cut !== undefined && (typeof q.cut !== 'number' || !Number.isSafeInteger(q.cut) || q.cut < 0)) return undefined;
  if (typeof q.tool !== 'string' || !q.tool.trim() || q.tool.length > MAX_TOOL) return undefined;
  if (typeof q.input !== 'string' || [...q.input].length > MAX_QUESTION_INPUT) return undefined;
  if (q.cwd !== undefined && (typeof q.cwd !== 'string' || q.cwd.length > MAX_CWD)) return undefined;
  if (q.always !== undefined && (typeof q.always !== 'string' || !q.always.trim() || q.always.length > MAX_ALWAYS)) return undefined;
  const at = time(q.at);
  if (!at) return undefined;
  return {
    tool: oneLine(q.tool), input: cleaned(q.input), at,
    ...(typeof q.cwd === 'string' && q.cwd.trim() ? { cwd: oneLine(q.cwd) } : {}),
    ...(typeof q.always === 'string' ? { always: oneLine(q.always) } : {}),
    ...(typeof q.cut === 'number' && q.cut > 0 ? { cut: q.cut } : {}),
  };
}

/** A count with its noun, as it is said. */
export const counted = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * A tool's input as the card shows it, so that nothing in it is pushed out of sight by emptiness:
 * a run of blank lines (more than one, or any at its start or end) is one line that says how
 * many, as is a long run of spaces inside a line. With it, how long the input is, said under it.
 */
export function shownInput(input: string): { text: string; size: string } {
  const lines = input.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i]!.trim() !== '') { out.push(lines[i]!.replace(/[ \t]{16,}/g, (run) => ` [${counted(run.length, 'space')}] `)); i++; continue; }
    let j = i;
    while (j < lines.length && lines[j]!.trim() === '') j++;
    const n = j - i;
    out.push(n > 1 || i === 0 || j === lines.length ? `[${counted(n, 'blank line')}]` : '');
    i = j;
  }
  return { text: input === '' ? '' : out.join('\n'), size: `${counted([...input].length, 'character')}, ${counted(lines.length, 'line')}` };
}

/** Said of a question that carries only part of what it asks about: it is allowed where all of it can be read. */
export const cutWords = (cut: number) => `${counted(cut, 'more character is', 'more characters are')} not shown. Allow it at the machine, where you can read all of it.`;

/** A question as this phone can show it: read; from a machine it isn't paired with; one its code doesn't open; or a browser, which opens none. */
export type Opened = { state: 'read'; asked: Asked } | { state: 'unpaired' } | { state: 'unreadable' } | { state: 'web' };

/** Opens a question with this phone's code for its machine. Never throws, and says nothing of why one didn't open. */
export async function openQuestion(m: Mine, w: Waiting): Promise<Opened> {
  if (!CAN_PAIR) return { state: 'web' };
  let key: Uint8Array | undefined;
  try { key = await keyKept(m, w.host); } catch { return { state: 'unreadable' }; }
  if (!key) return { state: 'unpaired' };
  try {
    const asked = readAsked(unseal(key, w.sealed, questionBound(m.team, w.host, w.agent, w.ref)), w.ref);
    return asked ? { state: 'read', asked } : { state: 'unreadable' };
  } catch { return { state: 'unreadable' }; }
}

/** Something to tell the person about a question, in words written for them. */
export class QuestionSaid extends Error {}

/**
 * Answers a question: sealed here, with this phone's code for the machine, as the answer to that
 * one question. `answered`, or `gone` when it was answered already, withdrawn or has run out.
 */
export async function answerQuestion(api: QuestionsApi, m: Mine, w: Waiting, decision: Decision, now = new Date()): Promise<'answered' | 'gone'> {
  if (!REF.test(w.ref)) throw new QuestionSaid('That isn\'t a question.');
  const key = await keyKept(m, w.host);
  if (!key) throw new QuestionSaid(`This phone isn't paired with ${w.host}. Pair it under You, Machines, to answer.`);
  const sealed = seal(key, JSON.stringify({ v: 1, ref: w.ref, decision, at: now.toISOString() }), questionAnswerBound(m.team, w.host, w.agent, w.ref));
  try { await api.answer(w.agent, w.ref, sealed); return 'answered'; } catch (e) {
    if (e instanceof KolabRefused && /already|answered|no (such )?question|no longer|gone|withdrawn|expired|ran out/i.test(e.message)) return 'gone';
    throw e;
  }
}

/** How long konnect on the machine waits for an answer from elsewhere before it leaves the question to the harness's own prompt. */
export const HOOK_WAITS_MS = 10 * 60_000;

const span = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return 'under a minute';
  const min = Math.round(s / 60);
  return min === 1 ? '1 minute' : `${min} minutes`;
};

/** How long ago it was asked. */
export const askedAgo = (w: Waiting, now = Date.now()) => { const ms = now - Date.parse(w.asked_at); return ms < 60_000 ? 'Asked just now' : `Asked ${span(ms)} ago`; };

/**
 * What the time left means: while konnect on the machine still waits, how long it does; after
 * that, that the agent's harness asks at its own terminal and an answer from here may come too
 * late, and when the question goes.
 */
export function leftWords(w: Waiting, now = Date.now()): string {
  const waits = Date.parse(w.asked_at) + HOOK_WAITS_MS - now;
  const goes = Date.parse(w.expires_at) - now;
  if (goes <= 0) return 'This question has run out: its agent asks at its own terminal now.';
  if (waits > 0) return `konnect on ${w.host} waits ${span(Math.min(waits, goes))} more for an answer from here. After that the agent's harness asks at its own terminal.`;
  return `konnect on ${w.host} waits ten minutes, and has likely stopped: the agent's harness asks at its own terminal now, and an answer from here may come too late. The question goes in ${span(goes)}.`;
}

/** Said in a browser, which opens no question. */
export const WEB_ANSWERS = 'Answer it in konnect\'s phone app, or on a machine paired with that one with konnect agent answer <agent> <ref> allow|deny|always, the ref as konnect agent questions shows it: a browser keeps no machine\'s code, so it can\'t read the question.';

/** What an error answering says, for a person: konnect's own words as they are, the server's without its tools' names. */
export function questionProblem(e: unknown): string {
  if (e instanceof QuestionSaid) return e.message;
  const said = e instanceof Error ? e.message : String(e);
  return said.replace(/^[A-Z][A-Za-z]*Error: /, '').replace(/\s*\(?konjir_[a-z_]+\)?/g, '').replace(/ Read the message and adjust the request\.$/, '').trim() || 'That didn\'t work. Try again.';
}
