/**
 * The composer's side of references (docs/plans/konnect-references.md, "In the composer"): the
 * field stays a plain `<textarea>`, and a reference written into it, `[title](link)`, behaves as one
 * thing: Backspace just after it deletes it whole, and the caret never rests inside its address.
 * Pure: the composer applies what these give back.
 */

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
