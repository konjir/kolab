import type { WebKolab, WebOverview } from '@konjir/types';

/** What waits in the session's kolab, as its card says it: only what there is. */
export function kolabStatus(c: WebOverview['counts']): string {
  const n = (k: number, one: string, many: string) => (k ? `${k} ${k === 1 ? one : many}` : '');
  const parts = [n(c.reviews, 'review for you', 'reviews for you'), n(c.waiting, 'question for your layer', 'questions for your layer'),
    n(c.stale, 'mark', 'marks'), n(c.cases, 'case file', 'case files'), n(c.open, 'open question in all', 'open questions in all')].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing waits here.';
}

/** What waits for the person in another kolab they belong to, as its card says it. */
export function waitingStatus(w: NonNullable<WebKolab['waiting']>): string {
  const n = (k: number, one: string, many: string) => (k ? `${k} ${k === 1 ? one : many}` : '');
  const parts = [n(w.reviews, 'review for you', 'reviews for you'), n(w.questions, 'question for your layers', 'questions for your layers'),
    n(w.marks, 'mark', 'marks'), n(w.cases, 'case file', 'case files')].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing waits for you there.';
}
