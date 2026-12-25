/**
 * A team's data as TanStack queries, each keyed `[team, …]` (konnect-client's keys) so a live update
 * re-reads them all, read through the session's cookie in that team. Called in a component, with
 * the team as a function so a query follows the address. Someone's cache shows while konnect is asked
 * who is signed in (whoever was last, session.svelte.ts), so the queries run once there is one.
 */
import type { ConfigTarget } from '@konjir/konnect-client';
import { keys } from '@konjir/konnect-client/query';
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

export const conversationsQuery = (team: () => string, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.conversations(team()),
  queryFn: async () => (await session.api(team())).conversations(),
  enabled: on() && enabled(),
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

/** Their own instructions in the team, and with `profile` that profile. */
export const configQuery = (team: () => string, profile: () => string = () => '', enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.config(team(), 'read', profile()),
  queryFn: async () => (await session.api(team())).readConfig(profile()),
  enabled: on() && enabled(),
  retry,
}));

/** The person's profiles in `team`: another team's too, to copy from (`enabled` once one is chosen). */
export const profilesQuery = (team: () => string, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.config(team(), 'profiles'),
  queryFn: async () => (await session.api(team())).profiles(),
  enabled: on() && enabled(),
  retry,
}));

/** A memory's notes: the person's own (`profile` ''), or a profile's. */
export const notesQuery = (team: () => string, profile: () => string, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.config(team(), 'notes', profile()),
  queryFn: async () => (await session.api(team())).notes(profile()),
  enabled: on() && enabled(),
  retry,
}));

export const noteQuery = (team: () => string, profile: () => string, name: () => string, enabled: () => boolean) => createQuery(() => ({
  queryKey: keys.config(team(), 'note', profile(), name()),
  queryFn: async () => (await session.api(team())).note(profile(), name()),
  enabled: on() && enabled(),
  retry: false,
}));

/** A profile's, a note's or the person's own instructions' versions, newest first. */
export const versionsQuery = (team: () => string, target: () => ConfigTarget, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.config(team(), 'versions', target().profile, target().note ?? ''),
  queryFn: async () => (await session.api(team())).versions(target()),
  enabled: on() && enabled(),
  retry,
}));

/** One version, with what it held. */
export const versionQuery = (team: () => string, target: () => ConfigTarget, version: () => number) => createQuery(() => ({
  queryKey: keys.config(team(), 'version', target().profile, target().note ?? '', version()),
  queryFn: async () => (await session.api(team())).version(target(), version()),
  enabled: on() && version() > 0,
  retry,
}));

/** The person's latest writes across all of it, theirs and their agents'. */
export const changesQuery = (team: () => string, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.config(team(), 'changes'),
  queryFn: async () => (await session.api(team())).changes(),
  enabled: on() && enabled(),
  retry,
}));

/** The direct conversations of one of the person's own agents, as the agent has them, for its owner to read (`enabled` once the agent is known to be theirs). */
export const agentConversationsQuery = (team: () => string, agent: () => string, enabled: () => boolean, named: () => string = agent) => createQuery(() => ({
  queryKey: keys.agentConversations(team(), agent()),
  // Asked for by `named` (agentNamed), which names that agent alone.
  queryFn: async () => (await session.api(team())).agentConversations(named()),
  enabled: on() && enabled(),
  retry,
}));

/** What the team pushes to the person, and of each of their agents: konnect keeps it for its own app's sign-ins, and refuses any other, so it is asked once. */
export const notificationPrefsQuery = (team: () => string, enabled: () => boolean = () => true) => createQuery(() => ({
  queryKey: keys.notificationPrefs(team()),
  queryFn: async () => (await session.api(team())).notificationPrefs(),
  enabled: on() && enabled(),
  retry: false,
}));
