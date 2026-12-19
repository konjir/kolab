/**
 * Cursor pagination and size limits (W2.21, P13, D71). A list is read in pages: each a stable sort
 * on a key that ends in a unique id, read with a keyset (the rows after the last one shown), so an
 * insert between two pages neither repeats nor skips a row that was already there. A cursor is
 * opaque to its reader: the list it belongs to and the last row's key, base64url-encoded JSON.
 */
import { createHash } from 'node:crypto';
import {
  MAX_TEXT, PAGE_DEFAULT, PAGE_MAX, textLength,
} from '@konjir/types';

/** A request over one of konnect's limits, or a cursor that isn't one server gave for that list. Nothing was written. */
export class LimitError extends Error { name = 'LimitError'; }

/** What a list's caller asks for: where to start (a `next` it was given) and how many. */
export interface PageOpts { cursor?: string | null; limit?: number | null }
/**
 * A conversation's page as its caller asks for it: as PageOpts, or centred on the message `around`,
 * or the messages newer than the message `after` (pageBothWays).
 */
export interface AroundOpts extends PageOpts { around?: string | null; after?: string | null }

/** The page size asked for, checked: PAGE_DEFAULT by default, at most PAGE_MAX. */
export function pageSize(limit?: number | null): number {
  if (limit === undefined || limit === null) return PAGE_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1) throw new LimitError(`limit is a whole number from 1 to ${PAGE_MAX}`);
  return Math.min(limit, PAGE_MAX);
}

/**
 * What each part of a list's sort key is, so a cursor's key is checked against it before it
 * reaches the database: `ts`, a timestamp as Postgres writes it (`2026-10-22 18:14:13.123456+00`),
 * or `infinity` or `-infinity`; `int`,
 * a whole number from 0 that fits Postgres's `int`; `text`, a string of at most 2,048 characters
 * with no NUL, which Postgres can't store in text.
 */
export type KeySlot = 'ts' | 'int' | 'text';

/** The largest Postgres `int`: an `int` key part above it is refused, not sent to be cast. */
export const MAX_INT_KEY = 2_147_483_647;

const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?(Z|[+-](\d{2})(?::?(\d{2}))?(?::?(\d{2}))?)?$/;

/**
 * A timestamp Postgres reads back exactly as it wrote it: its date and time in range, and its
 * offset's hours (at most 15, as Postgres allows), minutes and seconds; or either infinity.
 */
export function isTimestamp(v: string): boolean {
  if (v === 'infinity' || v === '-infinity') return true;
  const m = TIMESTAMP.exec(v);
  if (!m) return false;
  const [y, mo, d, h, mi, s, oh, om, os] = [m[1], m[2], m[3], m[4], m[5], m[6], m[9], m[10], m[11]].map((x) => (x === undefined ? 0 : Number(x)));
  return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate() && h <= 23 && mi <= 59 && s <= 59
    && oh <= 15 && om <= 59 && os <= 59;
}

function slotHolds(slot: KeySlot, v: unknown): boolean {
  switch (slot) {
    case 'ts': return typeof v === 'string' && isTimestamp(v);
    case 'int': return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_INT_KEY;
    case 'text': return typeof v === 'string' && v.length <= 2048 && !v.includes('\u0000');
  }
}

/**
 * A list's name for its cursors, bound to the filters it was read with (W2.21): a cursor one
 * list gave, under some filters, is refused by the same list under others, the layer included.
 */
export function scoped(list: string, filters: Record<string, unknown>): string {
  const keys = Object.keys(filters).filter((k) => filters[k] !== undefined && filters[k] !== null).sort();
  const json = JSON.stringify(keys.map((k) => [k, filters[k]]));
  return `${list}~${createHash('sha256').update(json).digest('base64url').slice(0, 12)}`;
}

/** A cursor for `list`, after the row whose sort key is `key`. */
export function cursorFor(list: string, key: unknown[]): string {
  return Buffer.from(JSON.stringify([list, ...key])).toString('base64url');
}

const INVALID = 'invalid cursor: that isn\'t one this list gave. Pass the next it returned, unchanged, with the same filters, or leave cursor out to start again';

/**
 * The sort key a cursor for `list` carries, each part checked against `slots`; undefined for the
 * first page. Anything else (another list's, one given under other filters, a tampered one, or
 * a part of the wrong shape) is refused with "invalid cursor", before any of it is read.
 */
export function keyOf(list: string, cursor: string | null | undefined, slots: KeySlot[]): unknown[] | undefined {
  if (cursor === undefined || cursor === null || cursor === '') return undefined;
  if (typeof cursor !== 'string' || cursor.length > 8192) throw new LimitError(INVALID);
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { parsed = undefined; }
  if (!Array.isArray(parsed) || parsed[0] !== list || parsed.length !== slots.length + 1
      || slots.some((slot, i) => !slotHolds(slot, parsed[i + 1]))) {
    throw new LimitError(INVALID);
  }
  return parsed.slice(1);
}

/**
 * One page of rows read with `limit + 1` (the extra one only says there is more): the first
 * `limit`, and the cursor after the last of them, or null on the last page.
 */
export function pageOf<T>(rows: T[], limit: number, list: string, key: (r: T) => unknown[]): { rows: T[]; next: string | null } {
  if (rows.length <= limit) return { rows, next: null };
  const shown = rows.slice(0, limit);
  return { rows: shown, next: cursorFor(list, key(shown[shown.length - 1])) };
}

/**
 * Which way a conversation's rows are read from a message id (pageBothWays): `<` the older ones,
 * newest first; `>` the newer ones, oldest first; `=` that message alone.
 */
export type Toward = '<' | '>' | '=';
/** A conversation's rows from `id` (all of them for null, newest first), `toward` as Toward says, at most `n`. */
export type ReadToward<R> = (toward: Toward, id: string | null, n: number) => Promise<R[]>;

/** The list a cursor toward newer rows belongs to: its own, so it is never taken for one toward older rows. */
const newerList = (list: string) => `${list}+newer`;

/**
 * One page of a conversation's messages, newest first, keyed by their ids (ULIDs, which sort as
 * they were sent), read with `read`:
 *
 * - with neither `around` nor `cursor`, the newest `size`, and `next` for the older ones;
 * - with `cursor` a `next`, the `size` older than it, and `next` again;
 * - with `around` a message's id, a page centred on it: that message, up to half of `size` older
 *   and the rest newer (more of one side when the other has fewer), with `next` toward older and
 *   `newer` toward newer, each null when there are none;
 * - with `cursor` a `newer`, the `size` newer than it, with `newer` again and `next` from the
 *   oldest of them.
 *
 * - with `after` a message's id, the `size` messages just newer than it, as a `newer` cursor reads
 *   them: `newer` again when there are more, and `next` from the oldest of them (an open screen
 *   asking for what came since the newest it holds; 1.1 of docs/plans/konnect-streamline.md).
 *
 * `newer` is there only when `around`, `after` or a `newer` was given, so a list read as before
 * answers as before. `missing` is the refusal for an `around` or an `after` (`what`) that names no
 * message of the conversation.
 */
export async function pageBothWays<R extends { id: string }>(
  read: ReadToward<R>, list: string, page: AroundOpts, size: number, missing: (what: 'around' | 'after') => Error,
): Promise<{ rows: R[]; next: string | null; newer?: string | null }> {
  const around = page.around === undefined || page.around === null ? null : page.around;
  const after = page.after === undefined || page.after === null ? null : page.after;
  const cursor = page.cursor !== undefined && page.cursor !== null && page.cursor !== '';
  if (after !== null) {
    if (around !== null) throw new LimitError('give after or around, not both: after reads what is newer than a message, around opens the conversation at one');
    if (cursor) throw new LimitError('give after or cursor, not both: after reads what is newer than a message, and its newer pages on from there');
    if (typeof after !== 'string' || !after || after.length > 2048 || after.includes('\u0000')) throw missing('after');
    const [from] = await read('=', after, 1);
    if (!from) throw missing('after');
    return newerThan(read, list, after, size);
  }
  if (around !== null) {
    if (cursor) throw new LimitError('give around or cursor, not both: around opens a conversation at a message, and its next and newer page on from there');
    if (typeof around !== 'string' || !around || around.length > 2048 || around.includes('\u0000')) throw missing('around');
    const [at] = await read('=', around, 1);
    if (!at) throw missing('around');
    const older = await read('<', around, size);
    const later = await read('>', around, size);
    // Half each side, the older side the larger when size is even, and what one side lacks to the other.
    const wantNewer = Math.floor((size - 1) / 2);
    const takeNewer = Math.min(later.length, wantNewer + Math.max(0, size - 1 - wantNewer - older.length));
    const takeOlder = Math.min(older.length, size - 1 - takeNewer);
    const rows = [...later.slice(0, takeNewer).reverse(), at, ...older.slice(0, takeOlder)];
    return {
      rows,
      next: older.length > takeOlder ? cursorFor(list, [rows[rows.length - 1].id]) : null,
      newer: later.length > takeNewer ? cursorFor(newerList(list), [rows[0].id]) : null,
    };
  }
  const toNewer = directedKeyOf(list, page.cursor);
  if (toNewer?.newer) return newerThan(read, list, toNewer.id, size);
  const { rows, next } = pageOf(await read('<', toNewer?.id ?? null, size + 1), size, list, (r) => [r.id]);
  return { rows, next };
}

/** The `size` messages just newer than `id`, newest first, with `next` from the oldest of them and `newer` when there are more (pageBothWays). */
async function newerThan<R extends { id: string }>(read: ReadToward<R>, list: string, id: string, size: number): Promise<{ rows: R[]; next: string | null; newer: string | null }> {
  const later = await read('>', id, size + 1);
  const rows = later.slice(0, size).reverse();
  return {
    rows,
    next: rows.length ? cursorFor(list, [rows[rows.length - 1].id]) : null,
    newer: later.length > size ? cursorFor(newerList(list), [rows[0].id]) : null,
  };
}

/**
 * A conversation's messages around the one `at` (which `read` must find): it, up to `newer` newer
 * and `older` older, newest first, with the cursors pageBothWays gives under `list`: `next` toward
 * the older ones, `newer` toward the newer ones, each null when there are none. So a client reads on
 * from a window with the conversation's own list, as from a page opened `around` the message
 * (konjir_list_activity's windows).
 */
export async function windowAround<R extends { id: string }>(
  read: ReadToward<R>, list: string, at: R, newer: number, older: number,
): Promise<{ rows: R[]; next: string | null; newer: string | null }> {
  // One more each way than shown, to say whether there are more.
  return windowOf(list, at, await read('<', at.id, older + 1), await read('>', at.id, newer + 1), newer, older);
}

/**
 * windowAround's window from rows read already: `before`, the messages older than `at`, newest
 * first, at least `older` + 1 of them when there are; `after`, those newer, oldest first, at least
 * `newer` + 1 when there are. So one query reads the windows of many rows (activityPage).
 */
export function windowOf<R extends { id: string }>(
  list: string, at: R, before: R[], after: R[], newer: number, older: number,
): { rows: R[]; next: string | null; newer: string | null } {
  const rows = [...after.slice(0, newer).reverse(), at, ...before.slice(0, older)];
  return {
    rows,
    next: before.length > older ? cursorFor(list, [rows[rows.length - 1].id]) : null,
    newer: after.length > newer ? cursorFor(newerList(list), [rows[0].id]) : null,
  };
}

/** The id a conversation's cursor carries, and whether it pages toward newer messages (pageBothWays); undefined for the first page. */
function directedKeyOf(list: string, cursor: string | null | undefined): { id: string; newer: boolean } | undefined {
  if (cursor === undefined || cursor === null || cursor === '') return undefined;
  try {
    return { id: keyOf(list, cursor, ['text'])![0] as string, newer: false };
  } catch (e) {
    if (!(e instanceof LimitError)) throw e;
  }
  return { id: keyOf(newerList(list), cursor, ['text'])![0] as string, newer: true };
}

/** Refuses a text over `max` characters, naming what it is. */
export function checkText(what: string, text: string | null | undefined, max = MAX_TEXT) {
  if (typeof text !== 'string') return;
  const n = textLength(text);
  if (n > max) throw new LimitError(`${what} is ${n.toLocaleString('en')} characters; the limit is ${max.toLocaleString('en')}. Shorten it${max === MAX_TEXT ? ', or link to the detail by address' : ''}`);
}
