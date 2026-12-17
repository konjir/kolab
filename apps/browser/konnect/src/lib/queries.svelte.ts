/**
 * A team's data as TanStack queries, each keyed `[team, …]` (konnect-client's keys) so a live update
 * re-reads them all, read through the session's cookie in that team. Called in a component, with
 * the team as a function so a query follows the address. Someone's cache shows while konnect is asked
 * who is signed in (whoever was last, session.svelte.ts), so the queries run once there is one.
 */
import type { ConfigTarget } from '@konjir/konnect-client';
import { keys } from '@konjir/konnect-client/query';
import type { ConfigLayer } from '@konjir/types';
import { McpHttpError } from '@konjir/konnect-client/mcp';
import { createQuery } from '@tanstack/svelte-query';
import { session } from './session.svelte.ts';

const on = () => !!session.cache.person;
/** A team the person isn't in is refused (403): asked once, not again. */
const retry = (n: number, e: Error) => !(e instanceof McpHttpError && e.status === 403) && n < 1;

export const meQuery = (team: () => string) => createQuery(() => ({
  queryKey: keys.me(team()),
  queryFn: async () => (await session.api(team())).whoami(),
  enabled: on(),
  retry,
}));

export const channelsQuery = (team: () => string) => createQuery(() => ({
  queryKey: keys.channels(team()),
  queryFn: async () => (await session.api(team())).channels(),
  enabled: on(),
  retry,
}));

export const membersQuery = (team: () => string) => createQuery(() => ({
  queryKey: keys.members(team()),
  queryFn: async () => (await session.api(team())).members(),
  enabled: on(),
  retry,
}));

/** The person's own agents in the team, with each one's newest message (Agents). */
export const myAgentsQuery = (team: () => string) => createQuery(() => ({
  queryKey: keys.myAgents(team()),
  queryFn: async () => (await session.api(team())).myAgents(),
  enabled: on(),
  retry,
}));

export const conversationsQuery = (team: () => string) => createQuery(() => ({
  queryKey: keys.conversations(team()),
  queryFn: async () => (await session.api(team())).conversations(),
  enabled: on(),
  retry,
}));

/** What waits for the person in `team` (the answers resource whoami names). */
export const answersQuery = (team: () => string) => {
  const me = meQuery(team);
  return createQuery(() => {
    const uri = me.data?.subscribe.find((u) => u.startsWith('konjir://answers/'));
    return {
      queryKey: keys.answers(team()),
      queryFn: async () => (await session.api(team())).answers(uri!),
      enabled: on() && !!uri,
      retry,
    };
  });
};

export const myTeamsQuery = () => createQuery(() => ({
  queryKey: keys.myTeams(),
  queryFn: async () => (await session.api()).myTeams(),
  enabled: !!session.me,
}));

/** For the team's owner: its invitations waiting for an answer (`enabled` once the person is known to own it). */
export const invitationsQuery = (team: () => string, enabled: () => boolean) => createQuery(() => ({
  queryKey: keys.invitations(team()),
  queryFn: async () => (await session.api(team())).invitations(),
  enabled: on() && enabled(),
  retry,
}));

// The person's instructions, profiles and memory (agent-config.ts), each read keyed [team, 'config', …] so a write re-reads them all.

/** Their own instructions, both layers, and with `profile` that profile, merged (or `layer`'s alone). */
export const configQuery = (team: () => string, profile: () => string = () => '', layer: () => ConfigLayer | undefined = () => undefined, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.config(team(), 'read', profile(), layer() ?? ''),
  queryFn: async () => (await session.api(team())).readConfig(profile(), layer()),
  enabled: on() && enabled(),
  retry,
}));

export const profilesQuery = (team: () => string) => createQuery(() => ({
  queryKey: keys.config(team(), 'profiles'),
  queryFn: async () => (await session.api(team())).profiles(),
  enabled: on(),
  retry,
}));

/** A memory's notes: the person's own (`profile` ''), or a profile's; merged, or `layer`'s alone. */
export const notesQuery = (team: () => string, profile: () => string, layer: () => ConfigLayer | undefined = () => undefined, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.config(team(), 'notes', profile(), layer() ?? ''),
  queryFn: async () => (await session.api(team())).notes(profile(), layer()),
  enabled: on() && enabled(),
  retry,
}));

export const noteQuery = (team: () => string, profile: () => string, name: () => string, layer: () => ConfigLayer | undefined, enabled: () => boolean) => createQuery(() => ({
  queryKey: keys.config(team(), 'note', profile(), name(), layer() ?? ''),
  queryFn: async () => (await session.api(team())).note(profile(), name(), layer()),
  enabled: on() && enabled(),
  retry: false,
}));

/** A profile's, a note's or the person's own instructions' versions, newest first. */
export const versionsQuery = (team: () => string, target: () => ConfigTarget, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.config(team(), 'versions', target().profile, target().note ?? '', target().layer ?? ''),
  queryFn: async () => (await session.api(team())).versions(target()),
  enabled: on() && enabled(),
  retry,
}));

/** One version, with what it held. */
export const versionQuery = (team: () => string, target: () => ConfigTarget, version: () => number) => createQuery(() => ({
  queryKey: keys.config(team(), 'version', target().profile, target().note ?? '', target().layer ?? '', version()),
  queryFn: async () => (await session.api(team())).version(target(), version()),
  enabled: on() && version() > 0,
  retry,
}));

/** The person's latest writes across all of it, theirs and their agents'. */
export const changesQuery = (team: () => string) => createQuery(() => ({
  queryKey: keys.config(team(), 'changes'),
  queryFn: async () => (await session.api(team())).changes(),
  enabled: on(),
  retry,
}));
