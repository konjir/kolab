/**
 * Kolab's places, at the root of its host, in the path now rather than the fragment (apps/web's
 * `#/…`): `/node/<name>[@<version>][#<element>]`, `/questions`, `/cases`, `/reviews`,
 * `/lineage[/<name>#<element>]`, `/activity`, `/kolabs`, `/people`, `/connect`, `/sessions`,
 * `/inbox`, `/work`, `/settings`, `/new` or `/rulings[/<ruling>]`; another kolab read in place
 * (D49) is `/read/<kolab>` and `/read/<kolab>/<name>[@<version>][#<element>]`. An address may name
 * its kolab first, `/k/<kolab>/<place>`, so a copied one opens the same place for whoever can reach
 * that kolab. An invite's link, `/invite/<secret>` (W3.4), is taken out of the address as soon as
 * the page reads it.
 */
import { parsePlace } from './util.ts';

export type Route =
  | { view: 'node'; name: string; version?: number; focus?: string; kolab?: string }
  | { view: 'read'; kolab: string }
  /** `focus` an element, as `<node>#<element>`, to show what it relies on and what relies on it. */
  | { view: 'lineage'; focus?: string }
  | { view: 'questions' | 'cases' | 'reviews' | 'activity' | 'kolabs' | 'people' | 'connect' | 'sessions' | 'home' | 'start' | 'inbox' | 'work' | 'settings' | 'new' }
  /** The address names another kolab, and the session is on its way there. */
  | { view: 'opening' }
  /** The rulings, as precedent to search; `ref` a ruling's name to show. */
  | { view: 'rulings'; ref?: string }
  /** An address the page has no place for: said so, never another page shown in its place. */
  | { view: 'missing'; what: string };

const SIMPLE = ['questions', 'cases', 'reviews', 'lineage', 'activity', 'kolabs', 'people', 'connect', 'sessions', 'inbox', 'work', 'settings', 'new'];

/** The route of a place (util.ts's parsePlace), as apps/web's parseRoute read its fragment. */
export function parseRoute(place: string): Route {
  let h: string;
  try { h = decodeURIComponent(place); } catch { return { view: 'home' }; }
  const node = /^node\/([^@#]+)(?:@(\d+))?(?:#(.+))?$/.exec(h);
  if (node) return { view: 'node', name: node[1], version: node[2] ? Number(node[2]) : undefined, focus: node[3] ? `${node[1]}#${node[3]}` : undefined };
  const foreign = /^read\/([a-z0-9][a-z0-9-]*)\/([^@#/]+)(?:@(\d+))?(?:#(.+))?$/.exec(h);
  if (foreign) return { view: 'node', kolab: foreign[1], name: foreign[2], version: foreign[3] ? Number(foreign[3]) : undefined, focus: foreign[4] ? `${foreign[2]}#${foreign[4]}` : undefined };
  const kolab = /^read\/([a-z0-9][a-z0-9-]*)$/.exec(h);
  if (kolab) return { view: 'read', kolab: kolab[1] };
  const lineage = /^lineage\/([^@#/]+)(?:#(.+))?$/.exec(h);
  if (lineage) return { view: 'lineage', focus: `${lineage[1]}#${lineage[2] ?? ''}` };
  // A place's own fragment, as on /people#… , is no part of its name.
  const bare = h.replace(/#.*$/, '').replace(/\/$/, '');
  if (SIMPLE.includes(bare)) return { view: bare as 'questions' };
  const rulings = /^rulings(?:\/([A-Za-z][\w.-]{0,39}))?$/.exec(bare);
  if (rulings) return rulings[1] ? { view: 'rulings', ref: rulings[1] } : { view: 'rulings' };
  return bare === '' || bare === 'invite' || bare.startsWith('invite/') ? { view: 'home' } : { view: 'missing', what: h };
}

/** Each place's name, as the rail, the page's heading and its title say it. */
export const PLACE: Record<string, string> = {
  inbox: 'Inbox', work: 'Work', rulings: 'Rulings', settings: 'Settings', new: 'New document',
  questions: 'Questions', cases: 'Case files', reviews: 'Reviews', lineage: 'Lineage', activity: 'Activity', kolabs: 'All kolabs',
  opening: 'Opening', people: 'People', connect: 'Connect a harness', sessions: 'Your sessions', start: 'Getting started', missing: 'Not found',
};

/** The rail's places in the session's kolab, in its order; rulings and case files only for one who belongs there. */
export const RAIL = ['work', 'questions', 'reviews', 'rulings', 'cases', 'lineage', 'activity', 'people', 'settings', 'connect', 'sessions'] as const;

/** Every place's address, for checking against the server's own paths. */
export const PAGES = ['/', '/inbox', '/new', '/kolabs', ...RAIL.map((p) => `/${p}`), '/node/x', '/read/x', '/k/x/inbox'] as const;

/** The rail's order of documents: the spec first, then what serves it, and a retired plan (D104) last. */
export const KIND_ORDER: Record<string, number> = { spec: 0, binding: 1, prototype: 2, plan: 9 };

/** A document's name in the rail, without the kolab's title its own title repeats ("Kolab — Technical Binding"). */
export function shortTitle(title: string, kolabTitle?: string): string {
  if (!kolabTitle) return title;
  for (const sep of [' — ', ' - ', ': ']) if (title.startsWith(kolabTitle + sep) && title.length > kolabTitle.length + sep.length) return title.slice(kolabTitle.length + sep.length);
  return title;
}

/** Asks before the session changes kolab or role: the change ends this session, and opens another. */
export const confirmMove = (what: string) => typeof window.confirm !== 'function' || window.confirm(`${what}? This session ends, and one opens there. Whatever you were drafting here is discarded.`);

/** An invite's secret in an address (W3.4), `/invite/kji_…`, bare or after a kolab, or undefined. */
export function inviteOf(pathname: string): string | undefined {
  return /^(?:k\/[a-z0-9][a-z0-9-]*\/)?invite\/(kji_[A-Za-z0-9_-]{43})$/.exec(pathname.replace(/^\/+/, ''))?.[1];
}

/** Whether an address's place is an invite's, `invite` or `invite/…`, bare or after a kolab, however it is encoded. */
export function invitePlace(pathname: string): boolean {
  let place = parsePlace(pathname).place;
  try { place = decodeURIComponent(place); } catch { /* read as it is written */ }
  return /^invite(\/|$)/.test(place);
}

/** The server's own paths, which no page of Kolab's may take (apps/server/src/web/static.ts's OWN). */
export const SERVER_PATHS = ['api', 'mcp', 'healthz', 'oauth', '.well-known'] as const;

/** Whether a page's address keeps clear of the server's. */
export const clearOfServer = (href: string) => !SERVER_PATHS.includes(href.split('/')[1]?.toLowerCase() as (typeof SERVER_PATHS)[number]);
