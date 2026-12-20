/**
 * The composer's side of references (docs/plans/konnect-references.md, "In the composer"): the
 * field stays a plain `<textarea>`, and a reference written into it, `[title](link)`, behaves as one
 * thing: Backspace just after it deletes it whole, and the caret never rests inside its address.
 * Pure: the composer applies what these give back.
 */
import type { Item } from '@konjir/items';

/** A markdown link to an http(s) address: its label (with `\[`, `\]` escaped) and its address. */
const MD_LINK = /\[(?:[^[\]\\\n]|\\.)+\]\(https?:\/\/[^\s()]+\)/g;

/** Each markdown link in a text: where it starts, where its address starts (after `(`), and where it ends (after `)`). */
export function linksIn(text: string): { start: number; address: number; end: number }[] {
  const out: { start: number; address: number; end: number }[] = [];
  for (const m of text.matchAll(MD_LINK)) {
    const start = m.index!;
    out.push({ start, address: start + m[0].lastIndexOf('](') + 2, end: start + m[0].length });
  }
  return out;
}

/** Backspace at `cursor`, just after a `[…](…)`: the text without it, and where the caret goes; else undefined. */
export function deleteRefBefore(text: string, cursor: number): { text: string; cursor: number } | undefined {
  const l = linksIn(text).find((x) => x.end === cursor);
  return l ? { text: text.slice(0, l.start) + text.slice(cursor), cursor: l.start } : undefined;
}

/**
 * Where the caret goes when it would land inside a reference's address: just after the reference
 * (`toward` end: typing on, a click, the right arrow), or just before the address's `(`, after its
 * label (start: the left arrow). Elsewhere, where it is.
 */
export function caretOutside(text: string, cursor: number, toward: 'start' | 'end' = 'end'): number {
  const l = linksIn(text).find((x) => cursor >= x.address && cursor < x.end);
  if (!l) return cursor;
  return toward === 'end' ? l.end : l.address - 2;
}

/** `text` with [start, end) replaced by `insert` and a space (none if one follows already); and where the caret goes, after them. */
export function insertRef(text: string, start: number, end: number, insert: string): { text: string; cursor: number } {
  const after = text.slice(end);
  const spaced = /^\s/.test(after) ? insert : `${insert} `;
  const next = text.slice(0, start) + spaced + after;
  return { text: next, cursor: start + insert.length + 1 };
}

/** A channel's name as konjir_make_channel takes it: the picker offers Create #name only for one. */
export const NEW_CHANNEL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The picker's last row, Create #name: a channel's item that is not made yet. */
export type CreateRow = Item & { creates: true };

export const createRow = (name: string): CreateRow => ({ kind: 'channel', id: name, title: name, href: '', ref: `#${name}`, where: null, by: null, at: '', glyph: 'channel', creates: true });

/** Whether a picked row is Create #name, whose channel the composer makes before it puts `#name` in. */
export const isCreateRow = (item: Item): item is CreateRow => (item as Partial<CreateRow>).creates === true;
