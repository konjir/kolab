/**
 * Agents write markdown; this draws the common part of it, with no dependency: paragraphs,
 * headings, `-`/`*`/`1.` lists (nested by their indent), ``` fenced code, > quotes, tables (a header
 * row, then a `|---|:-:|` rule, its colons aligning each column), `---` rules, and inline **bold**,
 * *italic*, `code` and [links](https://…). Links open in a new tab. Anything else shows as
 * written: nothing in a message is read as HTML (Markdown.svelte draws these as elements). Ported
 * from konnect's Expo app's src/markdown.tsx.
 */

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { type: 'p'; text: string } | { type: 'h'; level: number; text: string } | { type: 'code'; text: string; lang: string }
  | { type: 'li'; ordered: boolean; n: number; text: string; depth: number } | { type: 'quote'; text: string }
  | { type: 'hr' } | { type: 'table'; head: string[]; align: Align[]; rows: string[][] };

/** A table's row, `| a | b |` or `a | b`, into its cells; a `\|` stays in its cell. */
export function cellsOf(line: string): string[] {
  const t = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}
const RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const alignOf = (c: string): Align => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null);
/** How deep a list item is: every two spaces (or a tab) of indent, one level, at most four. */
const depthOf = (indent: string) => Math.min(4, Math.floor(indent.replace(/\t/g, '  ').length / 2));

/** Markdown into blocks, line by line. */
export function blocksOf(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  const flush = () => { if (para.length) out.push({ type: 'p', text: para.join(' ') }); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^```/.test(line)) {
      flush();
      const lang = line.slice(3).trim().split(/\s+/)[0] ?? '';
      const code: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) code.push(lines[i]!);
      out.push({ type: 'code', text: code.join('\n'), lang });
      continue;
    }
    let m: RegExpExecArray | null;
    if (!line.trim()) { flush(); continue; }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) { flush(); out.push({ type: 'h', level: m[1]!.length, text: m[2]! }); continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push({ type: 'hr' }); continue; }
    // A table: a row with a | and, under it, a rule of as many columns.
    if (line.includes('|') && i + 1 < lines.length && RULE.test(lines[i + 1]!)) {
      const head = cellsOf(line);
      const rule = cellsOf(lines[i + 1]!);
      if (rule.length === head.length) {
        flush();
        const rows: string[][] = [];
        for (i += 2; i < lines.length && lines[i]!.includes('|') && lines[i]!.trim(); i++) {
          const cells = cellsOf(lines[i]!);
          rows.push(head.map((_, c) => cells[c] ?? ''));
        }
        i--;
        out.push({ type: 'table', head, align: rule.map(alignOf), rows });
        continue;
      }
    }
    if ((m = /^(\s*)[-*+]\s+(.*)$/.exec(line))) { flush(); out.push({ type: 'li', ordered: false, n: 0, text: m[2]!, depth: depthOf(m[1]!) }); continue; }
    if ((m = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line))) { flush(); out.push({ type: 'li', ordered: true, n: Number(m[2]), text: m[3]!, depth: depthOf(m[1]!) }); continue; }
    if ((m = /^>\s?(.*)$/.exec(line))) { flush(); out.push({ type: 'quote', text: m[1]! }); continue; }
    para.push(line.trim());
  }
  flush();
  return out;
}

export type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean; href?: string };

/** Inline markdown into spans. */
export function spansOf(text: string): Span[] {
  const out: Span[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    const t = m[0];
    if (m[1]) out.push({ text: t.slice(1, -1), code: true });
    else if (m[2]) out.push({ text: t.slice(2, -2), bold: true });
    else if (m[3]) out.push({ text: t.slice(1, -1), italic: true });
    else out.push({ text: /^\[([^\]]+)\]/.exec(t)![1]!, href: m[5] });
    last = m.index! + t.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
