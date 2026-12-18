/**
 * Artifacts as TanStack queries in the app's cache, each keyed `[team, 'artifacts', …]`, so the
 * app's live updates (which re-read a team's queries) re-read them too, and a change here
 * re-reads them all (`changed`).
 */
import { createQuery, keepPreviousData, type QueryClient } from '@tanstack/svelte-query';
import { ArtifactHttpError } from './api.ts';
import { artifactsHost } from './context.ts';

export const artifactKeys = {
  /** Every artifact query of a team's. */
  all: (team: string) => [team, 'artifacts'] as const,
  one: (team: string, id: string, version: number | null) => [team, 'artifacts', 'one', id, version ?? 'latest'] as const,
  list: (team: string, q: { in?: string; madeBy?: string; query?: string }) => [team, 'artifacts', 'list', q.in ?? '', q.madeBy ?? '', q.query ?? ''] as const,
};

/** How often an open table at its latest version is read again (artifactQuery). */
export const TABLE_POLL_MS = 3_000;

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
      // A table open at its latest is read again every few seconds while the page is in view: its
      // edits are quiet in the conversation (no message, so no live update), and its grid shows them.
      refetchInterval: (q: { state: { data?: { kind: string } } }) => (version === null && q.state.data?.kind === 'table' ? TABLE_POLL_MS : false),
    };
  });
}

/** A team's artifacts, newest first: in one conversation, made by one member, or whose titles have `query` (searched by the server, so older ones are found too). */
export function artifactsQuery(of: () => { in?: string; madeBy?: string; query?: string }) {
  const host = artifactsHost();
  return createQuery(() => {
    const q = of();
    return {
      queryKey: artifactKeys.list(host.team, q),
      queryFn: () => host.api.list({ in: q.in, madeBy: q.madeBy, query: q.query, limit: 200 }),
      retry,
      placeholderData: keepPreviousData,
    };
  });
}

/** After a change: the team's artifacts are read again. */
export const changed = (qc: QueryClient, team: string) => qc.invalidateQueries({ queryKey: artifactKeys.all(team) });
