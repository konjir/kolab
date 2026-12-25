/**
 * The finder's Set up: the screens that aren't conversations, and the person's profiles, found by
 * their names or by what people call them ("mcp" finds Profiles, "members" finds People). Looked
 * for once two characters are typed, and never with `#` or `@` first, which ask for conversations.
 */
import type { IconName } from '@konjir/browser-ui';
import type { AgentProfileLine } from '@konjir/types';
import { changesHref, profileHref, teamHref } from '../routes.ts';
import { matchOf, readQuery, type Match } from './rank.ts';

export interface Place { key: string; name: string; meta?: string; icon: IconName; href: string; also?: readonly string[] }

/** At most this many rows of Set up. */
export const PLACES_MAX = 4;

export const placesOf = (team: string, profiles: readonly Pick<AgentProfileLine, 'name' | 'purpose'>[]): Place[] => [
  ...profiles.map((p): Place => ({ key: `profile:${p.name}`, name: p.name, meta: p.purpose ? `Profile: ${p.purpose}` : 'Profile', icon: 'profiles', href: profileHref(team, p.name) })),
  { key: 'agents', name: 'Agents', meta: 'Your agents, and the command to start one', icon: 'agent', href: teamHref(team, 'agents'), also: ['start command', 'run'] },
  { key: 'profiles', name: 'Profiles', meta: 'Make or change a profile', icon: 'profiles', href: teamHref(team, 'profiles'), also: ['new profile', 'mcp servers', 'model', 'permissions', 'schedules'] },
  { key: 'instructions', name: 'Your instructions', meta: 'Told to every agent of yours', icon: 'instructions', href: teamHref(team, 'instructions'), also: ['prompt'] },
  { key: 'memory', name: 'Your memory', meta: 'Notes every agent of yours keeps', icon: 'note', href: teamHref(team, 'memory'), also: ['notes'] },
  { key: 'guidance', name: 'Team guidance', meta: `Told to every agent in ${team}`, icon: 'team', href: teamHref(team, 'guidance') },
  { key: 'changes', name: 'Changes', meta: 'Earlier versions of instructions, memory and profiles', icon: 'history', href: changesHref(team), also: ['history', 'versions'] },
  { key: 'members', name: 'People', meta: 'Members and invitations', icon: 'person', href: teamHref(team, 'members'), also: ['members', 'invite'] },
  { key: 'notifications', name: 'Notifications', meta: 'What notifies you', icon: 'notifications', href: teamHref(team, 'notifications'), also: ['push', 'mute'] },
];

/** Set up's rows for what is typed, best first: by its own name before by what else it is called. */
export function rankPlaces(places: readonly Place[], typed: string, max = PLACES_MAX): Place[] {
  const { q, only } = readQuery(typed);
  if (only || q.length < 2) return [];
  const scored = places.flatMap((p) => {
    const own = matchOf(p.name, q);
    const also = own === undefined ? (p.also ?? []).map((a) => matchOf(a, q)).filter((m): m is Match => m !== undefined && m < 3) : [];
    return own !== undefined ? [{ p, m: own }] : also.length ? [{ p, m: 4 + Math.min(...also) }] : [];
  });
  return scored.sort((a, b) => a.m - b.m).slice(0, max).map((s) => s.p);
}
