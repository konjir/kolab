/**
 * A pin's label as it is given (by a tool's arguments, the app, the command line) and as it is
 * kept. Pure, so a client can check what it sends as the module will.
 */

/** A label is at most this many characters. */
export const LABEL_MAX = 80;

/** Why a label is refused. */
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
