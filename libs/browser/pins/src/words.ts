/**
 * How pins are put in words (docs/plans/konnect-pins.md): a pin's title, and whether the strip is
 * hidden. Pure, so the tests read them without a page.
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

/**
 * Whether the strip stays hidden: the person hid it (×) when the newest pin was `hiddenAt` (a pin's
 * id, which sorts by when it was pinned), and nothing has been pinned since. A pin unpinned never
 * brings it back; a new one does.
 */
export const stripHidden = (pins: readonly Pick<Pin, 'id'>[], hiddenAt: string | null | undefined) => !!hiddenAt && pins.every((p) => p.id <= hiddenAt);

/** Where the person's choice to hide a conversation's strip is kept in the browser. */
export const hiddenKey = (team: string, to: string) => `konnect.pins-hidden:${team}:${to}`;

/** The newest pin's id, which the strip is hidden at. */
export const newestId = (pins: readonly Pick<Pin, 'id'>[]) => pins.reduce<string | undefined>((m, p) => (m === undefined || p.id > m ? p.id : m), undefined);
