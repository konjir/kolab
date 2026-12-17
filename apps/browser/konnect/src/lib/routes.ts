/**
 * konnect's addresses, as the Expo app before it had them: every screen of a team's is
 * under the team's name, `/<team>/…`, and a conversation is `/<team>/c/<kind>/<name>`, opened at a
 * message with `?message=<id>`. The root's own addresses (KONNECT_ROOT_ADDRESSES) are no team's.
 */
import { KONNECT_ROOT_ADDRESSES } from '@konjir/types';

const rootScreens: ReadonlySet<string> = new Set(KONNECT_ROOT_ADDRESSES);

/** Whether an address's first part can name a team: not one of the root's, nor a `+`/`_` name. */
export const isTeamName = (name: string) => !!name && !name.startsWith('+') && !name.startsWith('_') && !rootScreens.has(name);

export type Kind = 'channel' | 'dm';

const seg = encodeURIComponent;

/** A team's Home. */
export const teamHome = (team: string) => `/${seg(team)}`;

/** One of a team's screens that has no name of its own in its address. */
export type TeamScreen = 'dms' | 'activity' | 'mentions' | 'agents' | 'you' | 'search' | 'notifications' | 'browse' | 'new' | 'members' | 'instructions' | 'profiles' | 'deleted-channels';
export const teamHref = (team: string, screen: TeamScreen, query?: Record<string, string>) =>
  `/${seg(team)}/${screen}${query && Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`;

/** The tabs, at a phone's foot and the sidebar's: each a screen of its own but Home. */
export type Tab = 'home' | 'dms' | 'activity' | 'agents' | 'you';

/** Each tab's screens under it, besides its own: Activity's list view under Activity; what the person's agents are told under Agents; the team's people and notifications under You. */
const UNDER: Partial<Record<Tab, readonly string[]>> = {
  activity: ['mentions'],
  agents: ['instructions', 'profiles', 'note', 'version'],
  you: ['members', 'notifications'],
};

/**
 * The tab an address is under, which shows as current: a tab's own screen, or one opened from it.
 * Activity's grid, its list (Mentions) and its capped messages are all under Activity.
 * An agent's page is under Agents when the agent is the person's own (`ownAgent`), and under none otherwise.
 */
export function tabOf(team: string, pathname: string, ownAgent?: (actor: string) => boolean): Tab | undefined {
  const parts = pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (parts[0] !== team) return undefined;
  const [screen, rest] = [parts[1], parts[2]];
  if (screen === undefined) return 'home';
  if ((screen === 'dms' || screen === 'activity' || screen === 'agents' || screen === 'you') && rest === undefined) return screen;
  if (screen === 'activity' && rest === 'capped') return 'activity';
  if (screen === 'agent' && rest !== undefined) return ownAgent?.(rest) ? 'agents' : undefined;
  for (const [tab, screens] of Object.entries(UNDER) as [Tab, readonly string[]][]) if (screens.includes(screen)) return tab;
  return undefined;
}

/** A conversation: `message`, a message's id, which it opens at, marked; `as` and `only` as the app has them. */
export function conversationHref(team: string, kind: Kind, name: string, extra: { message?: string; as?: string; only?: string } = {}): string {
  const q = new URLSearchParams();
  for (const k of ['as', 'only', 'message'] as const) if (extra[k]) q.set(k, extra[k]!);
  const s = q.toString();
  return `/${seg(team)}/c/${kind}/${seg(name)}${s ? `?${s}` : ''}`;
}

/** Activity's list of channel messages past an agent's reply cap. */
export const cappedHref = (team: string) => `/${seg(team)}/activity/capped`;

export const memberHref = (team: string, actor: string, kind: string | undefined) =>
  `/${seg(team)}/${kind === 'agent' ? 'agent' : 'profile'}/${seg(actor)}`;

/** A channel's details: following it, and what notifies you. */
export const detailsHref = (team: string, channel: string) => `/${seg(team)}/details/${seg(channel)}`;

/** Search: `q` the words, `in` (`#channel` or `@member`) narrowing it to one conversation. */
export const searchHref = (team: string, q = '', where?: string) => teamHref(team, 'search', { ...(q ? { q } : {}), ...(where ? { in: where } : {}) });

/** The address's query: only what is set. */
const query = (q: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString();
  return s ? `?${s}` : '';
};

/** One of the person's agent profiles; `layer`, the one its switch starts at. */
export const profileHref = (team: string, name: string, layer?: 'base' | 'team') => `/${seg(team)}/profiles/${seg(name)}${query({ layer })}`;

/**
 * A note of a memory: the person's own (`profile` '') or a profile's. `fresh` for one being written
 * for the first time; `layer`, one layer's note (every team's that a team's hides, say), or the layer
 * a fresh one goes to.
 */
export const noteHref = (team: string, profile: string, name: string, opts: { fresh?: boolean; layer?: 'base' | 'team' } = {}) =>
  `/${seg(team)}/note${query({ name, profile: profile || undefined, fresh: opts.fresh ? '1' : undefined, layer: opts.layer })}`;

/** One version of a profile, of the person's instructions (`profile` '') or of a note, in the layer it was written in. */
export const versionHref = (team: string, v: { profile: string; note?: string; version: number; layer?: 'base' | 'team' }) =>
  `/${seg(team)}/version${query({ version: String(v.version), profile: v.profile || undefined, note: v.note, layer: v.layer })}`;
