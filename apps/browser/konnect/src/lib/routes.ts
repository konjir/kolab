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
export type TeamScreen = 'dms' | 'activity' | 'you' | 'search' | 'notifications' | 'browse' | 'new';
export const teamHref = (team: string, screen: TeamScreen, query?: Record<string, string>) =>
  `/${seg(team)}/${screen}${query && Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`;

/** A conversation: `message`, a message's id, which it opens at, marked; `as` and `only` as the app has them. */
export function conversationHref(team: string, kind: Kind, name: string, extra: { message?: string; as?: string; only?: string } = {}): string {
  const q = new URLSearchParams();
  for (const k of ['as', 'only', 'message'] as const) if (extra[k]) q.set(k, extra[k]!);
  const s = q.toString();
  return `/${seg(team)}/c/${kind}/${seg(name)}${s ? `?${s}` : ''}`;
}

export const memberHref = (team: string, actor: string, kind: string | undefined) =>
  `/${seg(team)}/${kind === 'agent' ? 'agent' : 'profile'}/${seg(actor)}`;

/** A channel's details: following it, and what notifies you. */
export const detailsHref = (team: string, channel: string) => `/${seg(team)}/details/${seg(channel)}`;

/** Search: `q` the words, `in` (`#channel` or `@member`) narrowing it to one conversation. */
export const searchHref = (team: string, q = '', where?: string) => teamHref(team, 'search', { ...(q ? { q } : {}), ...(where ? { in: where } : {}) });
