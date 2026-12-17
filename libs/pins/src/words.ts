/**
 * A pin's label and its end date as they are given (by a tool's arguments, the app, the command
 * line) and as they are kept. Pure, so a client can check what it sends as the module will.
 */

/** A label is at most this many characters. */
export const LABEL_MAX = 80;
/** A pin's end date is at most this far ahead. */
export const UNTIL_MAX_MS = 366 * 24 * 60 * 60_000;

/** Why a label or an end date is refused. */
export class PinWordsError extends Error {
  override name = 'PinWordsError';
}

/**
 * A label as kept: on one line, without what hides or reorders text, trimmed; null for none (empty,
 * or null). Longer than LABEL_MAX characters is refused, never cut: the person shortens it.
 */
export function labelOf(given: unknown): string | null {
  if (given === null || given === undefined) return null;
  if (typeof given !== 'string') throw new PinWordsError('a label is text');
  // eslint-disable-next-line no-control-regex
  const line = given.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!line) return null;
  const n = [...line].length;
  if (n > LABEL_MAX) throw new PinWordsError(`a label is at most ${LABEL_MAX} characters, and this one is ${n}`);
  return line;
}

const UNIT_MS: Record<string, number> = { m: 60_000, min: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };

/**
 * An end date as given: a time (ISO 8601, `2026-12-24T17:00:00Z`; a day alone, `2026-12-24`, is
 * its end, in UTC), a length from now (`30m`, `2h`, `1d`, `1w`), or none (`never`, empty, null),
 * which keeps it pinned until someone unpins it. It is after now, and at most UNTIL_MAX_MS ahead.
 */
export function untilOf(given: unknown, now: number): Date | null {
  if (given === null || given === undefined) return null;
  if (typeof given !== 'string') throw new PinWordsError('until is a time (ISO 8601), a length from now such as 2h, 1d or 1w, or never');
  const g = given.trim().toLowerCase();
  if (!g || g === 'never' || g === 'none') return null;
  let at: number;
  const length = /^(\d{1,4})\s*(m|min|h|d|w)$/.exec(g);
  if (length) at = now + Number(length[1]) * UNIT_MS[length[2]!]!;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(g)) at = Date.parse(`${g}T23:59:59.999Z`);
  else if (/^\d{4}-\d{2}-\d{2}t/.test(g)) at = Date.parse(given.trim());
  else throw new PinWordsError(`until is a time (ISO 8601), a length from now such as 2h, 1d or 1w, or never, not ${JSON.stringify(given.slice(0, 40))}`);
  if (!Number.isFinite(at)) throw new PinWordsError(`${JSON.stringify(given.slice(0, 40))} is no time`);
  if (at <= now) throw new PinWordsError('until is in the past: a pin ends after now');
  if (at - now > UNTIL_MAX_MS) throw new PinWordsError('until is at most a year ahead: leave it out to keep the pin until someone unpins it');
  return new Date(at);
}
