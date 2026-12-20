/**
 * Uploads as TanStack queries in the app's cache, each keyed `[team, 'uploads', …]`, so the app's
 * live updates (which re-read a team's queries) re-read them too: a file deleted shows as deleted.
 */
import { createQuery, type QueryClient } from '@tanstack/svelte-query';
import { uploadsHost } from './context.ts';

export const uploadKeys = {
  all: (team: string) => [team, 'uploads'] as const,
  many: (team: string, ids: string[]) => [team, 'uploads', 'many', ids.join(',')] as const,
  list: (team: string, q: { in?: string; q?: string }) => [team, 'uploads', 'list', q.in ?? '', q.q ?? ''] as const,
};

/**
 * What these uploads are (a message's), as the person may see them: one that is gone, or that
 * was never theirs to see, isn't among them.
 */
export function uploadsQuery(of: () => string[]) {
  const host = uploadsHost();
  return createQuery(() => {
    const ids = of();
    return {
      queryKey: uploadKeys.many(host.team, ids),
      queryFn: () => host.api.many(ids),
      enabled: ids.length > 0,
      staleTime: 60_000,
      retry: 1,
    };
  });
}

/** After a change: the team's uploads are read again. */
export const changed = (qc: QueryClient, team: string) => qc.invalidateQueries({ queryKey: uploadKeys.all(team) });
