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
export type TeamScreen = 'activity' | 'agents' | 'search' | 'notifications' | 'browse' | 'new' | 'members' | 'instructions' | 'memory' | 'profiles' | 'changes' | 'guidance' | 'deleted-channels';
export const teamHref = (team: string, screen: TeamScreen, query?: Record<string, string>) =>
  `/${seg(team)}/${screen}${query && Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`;

/** The tabs, at a phone's foot and the sidebar's: each a screen of its own but Home. */
export type Tab = 'home' | 'activity' | 'agents';

/** Each tab's screens under it, besides its own: what the person's agents are told under Agents. The team's people and notifications are under no tab. */
const UNDER: Partial<Record<Tab, readonly string[]>> = {
  agents: ['instructions', 'memory', 'profiles', 'note', 'version', 'changes', 'guidance'],
};

/**
 * The tab an address is under, which shows as current: a tab's own screen, or one opened from it.
 * Activity and its capped messages are both under Activity.
 * An agent's page is under Agents when the agent is the person's own (`ownAgent`), and under none otherwise.
 */
export function tabOf(team: string, pathname: string, ownAgent?: (actor: string) => boolean): Tab | undefined {
  const parts = pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (parts[0] !== team) return undefined;
  const [screen, rest] = [parts[1], parts[2]];
  if (screen === undefined) return 'home';
  if ((screen === 'activity' || screen === 'agents') && rest === undefined) return screen;
  if (screen === 'activity' && rest === 'capped') return 'activity';
  if (screen === 'agent' && rest !== undefined) return ownAgent?.(rest) ? 'agents' : undefined;
  for (const [tab, screens] of Object.entries(UNDER) as [Tab, readonly string[]][]) if (screens.includes(screen)) return tab;
  return undefined;
}

/**
 * A conversation: `message`, a message's id, which it opens at, marked. With `as`, one of the
 * person's own agents, a DM is that agent's with `name`, which has a screen of its own
 * (agentConversationHref).
 */
export function conversationHref(team: string, kind: Kind, name: string, extra: { message?: string; as?: string } = {}): string {
  if (kind === 'dm' && extra.as) return agentConversationHref(team, extra.as, name, extra);
  return `/${seg(team)}/c/${kind}/${seg(name)}${extra.message ? `?${new URLSearchParams({ message: extra.message })}` : ''}`;
}

/**
 * One of the person's own agents' direct conversations, with the member `other`, for its owner to
 * read: under the agent's page, opened at `message`, marked. Nothing is sent or marked read there.
 */
export const agentConversationHref = (team: string, agent: string, other: string, extra: { message?: string } = {}) =>
  `/${seg(team)}/agent/${seg(agent)}/with/${seg(other)}${extra.message ? `?${new URLSearchParams({ message: extra.message })}` : ''}`;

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

/** One of the person's agent profiles. */
export const profileHref = (team: string, name: string) => `/${seg(team)}/profiles/${seg(name)}`;

/** Profiles, with a new one to be made from this one. */
export const copyProfileHref = (team: string, name: string) => teamHref(team, 'profiles', { from: name });

/** A note of a memory: the person's own (`profile` '') or a profile's. `fresh` for one being written for the first time. */
export const noteHref = (team: string, profile: string, name: string, opts: { fresh?: boolean } = {}) =>
  `/${seg(team)}/note${query({ name, profile: profile || undefined, fresh: opts.fresh ? '1' : undefined })}`;

/** One version of a profile, of the person's instructions (`profile` '') or of a note. */
export const versionHref = (team: string, v: { profile: string; note?: string; version: number }) =>
  `/${seg(team)}/version${query({ version: String(v.version), profile: v.profile || undefined, note: v.note })}`;

/**
 * Changes: the person's latest writes to their instructions, profiles and notes; with `of`, one
 * profile's (`?profile=`), one note's (`?note=`, with its profile's name unless it is in their own
 * memory) or their own instructions' (`?instructions=1`) versions alone.
 */
export const changesHref = (team: string, of?: { profile: string; note?: string }) =>
  `/${seg(team)}/changes${of ? query({ profile: of.profile || undefined, note: of.note, instructions: !of.profile && !of.note ? '1' : undefined }) : ''}`;

/** What a Changes address is narrowed to (changesHref's `of`), or nothing for the latest writes to all of it. */
export const changesTarget = (q: Pick<URLSearchParams, 'get'>): { profile: string; note?: string } | undefined => {
  const [profile, note] = [q.get('profile') ?? '', q.get('note') ?? ''];
  return profile || note || q.get('instructions') === '1' ? { profile, ...(note ? { note } : {}) } : undefined;
};
