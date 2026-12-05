/**
 * A turn that every tab of the app takes one at a time (the Web Locks API), so two tabs never
 * refresh with the same refresh token: Kolab takes a second use of one for a replay and ends the
 * sign-in. The tab that waited reads the sign-in the first one saved.
 *
 * With `waitMs`, the turn is waited for that long, then `f` runs without it: signing out must not
 * hang on a tab that holds the turn while Kolab can't be reached (Tokens checks what is kept
 * before it saves, so a sign-in signed out meanwhile isn't put back).
 *
 * A browser without the API (none konnect.konjir.com is served to over https) runs `f` at once.
 * Two tabs there can send one refresh token twice: Kolab answers the second with the same tokens
 * only until the first's access token is used, and ends the sign-in after.
 */
export function tabLock<T>(name: string, f: () => Promise<T>, waitMs?: number): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return f();
  if (waitMs === undefined) return navigator.locks.request(name, f) as Promise<T>;
  const waited = new AbortController();
  const timer = setTimeout(() => waited.abort(), waitMs);
  let began = false;
  return (navigator.locks.request(name, { signal: waited.signal }, () => { began = true; clearTimeout(timer); return f(); }) as Promise<T>)
    .catch((e: unknown) => { if (!began && (e as { name?: string }).name === 'AbortError') return f(); throw e; });
}
