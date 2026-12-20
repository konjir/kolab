/**
 * What a message's text points at, as konnect's app draws it (docs/plans/konnect-references.md,
 * "In a message"). Pure: no Svelte, no request.
 *
 * A reference is an app link to an item of a registered kind (@konjir/items' ItemKinds: only links
 * to the installation's origin, in the reader's team), written bare or as a markdown link,
 * `[Deploy runbook](https://konnect.example.com/hub/artifacts/01J…)`, or a channel's `#name` when
 * the team has a channel so called. Inside a sentence it is drawn as a chip; on a line of its own,
 * as a card, unless the message has more than MAX_CARDS of those, when each is a chip. A `📎` line
 * just above a card's line is the server's caption for it (an artifact posted, a file sent) and
 * isn't drawn. Nothing inside a ``` fence is a reference.
 */
import { ItemKinds, type ItemKind, type LinkScope } from '@konjir/items';

/** One reference in a text: what it names, and where it is. */
export interface Ref {
  kind: string;
  /** A channel's name; an artifact's or an upload's id. */
  id: string;
  /** An artifact's `?v=n`. */
  version: number | null;
  /** The link as konjir_read_items takes it; a channel's `#name`. */
  link: string;
  /** The label a markdown link gave it, as written (unescaped): the title when it was written. */
  label?: string;
  /** Its text as written: `[label](link)`, the bare link, or `#name`. */
  raw: string;
  start: number;
  end: number;
}

/** A text cut at its references: words, and the references between them. */
export type Piece = string | Ref;

/** A message's words as blocks: text (drawn with its references inline), and the cards between. */
export type Block = { type: 'text'; text: string } | { type: 'card'; ref: Ref };

/** A message with more references on lines of their own than this draws them all as chips. */
export const MAX_CARDS = 3;

/** A channel's `#name` wherever it stands alone: not inside a word, a link or an entity (`a#b`, `/x#y`, `&#35;`). */
const TAG = /(?<![\w&/#])#([a-z0-9][a-z0-9-]{0,39})(?![\w-])/g;

/** A markdown label's text as written: its `\[`, `\]` and `\\` read as the characters. */
const unescape = (s: string) => s.replace(/\\([\\[\]])/g, '$1');

export class References {
  readonly kinds: ItemKinds;
  private readonly channels: ReadonlySet<string>;

  /** `kinds`: the kinds the app has; `scope`: the installation's origin and the reader's team; `channels`: the team's channels' names. */
  constructor(kinds: ItemKinds | ItemKind[], readonly scope: LinkScope, channels: Iterable<string> = []) {
    this.kinds = kinds instanceof ItemKinds ? kinds : new ItemKinds(kinds);
    this.channels = new Set(channels);
  }

  /** What one link names, given as a markdown link's address (with its label), or undefined. A channel's only when the team has it. */
  parse(link: string, label?: string): Ref | undefined {
    const r = this.kinds.parse(link, this.scope);
    if (!r || r.link !== link.trim()) return undefined;
    if (r.kind === 'channel' && !this.channels.has(r.id)) return undefined;
    return { kind: r.kind, id: r.id, version: r.version, link: r.link, ...(label !== undefined ? { label } : {}), raw: link, start: 0, end: link.length };
  }

  /** Every reference in `text`, in order, none inside another; none inside code (a ``` fence, or `inline code`), which stays as written. */
  find(text: string): Ref[] {
    if (typeof text !== 'string' || !text) return [];
    const code = codeIn(text);
    const found: Ref[] = [];
    for (const r of this.kinds.scan(text, this.scope)) {
      if (r.kind === 'channel' && !this.channels.has(r.id)) continue;
      found.push(widen(text, { kind: r.kind, id: r.id, version: r.version, link: r.link, raw: r.link, start: r.index, end: r.index + r.link.length }));
    }
    for (const m of text.matchAll(TAG)) {
      if (!this.channels.has(m[1]!)) continue;
      found.push({ kind: 'channel', id: m[1]!, version: null, link: m[0], raw: m[0], start: m.index!, end: m.index! + m[0].length });
    }
    found.sort((a, b) => a.start - b.start || b.end - a.end);
    const out: Ref[] = [];
    for (const r of found) {
      if (code.some(([a, b]) => r.start < b && r.end > a)) continue;
      if (!out.length || r.start >= out.at(-1)!.end) out.push(r);
    }
    return out;
  }

  /** `text` cut at its references, for drawing them inline. */
  inline(text: string): Piece[] {
    const out: Piece[] = [];
    let at = 0;
    for (const r of this.find(text)) {
      if (r.start > at) out.push(text.slice(at, r.start));
      out.push(r);
      at = r.end;
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }

  /** The links a text's references read (konjir_read_items), each once: not channels', which the app knows. */
  links(text: string): string[] {
    return [...new Set(this.find(text).filter((r) => r.kind !== 'channel').map((r) => r.link))];
  }

  /**
   * A message's words as blocks: each reference on a line of its own (not a channel, not in a
   * fence) a card, with the `📎` line just above it left out; the rest text. More than `max` such
   * references, and none is a card.
   */
  layout(text: string, max = MAX_CARDS): Block[] {
    if (typeof text !== 'string' || !text) return [];
    const fences = fenced(text);
    const cards = this.find(text).filter((r) => r.kind !== 'channel' && !fences.some(([a, b]) => r.start >= a && r.start < b) && ownLine(text, r));
    if (!cards.length || cards.length > max) return blank(text) ? [] : [{ type: 'text', text: tidy(text) }];
    const out: Block[] = [];
    let at = 0;
    for (const r of cards) {
      const lineStart = text.lastIndexOf('\n', r.start - 1) + 1;
      const next = text.indexOf('\n', r.end);
      let before = text.slice(at, lineStart);
      // The server's caption, `📎 Title · kind` or `📎 name · size`, on the line above.
      const lines = before.replace(/\n$/, '').split('\n');
      if (lines.at(-1)?.trimStart().startsWith('📎')) before = lines.slice(0, -1).join('\n');
      if (!blank(before)) out.push({ type: 'text', text: tidy(before) });
      out.push({ type: 'card', ref: r });
      at = next < 0 ? text.length : next + 1;
    }
    const rest = text.slice(at);
    if (!blank(rest)) out.push({ type: 'text', text: tidy(rest) });
    return out;
  }
}

const blank = (s: string) => !s.trim();
/** A block's text without the blank lines around it. */
const tidy = (s: string) => s.replace(/^(\s*\n)+/, '').trimEnd();

/** Whether nothing but spaces shares the reference's line. */
function ownLine(text: string, r: Ref): boolean {
  const lineStart = text.lastIndexOf('\n', r.start - 1) + 1;
  const next = text.indexOf('\n', r.end);
  return blank(text.slice(lineStart, r.start)) && blank(text.slice(r.end, next < 0 ? text.length : next));
}

/** Where ``` fences are in a text: [start, end) of each, an unclosed one to the end. */
function fenced(text: string): [number, number][] {
  const out: [number, number][] = [];
  let open = -1;
  let at = 0;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      if (open < 0) open = at;
      else { out.push([open, at + line.length]); open = -1; }
    }
    at += line.length + 1;
  }
  if (open >= 0) out.push([open, text.length]);
  return out;
}

/** Where code is in a text: its ``` fences, and its `inline code` outside them, as [start, end). */
function codeIn(text: string): [number, number][] {
  const fences = fenced(text);
  const out = [...fences];
  for (const m of text.matchAll(/(`+)[^\n]*?[^`\n]\1(?!`)/g)) {
    const at = m.index!;
    if (!fences.some(([a, b]) => at >= a && at < b)) out.push([at, at + m[0].length]);
  }
  return out;
}

/** A link that is a markdown link's address: the reference is the whole `[label](link)`, its label read. */
function widen(text: string, r: Ref): Ref {
  if (text.slice(r.start - 2, r.start) !== '](' || text[r.end] !== ')') return r;
  // Back from the `]` to its unescaped `[`, on the same line.
  let i = r.start - 3;
  for (; i >= 0; i--) {
    const c = text[i]!;
    if (c === '\n') return r;
    if ((c === '[' || c === ']') && !escaped(text, i)) break;
  }
  if (i < 0 || text[i] !== '[') return r;
  const label = text.slice(i + 1, r.start - 2);
  if (!label.trim()) return r;
  return { ...r, label: unescape(label), raw: text.slice(i, r.end + 1), start: i, end: r.end + 1 };
}

/** Whether the character at `i` follows an odd number of backslashes. */
function escaped(text: string, i: number): boolean {
  let n = 0;
  for (let j = i - 1; j >= 0 && text[j] === '\\'; j--) n++;
  return n % 2 === 1;
}
