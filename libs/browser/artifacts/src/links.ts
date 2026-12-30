/**
 * Artifacts' addresses in konnect's app.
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
