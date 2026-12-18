/** How artifacts are put in words: their kinds, their sizes, and when. */
import { sizeOf, type ArtifactKind } from '@konjir/artifacts/kinds';
import type { GlyphName } from './glyphs.ts';

export { sizeOf };

/** A kind as people say it (the server's card says the same). */
export const KIND_WORDS: Record<ArtifactKind, string> = {
  markdown: 'document', code: 'code', html: 'page', svg: 'SVG', mermaid: 'diagram', table: 'table', image: 'image', pdf: 'PDF', file: 'file',
};

/** Each kind's icon. */
export const KIND_GLYPHS: Record<ArtifactKind, GlyphName> = {
  markdown: 'document', code: 'code', html: 'page', svg: 'image', mermaid: 'diagram', table: 'table', image: 'image', pdf: 'document', file: 'file',
};

/** How long ago, briefly: just now, 4 min ago, 3 h ago, 2 d ago, else the date. */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(iso).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}

/** A version's place: "v3", or "v1 of 3" for an older one. */
export const versionWords = (n: number, latest: number) => (n < latest ? `v${n} of ${latest}` : `v${n}`);

/** A text's first line worth showing, briefly. */
export function firstLine(text: string, max = 120): string {
  const line = text.split('\n').map((l) => l.replace(/^[#>*\-\s`]+/, '').trim()).find((l) => l.length > 0) ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** How long ago, as briefly as a card has room for: now, 4m, 3h, 2d, else the date. */
export function agoShort(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86_400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)}d`;
  return ago(iso, now);
}

/** A kind as a card's meta starts with it: "Document", "Code", "SVG". */
export const kindTitle = (kind: ArtifactKind) => KIND_WORDS[kind].charAt(0).toUpperCase() + KIND_WORDS[kind].slice(1);

/**
 * A document's line worth showing under its title on a card (its markdown taken away): the first that isn't a heading, a fence,
 * a table's rule or a horizontal rule, and doesn't only say the title again. None, nothing.
 */
export function previewLine(text: string, title: string, max = 120): string {
  const same = (l: string) => l.toLowerCase() === title.trim().toLowerCase();
  let fenced = false;
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    if (/^(```|~~~)/.test(l)) { fenced = !fenced; continue; }
    if (fenced || !l || /^#{1,6}\s/.test(l) || /^\|?\s*:?-{3,}/.test(l) || /^([-*_]\s*){3,}$/.test(l)) continue;
    const line = l.replace(/^([>*+-]|\d+[.)])\s+/, '').replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' · ').replace(/[*_`]/g, '').trim();
    if (!line || same(line)) continue;
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
  }
  return '';
}
