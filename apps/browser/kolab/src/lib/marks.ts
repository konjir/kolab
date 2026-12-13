import type { WebMark } from '@konjir/types';
import { api } from './api.ts';

/** A mark's reason, in the word its pill says. */
export const REASON: Record<string, string> = {
  changed: 'stale', fuzzy_reanchor: 'stale', orphaned: 'orphaned', override_stale: 'stale', override_orphaned: 'orphaned',
  upstream_dirty: 'stale', rebase_failed: 'boundary', review_failed: 'boundary', role_boundary: 'boundary', query_answered: 'answered', ruled: 'ruled',
};
export const markWord = (m: WebMark) => REASON[m.reason] ?? m.reason;

/** A verb on a mark: clear it, or resolve it. */
export const markVerb = (id: string, verb: string, body: unknown) => api(`marks/${encodeURIComponent(id)}/${verb}`, body);

/** What a person typed as cites (AUT4): addresses and ruling ids, separated by spaces or commas. */
export const citesOf = (text: string) => text.split(/[\s,]+/).map((c) => c.trim()).filter(Boolean);

export const answerQuery = (id: string, answer: string, cites: string[] = []) =>
  api(`queries/${encodeURIComponent(id)}/answer`, { answer, ...(cites.length ? { cites } : {}) });
