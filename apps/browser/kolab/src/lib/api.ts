/**
 * Kolab's web views, at /api on this page's own origin (apps/server/src/web/web.controller.ts):
 * what apps/web read and wrote, as it shaped them for a page. The session rides in Kolab's
 * HttpOnly cookie (libs/browser/kolab-client's session.ts), so the page never holds the token;
 * the browser sends the page's own origin, which Kolab requires for changes.
 */
import { REFRESH_HEADER, type WebError, type WebMe } from '@konjir/types';

/** A refusal from Kolab's API: its HTTP status and its message, which says what to do. */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(readonly status: number, message: string) { super(message); }
}

/**
 * Calls /api/<path>: a GET without a body, a POST with one, or `method`. `push` marks a read the
 * page makes by itself after Kolab's live stream said something changed: it renews no lease on the
 * person's work (D100). The mark only withholds a renewal; it never grants anything.
 */
export async function api<T>(path: string, body?: unknown, method?: string, opts: { push?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' };
  if (opts.push) headers[REFRESH_HEADER] = 'push';
  const res = await fetch(`/api/${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    credentials: 'same-origin',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  // A proxy's error page (Kolab restarting) isn't JSON: say what status came back instead.
  let data: unknown;
  try { data = text ? JSON.parse(text) : undefined; } catch { data = undefined; }
  if (!res.ok) {
    const e = data as Partial<WebError> | undefined;
    throw new ApiError(res.status, typeof e?.message === 'string' ? e.message : `Kolab answered ${res.status}${res.status >= 500 ? ': it may be restarting. Try again in a moment' : ''}`);
  }
  return data as T;
}

/** Whether a failure is Kolab briefly away, as while it restarts behind its proxy: no answer at all, or a 5xx. Never a sign the session ended. */
export const transient = (e: unknown) => (e instanceof ApiError ? e.status >= 500 : e instanceof TypeError);

/** How long to wait before the next try while Kolab is away: 0.5 s, doubling, at most 15 s. */
export const backoff = (attempt: number) => Math.min(500 * 2 ** attempt, 15_000);

/** The page's clock for waiting out a restart; tests make it instant. */
export const clock = { wait: (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); }) };

/** While a call waits for Kolab to come back: `onWait` hears each retry, and `alive` going false stops it. */
export interface Patience { onWait?(): void; alive?(): boolean }

/** Runs a call, trying again with backoff while Kolab is away; any other failure is thrown at once. */
export async function patiently<T>(fn: () => Promise<T>, p: Patience = {}): Promise<T> {
  for (let i = 0; ; i++) {
    let failed: unknown;
    try { return await fn(); } catch (e) { failed = e; }
    if (!transient(failed) || p.alive?.() === false) throw failed;
    p.onWait?.();
    await clock.wait(backoff(i));
    if (p.alive?.() === false) throw failed;
  }
}

/** How long a 401 is given to be a refresh in flight before it counts. */
export const RECHECK_401_MS = 1000;

/**
 * Who the session is, asked so that a restart can't sign the page out: Kolab away is waited out,
 * and a 401 is asked once more after a moment, since another call may have just refreshed the
 * session (D55). Null only when Kolab says twice there is no session. With `first`, a browser with
 * no session at all (kolab-client's `present`) is null at once, with no 401 (UX-28).
 */
export async function whoAmI(p: Patience & { push?: boolean; first?: boolean } = {}): Promise<WebMe | null> {
  if (p.first) {
    // Only a clear "no" counts: a probe that fails otherwise asks /api/me.
    const probe = await patiently(() => api<{ present?: boolean }>('session/present'), p).catch(() => undefined);
    if (probe?.present === false) return null;
  }
  for (let i = 0; i < 2; i++) {
    try { return await patiently(() => api<WebMe>('me', undefined, undefined, { push: p.push }), p); } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) throw e;
    }
    if (i === 0) await clock.wait(RECHECK_401_MS);
  }
  return null;
}
