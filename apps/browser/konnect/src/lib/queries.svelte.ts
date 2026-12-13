/**
 * A team's data as TanStack queries, each keyed `[team, …]` (konnect-client's keys) so a live update
 * re-reads them all, read through the session's cookie in that team. Called in a component, with
 * the team as a function so a query follows the address. Someone's cache shows while konnect is asked
 * who is signed in (whoever was last, session.svelte.ts), so the queries run once there is one.
 */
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
