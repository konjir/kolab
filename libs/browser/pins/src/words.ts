/**
 * How pins are put in words and chosen (docs/plans/konnect-pins.md): a pin's title, when it ends,
 * the end dates the popover offers, and whether the strip is hidden. Pure, so the tests read them
 * without a page.
 */
import type { Pin } from './api.ts';

/** A label is at most this many characters (the server's LABEL_MAX). */
export const LABEL_MAX = 80;

/** What a pin is called where there is room for one line: its label, else its message's first line. */
export function pinTitle(p: Pick<Pin, 'label' | 'message'>): string {
  if (p.label) return p.label;
  const first = p.message.message.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  // A line of markdown read as words: its heading's and list's marks, and a link's address, left out.
  return first.replace(/^(#{1,6}\s+|[-*+]\s+|>\s*)/, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]{1,3}/g, '');
}

/** The pins still pinned at `now`: those with no end date, or one after it. */
export const livePins = <P extends Pick<Pin, 'until'>>(pins: readonly P[], now = Date.now()): P[] => pins.filter((p) => !p.until || Date.parse(p.until) > now);

/** The end dates the popover offers: an hour, a day, a week, a date, or never. */
export const UNTIL_CHOICES = [
  { key: 'never', label: 'Never' },
  { key: '1h', label: 'In an hour' },
  { key: '1d', label: 'In a day' },
  { key: '1w', label: 'In a week' },
  { key: 'date', label: 'On a date…' },
] as const;
export type UntilChoice = typeof UNTIL_CHOICES[number]['key'];

/** A date input's value (`YYYY-MM-DD`) for a time, in the person's own time zone. */
export const dateValue = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * What a choice sends as `until`: null for never, a length from now (the server counts it), or the
 * end of the date chosen, in the person's own time zone, as a time. A date not after today is undefined: none chosen yet.
 */
export function untilOf(choice: UntilChoice, date: string, now = Date.now()): string | null | undefined {
  if (choice === 'never') return null;
  if (choice !== 'date') return choice;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return undefined;
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999).getTime();
  return end > now ? new Date(end).toISOString() : undefined;
}

/** When a pin ends, as briefly as a line has room for: `15:00` today, `Fri` this week, else `24 Dec`. */
export function untilShort(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  if (dateValue(t) === dateValue(now)) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (t - now < 6 * 86_400_000) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}

/**
 * Whether the strip stays hidden: the person hid it (×) when the newest pin was `hiddenAt` (a pin's
 * id, which sorts by when it was pinned), and nothing has been pinned since. A pin unpinned or
 * ended never brings it back; a new one does.
 */
export const stripHidden = (pins: readonly Pick<Pin, 'id'>[], hiddenAt: string | null | undefined) => !!hiddenAt && pins.every((p) => p.id <= hiddenAt);

/** Where the person's choice to hide a conversation's strip is kept in the browser. */
export const hiddenKey = (team: string, to: string) => `konnect.pins-hidden:${team}:${to}`;

/** The newest pin's id, which the strip is hidden at. */
export const newestId = (pins: readonly Pick<Pin, 'id'>[]) => pins.reduce<string | undefined>((m, p) => (m === undefined || p.id > m ? p.id : m), undefined);
