/**
 * The addresses in a person's message. konnect shows what a person wrote as they wrote it, with
 * no markdown, but an `http` or `https` address written out is a link all the same (RefText).
 * Pure.
 *
 * An address runs to the next space, less what ends the sentence around it: a full stop, a comma
 * or a quote after it, and a bracket that closes one opened before it (`(see https://a.b/c)`),
 * though not one of its own (`https://en.wikipedia.org/wiki/A_(b)`).
 */

/** A text cut at its addresses: words, and the addresses between them. */
export type UrlPiece = string | { href: string };

const URL = /(?<![\w@/.-])https?:\/\/[^\s<>"`]+/gi;
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** `url` without what follows it in its sentence. */
function trimmed(url: string): string {
  let end = url.length;
  for (;;) {
    const c = url[end - 1]!;
    if ('.,;:!?\'*_~'.includes(c)) { end--; continue; }
    const open = CLOSERS[c];
    if (open) {
      const body = url.slice(0, end);
      if (body.split(c).length > body.split(open).length) { end--; continue; }
    }
    return url.slice(0, end);
  }
}

/** `text` cut at the addresses written out in it. */
export function urlsIn(text: string): UrlPiece[] {
  if (typeof text !== 'string' || !text) return [];
  const out: UrlPiece[] = [];
  let at = 0;
  for (const m of text.matchAll(URL)) {
    const href = trimmed(m[0]);
    // An address has a host: `http://` alone, or `https://.`, is words.
    if (!/^https?:\/\/[^\s/?#.][^\s/?#]*/i.test(href)) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({ href });
    at = m.index + href.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
