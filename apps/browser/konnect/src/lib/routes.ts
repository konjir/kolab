/**
 * konnect's addresses, as the Expo app before it had them: every screen of a team's is
 * under the team's name, `/<team>/…`, and a conversation is `/<team>/c/<kind>/<name>`, opened at a
 * message with `?message=<id>`. The root's own addresses (KONNECT_ROOT_ADDRESSES) are no team's.
 */
import { KONNECT_ROOT_ADDRESSES, type Member } from '@konjir/types';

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

/** The address's query: only what is set. */
const query = (q: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString();
  return s ? `?${s}` : '';
};

/**
 * A conversation: `message`, a message's id, which it opens at, marked. With `as`, one of the
 * person's own agents, a DM is that agent's with `name`, which has a screen of its own
 * (agentConversationHref). With `and`, a DM's address is one to give someone: it names whose
 * conversation with `name` it is, the person's who shares it, so whoever opens it is taken to that
 * conversation as they have it (dmAddressFor). A channel is the same to everyone, and has none.
 */
export function conversationHref(team: string, kind: Kind, name: string, extra: { message?: string; as?: string; and?: string } = {}): string {
  if (kind === 'dm' && extra.as) return agentConversationHref(team, extra.as, name, extra);
  return `/${seg(team)}/c/${kind}/${seg(name)}${query({ message: extra.message, and: kind === 'dm' ? extra.and : undefined })}`;
}

/**
 * One of the person's own agents' direct conversations, with the member `other`, for its owner to
 * read: under the agent's page, opened at `message`, marked. Nothing is sent or marked read there.
 */
export const agentConversationHref = (team: string, agent: string, other: string, extra: { message?: string } = {}) =>
  `/${seg(team)}/agent/${seg(agent)}/with/${seg(other)}${extra.message ? `?${new URLSearchParams({ message: extra.message })}` : ''}`;

/**
 * The direct conversation between `a` and `b`, as `me` has it, opened at `message`: where a link to
 * one of its messages that someone shared leads whoever opens it. Their own conversation with the
 * other side, if they are one of the two; else their agent's, read under the agent, if one of the
 * two is an agent of theirs. Null if it is neither: it isn't theirs to read. Undefined until that
 * can be told (who they are, and for an agent's, the team's `members`).
 */
export function dmAddressFor(team: string, [a, b]: readonly [string, string], message: string | undefined, me: string | undefined, members: readonly Pick<Member, 'actor' | 'kind' | 'owner'>[] | undefined): string | null | undefined {
  if (!me) return undefined;
  if (me === a) return conversationHref(team, 'dm', b, { message });
  if (me === b) return conversationHref(team, 'dm', a, { message });
  if (!members) return undefined;
  const mine = (actor: string) => members.some((m) => m.actor === actor && m.kind === 'agent' && m.owner === me);
  if (mine(a)) return agentConversationHref(team, a, b, { message });
  if (mine(b)) return agentConversationHref(team, b, a, { message });
  return null;
}

/** Activity's list of channel messages past an agent's reply cap. */
export const cappedHref = (team: string) => `/${seg(team)}/activity/capped`;

export const memberHref = (team: string, actor: string, kind: string | undefined) =>
  `/${seg(team)}/${kind === 'agent' ? 'agent' : 'profile'}/${seg(actor)}`;

/** A channel's details: following it, and what notifies you. */
export const detailsHref = (team: string, channel: string) => `/${seg(team)}/details/${seg(channel)}`;

/** Search: `q` the words, `in` (`#channel` or `@member`) narrowing it to one conversation. */
export const searchHref = (team: string, q = '', where?: string) => teamHref(team, 'search', { ...(q ? { q } : {}), ...(where ? { in: where } : {}) });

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
