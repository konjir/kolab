/**
 * A conversation's messages as its screen shows them (from konnect's Expo app's
 * src/team/thread.ts and routes.ts): which start a group (another sender, more than a minute
 * after the one before, or another day), the day's label, a message's nonce, what a reply quotes,
 * a list's short time, and whether a message is long enough to show folded.
 */
import type { Msg } from '@konjir/konnect-client';

/** A message on screen: konnect's, or one being sent (`pending`), shown at once and reconciled with konnect's answer. */
/** A message as shown; one this page is sending carries the uploads it is sent with (`uploads`), its own words (`words`) and what it answers (`answers`), for Retry. */
export interface ShownMsg extends Msg { capped?: boolean; pending?: 'sending' | 'failed'; uploads?: string[]; words?: string; answers?: Msg }

const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** Whether `m` starts a group after `before` (oldest first): another sender, more than a minute later, or another day. */
export const startsGroup = (m: Pick<Msg, 'from' | 'sent_at'>, before: Pick<Msg, 'from' | 'sent_at'> | undefined) =>
  !before || before.from !== m.from || Date.parse(m.sent_at) - Date.parse(before.sent_at) > 60_000 || dayOf(before.sent_at) !== dayOf(m.sent_at);

/** Whether `m` is the first of its day after `before` (oldest first): a day's separator goes above it. */
export const startsDay = (m: Pick<Msg, 'sent_at'>, before: Pick<Msg, 'sent_at'> | undefined) => !before || dayOf(before.sent_at) !== dayOf(m.sent_at);

/** A day separator's words: Today, Yesterday, else the weekday and date. */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayOf(iso) === dayOf(now.toISOString())) return 'Today';
  if (dayOf(iso) === dayOf(yesterday.toISOString())) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

/** A message's time of day. */
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** A list's time: the time of day today, else the day and month. */
export function shortWhen(iso: string | undefined, now = new Date()): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * A message's nonce, which is also its id on screen until konnect's answer: a ULID's shape (time,
 * then randomness, Crockford base 32), within konnect's 1 to 100 characters of [A-Za-z0-9._:-].
 */
export function nonce(now = Date.now()): string {
  const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let time = '';
  for (let t = now, i = 0; i < 10; i++, t = Math.floor(t / 32)) time = B32[t % 32] + time;
  let rand = '';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  for (const b of bytes) rand += B32[b % 32];
  return time + rand;
}

/** What a reply quotes, or a list shows of a message: its start, on one line. */
export const quoteOf = (text: string, max = 100) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** A message of more lines than this, as an 80-character column would wrap it, shows folded (MessageList), with Show more. */
export const LONG_LINES = 40;

/**
 * Whether a message is long: by its text, never by measuring it on screen, so a row's height is
 * known as it is drawn and nothing moves afterwards. A folded message shows about twenty-five lines, so
 * one that counts as long always has more to show.
 */
export function isLong(text: string, lines = LONG_LINES): boolean {
  if (text.length > lines * 80) return true;
  let n = 0;
  for (const line of text.split('\n')) {
    n += Math.max(1, Math.ceil(line.length / 80));
    if (n > lines) return true;
  }
  return false;
}
