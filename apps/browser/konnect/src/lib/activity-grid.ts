/**
 * Activity's grid (docs/plans/konnect-activity-grid.md), the parts that are plain functions: a
 * conversation's loaded stretches of messages and how they join, what a row says of when and how,
 * the gap between two cards, and where a row starts.
 *
 * A conversation's messages are loaded in stretches (`Piece`), each a run of its messages with none
 * missing between them, newest first, with what lies past either end: a cursor of the conversation's
 * own list (konjir_list_channel_messages, konjir_list_messages), `around` a message when that end is
 * known to be stale (new messages may have come since), or null at the conversation's end. Each
 * row's window is one; two that share a message are one stretch, so every row of a conversation that
 * reaches a message shows the same cards, read once.
 */
import { ACTIVITY_CONTEXT, type Msg } from '@konjir/konnect-client';
import type { ActivityRow } from '@konjir/types';
import { isGone } from './names.ts';

/** What lies past one end of a stretch: read on with `cursor`, read `around` a message, or nothing (its end). */
export type Edge = { cursor: string } | { around: string } | null;

/** A stretch of a conversation's messages, by id, newest first, none missing between them. */
export interface Piece { ids: string[]; newer: Edge; older: Edge }

/**
 * Where a row of the grid is: a channel, the person's own direct conversation with a member, or
 * (`as`, from Search alone, and its replies) one of their own agents' with a member, which they read as its owner.
 */
export type GridConversation = { kind: 'channel'; name: string } | { kind: 'dm'; with: string; as?: string };

/**
 * A row of the grid: one of Activity's (the server's ActivityRow), or a search's `match`, made from a
 * result (search.ts's matchRow): its id `search:<message>`, anchored on the result, marking it alone;
 * or an `answer`, made so from one of a message's replies (answerRow).
 */
export type GridRow = Omit<ActivityRow, 'kind' | 'conversation' | 'message'> & { kind: ActivityRow['kind'] | 'match' | 'answer'; conversation: GridConversation; message: ActivityRow['message'] | Msg };

/**
 * Whether the person can answer a message of a conversation, wherever it is shown: not in a direct
 * conversation with a deleted account, where there is no one to answer, nor in one of their agents'
 * (`as`), which they read as its owner and have no part in.
 */
export const answerable = (c: GridConversation, m: { from: string; from_deleted?: boolean; to_deleted?: boolean }): boolean =>
  c.kind === 'channel' || (!c.as && !isGone(c.with, m.from === c.with ? m.from_deleted : m.to_deleted));

/** One of a message's replies as a row of the grid, for its Show context (RepliesList.svelte). */
export const answerRow = (m: Msg, conversation: GridConversation): GridRow =>
  ({ id: `answer:${m.id}`, kind: 'answer', conversation, anchor: m.id, marked: [m.id], by: m.from, at: m.sent_at, message: m });

/**
 * A conversation's key: `channel:<name>`, `dm:<member>`, or for one of the person's agents' with a
 * member, `as:<agent>\u0000<member>`, apart from the person's own with that member.
 */
export type ConvKey = `channel:${string}` | `dm:${string}` | `as:${string}`;
export const convKey = (c: GridConversation): ConvKey => (c.kind === 'channel' ? `channel:${c.name}` : c.as ? `as:${c.as}\u0000${c.with}` : `dm:${c.with}`);
/** What a key names: the conversation's kind and name (the member, for a DM), and the agent whose it is (`as`). */
export const convOf = (k: ConvKey): { kind: 'channel' | 'dm'; name: string; as?: string } => {
  const i = k.indexOf(':');
  const kind = k.slice(0, i);
  const rest = k.slice(i + 1);
  if (kind !== 'as') return { kind: kind as 'channel' | 'dm', name: rest };
  const j = rest.indexOf('\u0000');
  return { kind: 'dm', name: rest.slice(j + 1), as: rest.slice(0, j) };
};

const newest = (p: Piece) => p.ids[0]!;
const oldest = (p: Piece) => p.ids[p.ids.length - 1]!;

/** Whether two stretches of a conversation share a message: each has every message between its ends, so their spans meeting is enough. */
export const overlaps = (a: Piece, b: Piece) => a.ids.length > 0 && b.ids.length > 0 && oldest(a) <= newest(b) && oldest(b) <= newest(a);

/** Two stretches that overlap as one; `b` (the one just read) says what lies past an end they share. */
export function join(a: Piece, b: Piece): Piece {
  const ids = [...new Set([...a.ids, ...b.ids])].sort((x, y) => (x < y ? 1 : x > y ? -1 : 0));
  return {
    ids,
    newer: newest(a) > newest(b) ? a.newer : b.newer,
    older: oldest(a) < oldest(b) ? a.older : b.older,
  };
}

/** A conversation's stretches with `p` added: joined with every one it overlaps. */
export function addPiece(pieces: readonly Piece[], p: Piece): Piece[] {
  if (!p.ids.length) return [...pieces];
  let merged = p;
  const rest: Piece[] = [];
  for (const s of pieces) {
    if (overlaps(s, merged)) merged = join(s, merged);
    else rest.push(s);
  }
  return [...rest, merged];
}

/** The stretch that holds message `id`, if any. */
export const pieceWith = (pieces: readonly Piece[] | undefined, id: string) => pieces?.find((p) => p.ids.includes(id));

/** How long before now, short ("now", "5m", "2h", "3d"), and the date past a week. */
export function agoShort(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** How long before now, in words, for a screen reader ("2 hours ago"). */
export function agoLong(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  const n = (v: number, unit: string) => `${v} ${unit}${v === 1 ? '' : 's'} ago`;
  if (s < 60) return 'just now';
  if (s < 3600) return n(Math.floor(s / 60), 'minute');
  if (s < 86_400) return n(Math.floor(s / 3600), 'hour');
  if (s < 7 * 86_400) return n(Math.floor(s / 86_400), 'day');
  return `on ${new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;
}

/** What a row says its sender did. */
export const SAYS: Record<GridRow['kind'], string> = { mention: 'mentioned you', reply: 'replied to you', turn: 'wrote to you', match: 'wrote this', answer: 'replied' };

/** The gap a card divider shows between a newer card and the older one before it: none within an hour, hours within a day, else the older one's day. */
export function gapLabel(newerIso: string, olderIso: string, now = Date.now()): string | undefined {
  const gap = Date.parse(newerIso) - Date.parse(olderIso);
  if (gap <= 3_600_000) return undefined;
  if (gap < 86_400_000) return `${Math.floor(gap / 3_600_000)}h`;
  const d = new Date(olderIso);
  return now - d.getTime() < 6 * 86_400_000
    ? d.toLocaleDateString(undefined, { weekday: 'short' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * How far a row's mention card is from the row's right, its newest end: a third of the way in, or, where a card
 * takes most of the row (a phone's), so the cards either side of it peek in alike.
 */
export const insetFor = (rowWidth: number, cardWidth: number) => Math.max(12, Math.round(Math.min(rowWidth / 3, (rowWidth - cardWidth) / 2)));

/**
 * How many cards a row shows: as it opens, its mention and `open` either side; `step` more when it
 * is scrolled near an end; and at most `cap` at once (past it, the far end is let go, and shown
 * again if scrolled back to).
 */
export interface RowLimits { open: number; cap: number; step: number }
/**
 * A row's limits on a desk, where it opens with all its own window came with (ACTIVITY_CONTEXT),
 * and on a phone: there a card takes most of the row's width, so its cards are passed one at a
 * time, and each one drawn costs a slower machine more.
 */
export const ROW_LIMITS = {
  desk: { open: Math.max(ACTIVITY_CONTEXT.newer, ACTIVITY_CONTEXT.older), cap: 200, step: 50 },
  phone: { open: 3, cap: 60, step: 6 },
} as const satisfies Record<string, RowLimits>;

/**
 * The indexes of `ids` a row shows, from `from` (its newest shown; undefined, the newest) to `to`
 * (its oldest; undefined, the oldest).
 */
export function shownSpan(ids: readonly string[], from?: string, to?: string): [number, number] {
  const i0 = from === undefined ? 0 : Math.max(0, ids.indexOf(from));
  const i1 = to === undefined ? ids.length - 1 : ids.indexOf(to);
  return [i0, i1 < 0 ? ids.length - 1 : Math.max(i0, i1)];
}

/**
 * The indexes of its stretch's `ids` a row shows. As it opens, its mention (`anchor`) and `open`
 * cards either side, however long the stretch: every row of a conversation shares its stretch, and
 * a busy conversation's runs to hundreds of messages, which each of its rows would otherwise draw.
 * Once it has been scrolled to an end (`grown`), from `from` to `to` (shownSpan). At most `cap`
 * either way, the older end let go: a row at its newest end shows what comes in there.
 */
export function rowSpan(ids: readonly string[], anchor: string, view: { from?: string; to?: string; grown?: boolean } | undefined, { open, cap }: RowLimits = ROW_LIMITS.desk): [number, number] {
  let i0: number;
  let i1: number;
  if (view?.grown) [i0, i1] = shownSpan(ids, view.from, view.to);
  else {
    const a = Math.max(0, ids.indexOf(anchor));
    [i0, i1] = [Math.max(0, a - open), Math.min(ids.length - 1, a + open)];
  }
  return [i0, Math.max(i0, Math.min(i1, i0 + cap - 1))];
}

/**
 * A row's span grown by `step` toward `side` within `ids`, and at most `cap` long, the other end
 * let go: as `from` (undefined at the newest end of `ids`, so what comes in there later shows) and
 * `to` (always a message: what is read past the oldest end shows once the row is scrolled there).
 */
export function grow(ids: readonly string[], span: [number, number], side: 'newer' | 'older', { cap, step }: RowLimits = ROW_LIMITS.desk): { from?: string; to?: string; grown: true } {
  let [i0, i1] = span;
  if (side === 'newer') {
    i0 = Math.max(0, i0 - step);
    i1 = Math.min(i1, i0 + cap - 1);
  } else {
    i1 = Math.min(ids.length - 1, i1 + step);
    i0 = Math.max(i0, i1 - cap + 1);
  }
  return { from: i0 === 0 ? undefined : ids[i0], to: ids[i1], grown: true };
}
