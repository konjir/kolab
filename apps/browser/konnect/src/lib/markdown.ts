/**
 * Agents write markdown; this reads it into a tree that Markdown.svelte draws as elements. The
 * reading is marked's (its lexer alone, GitHub's flavor): paragraphs, headings, lists nested to any
 * depth with whatever they hold (a code block inside a numbered step, a wrapped line), task lists,
 * fenced and indented code, quotes, tables, rules, and inline **bold**, *italic*, ~~struck~~,
 * `code`, [links](https://…) and bare addresses. An underscore inside a word is a letter
 * (`read_channel_messages`), and emphasis nests (code or a link inside bold).
 *
 * Nothing in a message is read as HTML: marked's renderer is never used, a tag stays the words it
 * was written as, and a picture is a link to it (the app loads none from another site). Links are
 * `http` and `https` only; any other stays as written. The tree is konnect's own, so nothing but
 * this file knows the parser.
 */
import { Lexer, type Token, type Tokens } from 'marked';

export type Align = 'left' | 'center' | 'right' | null;

export type Inline =
  | { type: 'text'; text: string } | { type: 'code'; text: string } | { type: 'br' }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  /** `text`: its label in plain words; `auto`: a bare address, which gave it no label of its own. */
  | { type: 'link'; href: string; text: string; auto: boolean; children: Inline[] };

/** A list's item: `checked` only for a task (`- [ ]`, `- [x]`). */
export interface ListItem { checked?: boolean; blocks: Block[] }

export type Block =
  | { type: 'p'; children: Inline[] } | { type: 'h'; level: number; children: Inline[] } | { type: 'code'; text: string; lang: string }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] } | { type: 'quote'; blocks: Block[] }
  | { type: 'hr' } | { type: 'table'; head: Inline[][]; align: Align[]; rows: Inline[][][] };

export interface MarkdownOptions {
  /** A line's end inside a paragraph breaks the line, as a chat message means it; without it, lines join (a document). */
  breaks?: boolean;
}

const LINK = /^https?:\/\//i;

/** Inline nodes in plain words: what a link's label says. */
export const plainOf = (nodes: Inline[]): string =>
  nodes.map((n) => (n.type === 'text' || n.type === 'code' ? n.text : n.type === 'br' ? ' ' : plainOf(n.children))).join('');

function inlinesOf(tokens: Token[] | undefined): Inline[] {
  const out: Inline[] = [];
  const push = (n: Inline) => {
    const last = out.at(-1);
    if (n.type === 'text' && last?.type === 'text') last.text += n.text;
    else if (n.type !== 'text' || n.text) out.push(n);
  };
  const words = (text: string) => push({ type: 'text', text });
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'text': {
        const inner = (t as Tokens.Text).tokens;
        if (inner?.length) inlinesOf(inner).forEach(push); else words(t.text as string);
        break;
      }
      case 'escape': words(t.text as string); break;
      case 'codespan': push({ type: 'code', text: t.text as string }); break;
      case 'br': push({ type: 'br' }); break;
      case 'strong': case 'em': case 'del': push({ type: t.type, children: inlinesOf((t as Tokens.Strong).tokens) }); break;
      case 'link': {
        const link = t as Tokens.Link & { autolink?: boolean };
        if (!LINK.test(link.href)) { words(link.raw); break; }
        const children = inlinesOf(link.tokens);
        push({ type: 'link', href: link.href, text: plainOf(children) || link.href, auto: !!link.autolink, children });
        break;
      }
      case 'image': {
        const image = t as Tokens.Image;
        if (!LINK.test(image.href)) { words(image.raw); break; }
        const label = image.text || image.href;
        push({ type: 'link', href: image.href, text: label, auto: false, children: [{ type: 'text', text: label }] });
        break;
      }
      // A tag, or anything this doesn't know: the words it was written as.
      default: words(t.raw);
    }
  }
  return out;
}

function blocksFrom(tokens: Token[]): Block[] {
  const out: Block[] = [];
  const para = (children: Inline[]) => { if (children.length) out.push({ type: 'p', children }); };
  for (const t of tokens) {
    switch (t.type) {
      case 'space': case 'checkbox': break;
      case 'paragraph': case 'text': {
        const inner = (t as Tokens.Paragraph | Tokens.Text).tokens;
        para(inner ? inlinesOf(inner) : [{ type: 'text', text: (t as Tokens.Text).text }]);
        break;
      }
      case 'heading': out.push({ type: 'h', level: (t as Tokens.Heading).depth, children: inlinesOf((t as Tokens.Heading).tokens) }); break;
      case 'code': out.push({ type: 'code', text: (t as Tokens.Code).text, lang: ((t as Tokens.Code).lang ?? '').trim().split(/\s+/)[0] ?? '' }); break;
      case 'list': {
        const list = t as Tokens.List;
        out.push({
          type: 'list', ordered: list.ordered, start: typeof list.start === 'number' ? list.start : 1,
          items: list.items.map((i) => ({ ...(i.task ? { checked: !!i.checked } : {}), blocks: blocksFrom(i.tokens) })),
        });
        break;
      }
      case 'blockquote': out.push({ type: 'quote', blocks: blocksFrom((t as Tokens.Blockquote).tokens) }); break;
      case 'hr': out.push({ type: 'hr' }); break;
      case 'table': {
        const table = t as Tokens.Table;
        out.push({
          type: 'table', head: table.header.map((c) => inlinesOf(c.tokens)), align: table.align,
          rows: table.rows.map((r) => table.header.map((_, c) => inlinesOf(r[c]?.tokens))),
        });
        break;
      }
      // A link's definition (`[1]: https://…`) is shown, where markdown would hide it: in a chat it is usually the only place the address is.
      case 'def': {
        const def = t as Tokens.Def;
        para(LINK.test(def.href)
          ? [{ type: 'text', text: `[${def.tag}]: ` }, { type: 'link', href: def.href, text: def.href, auto: true, children: [{ type: 'text', text: def.href }] }]
          : [{ type: 'text', text: def.raw.trim() }]);
        break;
      }
      // A block of HTML, or anything this doesn't know: the words it was written as.
      default: para([{ type: 'text', text: t.raw.trim() }]);
    }
  }
  return out;
}

/** Markdown into blocks. Text marked can't read is one paragraph, as written. */
export function blocksOf(src: string, opts: MarkdownOptions = {}): Block[] {
  if (typeof src !== 'string' || !src.trim()) return [];
  try {
    return blocksFrom(Lexer.lex(src.replace(/\r\n?/g, '\n'), { gfm: true, breaks: !!opts.breaks }));
  } catch {
    return [{ type: 'p', children: [{ type: 'text', text: src }] }];
  }
}
