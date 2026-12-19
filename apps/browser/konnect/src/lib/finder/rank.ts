/**
 * The finder's Go to (docs/plans/konnect-streamline.md, 3): every channel, followed or not, every
 * person and every agent, ranked together in one list from what the app holds. Pure: the finder
 * gives it the team's channels and its directory's entries (`entriesOf(directoryOf(…))`), and the
 * conversations opened lately.
 *
 * A row matches when a name of its has what is typed, any case: a channel's name; a member's actor,
 * handle and display name; and, for an agent, its owner's name, so an owner's name finds their
 * agents. Rows are ordered by how they match (the whole name, its start, the start of a word in it,
 * anywhere; an agent found by its owner's name counts as anywhere), then those opened lately, the
 * latest first, then by name. No fuzzy matching, so what Enter opens is predictable. `#` first keeps
 * channels, `@` first people and agents, as the message box reads them.
 */
import type { Channel, Member } from '@konjir/types';
import { displayOf, handleOf } from '../names.ts';
import type { DirectoryEntry } from '../people.ts';

/** At most this many rows of Go to. */
export const GO_TO_MAX = 7;

/** A conversation's key, as recents keep it: `channel:general`, `dm:bo`. */
export type ConversationKey = `channel:${string}` | `dm:${string}`;

export type Target =
  | { kind: 'channel'; key: ConversationKey; name: string; channel: Channel }
  /** A person or an agent; `left` for someone no longer in the team who has a conversation here. */
  | { kind: 'person' | 'agent'; key: ConversationKey; name: string; actor: string; entry: DirectoryEntry; owner?: string; left: boolean };

/** How a row matches, best first. */
export const Match = { Whole: 0, Start: 1, Word: 2, Anywhere: 3 } as const;
export type Match = (typeof Match)[keyof typeof Match];

/**
 * Names lowercased, kept by the name itself: a re-read of the team that changes only a count
 * lowercases nothing again.
 */
const lowered = new Map<string, string>();
export function lower(s: string): string {
  let l = lowered.get(s);
  if (l === undefined) {
    if (lowered.size > 20_000) lowered.clear();
    l = s.toLowerCase();
    lowered.set(s, l);
  }
  return l;
}

const WORD = /[-_./ ]/;

/** How `name` has `q` (lowercase), if it does. */
export function matchOf(name: string, q: string): Match | undefined {
  const n = lower(name);
  if (n === q) return Match.Whole;
  if (n.startsWith(q)) return Match.Start;
  let at = n.indexOf(q);
  if (at < 0) return undefined;
  for (; at >= 0; at = n.indexOf(q, at + 1)) if (at > 0 && WORD.test(n[at - 1]!)) return Match.Word;
  return Match.Anywhere;
}

/** What is typed, as Go to reads it: `#` keeps channels, `@` members, and the rest is what is looked for. */
export function readQuery(typed: string): { q: string; only?: 'channels' | 'members' } {
  const t = typed.trim();
  const only = t.startsWith('#') ? 'channels' as const : t.startsWith('@') ? 'members' as const : undefined;
  return { q: (only ? t.slice(1) : t).trim().toLowerCase(), only };
}

/** Every channel and every member a person can open, as Go to's targets. */
export function targetsOf(channels: readonly Channel[], entries: readonly DirectoryEntry[]): Target[] {
  const out: Target[] = channels.map((c) => ({ kind: 'channel', key: `channel:${c.channel}`, name: c.channel, channel: c }));
  for (const e of entries) {
    const m = e.member;
    const agent = m?.kind === 'agent';
    out.push({ kind: agent ? 'agent' : 'person', key: `dm:${e.actor}`, name: m ? displayOf(m) : e.actor, actor: e.actor, entry: e, owner: agent ? (m.owner ?? undefined) : undefined, left: !m });
  }
  return out;
}

/** A target's own names, and its owner's for an agent. */
function namesOf(t: Target): { own: string[]; owner?: string } {
  if (t.kind === 'channel') return { own: [t.name] };
  const m: Member | undefined = t.entry.member;
  return { own: m ? [m.actor, handleOf(m), displayOf(m)] : [t.actor], owner: t.owner };
}

/** How a target matches `q`, by its best name; an agent found by its owner's name alone, anywhere. */
export function rankOf(t: Target, q: string): Match | undefined {
  const { own, owner } = namesOf(t);
  let best: Match | undefined;
  for (const n of own) {
    const m = matchOf(n, q);
    if (m !== undefined && (best === undefined || m < best)) best = m;
  }
  if (best === undefined && owner && matchOf(owner, q) !== undefined) best = Match.Anywhere;
  return best;
}

/**
 * Go to's rows for what is typed: at most `max`, best first. `recent` is the conversations opened
 * lately, the latest first; `me`, the person, who is never a row. Nothing typed, no rows.
 */
export function rank(targets: readonly Target[], typed: string, opts: { recent?: readonly string[]; me?: string; max?: number } = {}): Target[] {
  const { q, only } = readQuery(typed);
  if (!q && !only) return [];
  const recency = new Map((opts.recent ?? []).map((k, i) => [k, i]));
  const scored: { t: Target; m: Match; r: number }[] = [];
  for (const t of targets) {
    if (only === 'channels' && t.kind !== 'channel') continue;
    if (only === 'members' && t.kind === 'channel') continue;
    if (t.kind !== 'channel' && t.actor === opts.me) continue;
    const m = q ? rankOf(t, q) : Match.Anywhere;
    if (m === undefined) continue;
    scored.push({ t, m, r: recency.get(t.key) ?? Infinity });
  }
  scored.sort((a, b) => a.m - b.m || a.r - b.r || lower(a.t.name).localeCompare(lower(b.t.name)));
  return scored.slice(0, opts.max ?? GO_TO_MAX).map((s) => s.t);
}
