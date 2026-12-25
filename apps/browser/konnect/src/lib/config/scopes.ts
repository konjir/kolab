/**
 * The four levels an agent's settings are kept at, widest first, in the order an agent is told
 * them: the team's (its guidance, which its owner writes for every agent in it), the person's own
 * (their instructions and memory, for every agent of theirs there), a profile's (for the agents
 * that run with it), and one agent's (the profile it runs with, and what its owner is notified of it).
 * Each has one name and one sentence of what it covers, the same wherever a screen names it
 * (Scope.svelte), so a setting's reach is never guessed from where it happens to be. Pure, so tested.
 */
import type { IconName } from '@konjir/browser-ui';

export type Scope = 'team' | 'you' | 'profile' | 'agent';

/** Widest first: the order an agent is told them, and the order a screen lists them in. */
export const SCOPES: readonly Scope[] = ['team', 'you', 'profile', 'agent'];

export const SCOPE_ICONS: Record<Scope, IconName> = { team: 'team', you: 'person', profile: 'profiles', agent: 'agent' };

/** What a scope is of: the team always; the profile or the agent, by the name a person reads, where one is meant. */
export interface ScopeOf { team: string; profile?: string; agent?: string }

/** A scope's name, as its tag says it. */
export function scopeName(scope: Scope, of: Pick<ScopeOf, 'agent'> = {}): string {
  if (scope === 'team') return 'Team';
  if (scope === 'you') return 'You';
  if (scope === 'profile') return 'Profile';
  return of.agent ? 'This agent' : 'One agent';
}

/** Which agents a scope covers, in a sentence without its full stop. */
export function scopeCovers(scope: Scope, of: ScopeOf): string {
  if (scope === 'team') return `Every agent in ${of.team}, whoever owns it`;
  if (scope === 'you') return `All your agents in ${of.team}`;
  if (scope === 'profile') return of.profile ? `Your agents in ${of.team} that run with ${of.profile}` : `Your agents in ${of.team} that run with a given profile`;
  return of.agent ? `${of.agent} alone` : 'A single agent of yours';
}

/**
 * Who reads and changes what is kept at a scope, in a sentence without its full stop. `owner`: the
 * team's owner by name, or `true` when that is the person; left out while it isn't known.
 */
export function scopeChangedBy(scope: Scope, of: ScopeOf & { owner?: string | true }): string {
  if (scope === 'team') {
    if (of.owner === true) return `You own ${of.team}, so you write it, and everyone in ${of.team} reads it`;
    return `${of.owner ?? `${of.team}'s owner`} writes it, and everyone in ${of.team} reads it`;
  }
  if (scope === 'agent') return 'Only you set it';
  return 'Only you and your own agents read or change it';
}
