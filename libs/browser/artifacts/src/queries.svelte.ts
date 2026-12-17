/**
 * Artifacts as TanStack queries in the app's cache, each keyed `[team, 'artifacts', …]`, so the
 * app's live updates (which re-read a team's queries) re-read them too, and a change here
 * re-reads them all (`changed`).
 */
import { createQuery, type QueryClient } from '@tanstack/svelte-query';
import { ArtifactHttpError } from './api.ts';
import { artifactsHost } from './context.ts';

export const artifactKeys = {
  /** Every artifact query of a team's. */
  all: (team: string) => [team, 'artifacts'] as const,
  one: (team: string, id: string, version: number | null) => [team, 'artifacts', 'one', id, version ?? 'latest'] as const,
  list: (team: string, q: { in?: string; madeBy?: string }) => [team, 'artifacts', 'list', q.in ?? '', q.madeBy ?? ''] as const,
};

/** Asked again once, unless it is gone (or never there for this person). */
const retry = (n: number, e: Error) => !(e instanceof ArtifactHttpError && (e.missing || e.status === 401)) && n < 1;

/** One artifact, at `version` (null: the latest), with its versions. */
export function artifactQuery(of: () => { id: string; version: number | null }) {
  const host = artifactsHost();
  return createQuery(() => {
    const { id, version } = of();
    return {
      queryKey: artifactKeys.one(host.team, id, version),
      queryFn: () => host.api.get(id, { version }),
      retry,
      staleTime: 30_000,
    };
  });
}

/** A team's artifacts, newest first: in one conversation, or made by one member. */
export function artifactsQuery(of: () => { in?: string; madeBy?: string }) {
  const host = artifactsHost();
  return createQuery(() => {
    const q = of();
    return {
      queryKey: artifactKeys.list(host.team, q),
      queryFn: () => host.api.list({ in: q.in, madeBy: q.madeBy, limit: 200 }),
      retry,
    };
  });
}

/** After a change: the team's artifacts are read again. */
export const changed = (qc: QueryClient, team: string) => qc.invalidateQueries({ queryKey: artifactKeys.all(team) });
