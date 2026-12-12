/**
 * The app's addresses, the same from every screen. Every screen that shows a team's data is under
 * the team's name, `/<team>/…` (app/[team]/), so a link says which team it is in
 * (docs/plans/konnect-links-search-layers.md, part 1). An agent, anyone's, opens the agent screen
 * (its owner sees what it does there too); a person, their profile.
 */
import { router, type Href } from 'expo-router';
import { KONNECT_ROOT_ADDRESSES } from '@konjir/types';

/**
 * The first part of the address of each of a team's screens, after the team's name. Before
 * addresses named a team, each was at the root (`/c/channel/general`), and such an address still
 * opens, in the team the sign-in is in (`withTeam`). A team may have one of these names all the
 * same (`new`, `note`): an address whose first part is one of the person's teams is that team's.
 * The root's own addresses (KONNECT_ROOT_ADDRESSES) are no team's, and no kolab may take one
 * (the engine's isReservedKolabName).
 */
export const TEAM_SCREENS = [
  'c', 'dms', 'activity', 'you', 'search', 'agent', 'profile', 'details', 'browse', 'new', 'forward', 'team',
  'instructions', 'agent-profiles', 'agent-profile', 'note', 'config-version', 'machines', 'notifications',
] as const;
const teamScreens: ReadonlySet<string> = new Set(TEAM_SCREENS);
const rootScreens: ReadonlySet<string> = new Set(KONNECT_ROOT_ADDRESSES);

/** Whether `name`, an address's first part, is the name of one of a team's screens. */
export const isTeamScreen = (name: string | undefined) => !!name && teamScreens.has(name);

const firstOf = (path: string | undefined) => {
  const first = (path ?? '').replace(/^\/+/, '').split(/[/?#]/)[0] ?? '';
  try { return decodeURIComponent(first); } catch { return first; }
};

/**
 * Whether an address's first part is an address from before teams were named in it (`/note`), not a
 * team: a team screen's name that isn't one of the person's teams (`mine`, the sign-in's among them).
 */
export const isOldAddress = (first: string | undefined, mine: readonly string[]) => isTeamScreen(first) && !mine.includes(first!);

/**
 * The team an address is in (`/hub/c/channel/general` is in hub); nothing for one that is in none:
 * the root's own, or an old address (a screen's name that is none of `mine`).
 */
export function teamOf(path: string | undefined, mine: readonly string[] = []): string | undefined {
  const first = firstOf(path);
  if (!first || first.startsWith('+') || first.startsWith('_') || rootScreens.has(first) || isOldAddress(first, mine)) return undefined;
  return first;
}

/**
 * An address from before addresses named a team, such as `/c/channel/general?only=x`: the same
 * screen in `team`, query and all (`/hub/c/channel/general?only=x`). Nothing for any other address,
 * one whose first part is one of the person's teams (`mine`) included.
 */
export function withTeam(path: string, team: string, mine: readonly string[] = []): string | undefined {
  const rest = path.replace(/^\/+/, '');
  if (!isOldAddress(firstOf(rest), [team, ...mine])) return undefined;
  return `/${encodeURIComponent(team)}/${rest}`;
}

/** Search params as an address's query, `?a=1&b=2`, leaving out the route's own (`omit`); empty for none. */
export function queryOf(params: Record<string, string | string[] | undefined>, omit: readonly string[]): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (omit.includes(k) || v === undefined) continue;
    for (const one of [v].flat()) q.append(k, one);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** A team's Home. */
export const teamHome = (team: string): Href => ({ pathname: '/[team]', params: { team } });

/**
 * One of another team's screens, in place of every screen open (the team menu, a notification's
 * tap): its team's layout moves the sign-in there as it opens. Another team is a new start, as
 * switching always was, so Back never leads to the team before.
 */
export function openTeamAt(href: Href, team?: string) {
  if (router.canDismiss()) router.dismissAll();
  router.replace(href);
  if (team) for (const f of opened) f(team);
}

/** Another team's Home, as openTeamAt opens it. */
export const openTeam = (team: string) => openTeamAt(teamHome(team), team);

const opened = new Set<(team: string) => void>();
/**
 * Told each team openTeamAt opens, as the person asked for it: a team's layout already showing
 * that its sign-in moved on moves it back, for the navigator may keep that layout rather than make
 * it anew. Returns the way to stop being told.
 */
export function onTeamOpened(f: (team: string) => void): () => void {
  opened.add(f);
  return () => { opened.delete(f); };
}

/** One of a team's screens that has no name of its own in its address. */
export type TeamScreen = 'dms' | 'activity' | 'you' | 'browse' | 'new' | 'forward' | 'team' | 'instructions' | 'agent-profiles' | 'machines' | 'notifications';

export const teamHref = (team: string, screen: TeamScreen, params?: Record<string, string>): Href =>
  ({ pathname: `/[team]/${screen}`, params: { team, ...params } }) as Href;

export const memberHref = (team: string, actor: string, kind: string | undefined): Href =>
  kind === 'agent' ? { pathname: '/[team]/agent/[actor]', params: { team, actor } } : { pathname: '/[team]/profile/[actor]', params: { team, actor } };

/**
 * A conversation: `as`, one of your agents whose DM this is, read as its owner; `only`, a channel on
 * one of your agents' messages; `message`, a message's id, which it opens at, marked.
 */
export const conversationHref = (team: string, kind: 'channel' | 'dm', name: string, extra?: { as?: string; only?: string; message?: string; chosen?: string }): Href =>
  ({ pathname: '/[team]/c/[kind]/[name]', params: { team, kind, name, ...extra } });

/** A conversation's address as the sidebar compares it with the one open: `/<team>/c/<kind>/<name>`. */
export const conversationPath = (team: string, kind: 'channel' | 'dm', name: string) => `/${team}/c/${kind}/${name}`;

/** A list's time: the time of day today, else the day and month. */
export function shortWhen(iso: string | undefined, now = new Date()): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
