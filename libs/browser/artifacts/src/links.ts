/**
 * Artifacts' addresses in konnect's app, and the cards messages carry.
 *
 * A message refers to an artifact by its app link, `<origin>/<team>/artifacts/<id>[?v=<n>]`
 * (`@konjir/artifacts/kinds`' ARTIFACT_LINK). The server's own card ends a message as
 * `📎 Title · kind[ · vN]` or `📎 Updated Title to vN`, then the link on a line of its own: the app
 * draws a card in place of those two lines, and anything said before them stays. A link pasted
 * on a line of its own is drawn as a card too; one inside a sentence stays in it, and the card
 * goes below.
 *
 * On a desk the artifact opens in a panel beside the conversation, its state in the address
 * (`?artifact=<id>&v=<n>`); on a phone, and in a new tab, at its own page, `/<team>/artifacts/<id>`,
 * which is the address its link has.
 */
import { ARTIFACT_LINK } from '@konjir/artifacts/kinds';

/** An artifact a message refers to: its team, its id, and the version, or null for the latest. */
export interface ArtifactRef { team: string; id: string; version: number | null }

const seg = encodeURIComponent;

/** An artifact's own page in the app (a phone's screen, and Open in new tab). */
export const artifactHref = (team: string, id: string, version?: number | null) =>
  `/${seg(team)}/artifacts/${seg(id)}${version ? `?v=${version}` : ''}`;

/** A team's artifacts list: `in` one conversation (`#name`, or a member's name). */
export const artifactsHref = (team: string, where?: string) => `/${seg(team)}/artifacts${where ? `?${new URLSearchParams({ in: where })}` : ''}`;

/** An address, as a URL or the app's read-only one ($app/state's page.url). */
export interface Where { readonly pathname: string; readonly search: string; readonly searchParams: { get(name: string): string | null } }

/** The query parameters of the desk's panel. */
export const PANEL = { id: 'artifact', version: 'v' } as const;

/** `url` with the panel open at `id` (and `version`), in the address's own path: Back closes it. */
export function panelHref(url: Where, id: string, version?: number | null): string {
  const q = new URLSearchParams(url.search);
  q.set(PANEL.id, id);
  if (version) q.set(PANEL.version, String(version));
  else q.delete(PANEL.version);
  return `${url.pathname}?${q}`;
}

/** `url` with the panel closed. */
export function closedHref(url: Where): string {
  const q = new URLSearchParams(url.search);
  q.delete(PANEL.id);
  q.delete(PANEL.version);
  const s = q.toString();
  return `${url.pathname}${s ? `?${s}` : ''}`;
}

/** The panel's artifact and version, from the address, when it is open. */
export function panelOf(url: Where): { id: string; version: number | null } | undefined {
  const id = url.searchParams.get(PANEL.id);
  if (!id || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return undefined;
  return { id, version: versionOf(url.searchParams.get(PANEL.version)) };
}

/** A `?v=` parameter's version, or null for none (or nonsense). */
export function versionOf(v: string | null | undefined): number | null {
  const n = Number(v);
  return v && Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * The artifact a message refers to, in `team`, and the message's words without its card's lines.
 * Undefined when it refers to none, or to one of another team, which stay links. With `origin`,
 * only a link to that origin (or with none) counts. The app gives none: the server writes links
 * at its public address, which a page may be served under another name for (`vite dev`, a test's
 * localhost), and a link to another installation's is answered 404 here, and drawn as gone.
 */
export function artifactInMessage(text: string, team: string, origin?: string): { ref: ArtifactRef; words: string } | undefined {
  const all = new RegExp(ARTIFACT_LINK.source, 'g');
  for (const m of text.matchAll(all)) {
    const at = m[0];
    const hasOrigin = /^https?:\/\//.test(at);
    if (hasOrigin && origin !== undefined && !at.startsWith(`${origin}/`)) continue;
    if (!hasOrigin && m.index! > 0 && !/\s/.test(text[m.index! - 1]!)) continue;
    if (m[1] !== team) continue;
    const ref: ArtifactRef = { team: m[1], id: m[2]!, version: m[3] ? Number(m[3]) : null };
    return { ref, words: withoutCard(text, m.index!, at.length) };
  }
  return undefined;
}

/** The text without the link at `index` when it stands on a line of its own, nor the server's `📎` line above it. */
function withoutCard(text: string, index: number, length: number): string {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  const endAt = text.indexOf('\n', index + length);
  const end = endAt < 0 ? text.length : endAt;
  // Inside a sentence: the words stay as they are.
  if (text.slice(start, index).trim() || text.slice(index + length, end).trim()) return text.trim();
  const head = start > 0 ? text.slice(0, start - 1).split('\n') : [];
  if (head.length && head.at(-1)!.trimStart().startsWith('📎')) head.pop();
  const tail = endAt < 0 ? '' : text.slice(end + 1);
  return [...head, ...(tail ? [tail] : [])].join('\n').trim();
}
