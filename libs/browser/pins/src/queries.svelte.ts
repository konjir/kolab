/**
 * Pins as TanStack queries in the app's cache, each keyed `[team, 'pins', …]`, so the app's live
 * updates (which re-read a team's queries) re-read them too: a pin someone adds shows at once.
 */
import { createQuery, type QueryClient } from '@tanstack/svelte-query';
import { pinsHost } from './context.svelte.ts';

export const pinKeys = {
  all: (team: string) => [team, 'pins'] as const,
  list: (team: string, to: string) => [team, 'pins', to] as const,
};

/** A conversation's pins (`#general`, or a member); none asked while `to` is undefined. */
export function pinsQuery(of: () => string | undefined) {
  const host = pinsHost();
  return createQuery(() => {
    const to = of();
    return {
      queryKey: pinKeys.list(host.team, to ?? ''),
      queryFn: () => host.api.list(to!),
      enabled: !!to,
      staleTime: 30_000,
      retry: 1,
    };
  });
}

/** After a change: the team's pins are read again. */
export const changed = (qc: QueryClient, team: string) => qc.invalidateQueries({ queryKey: pinKeys.all(team) });
