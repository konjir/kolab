/**
 * Signing in to konnect from a browser, for konnect's pages alike (docs/plans/
 * konnect-pwa-self-hosting.md, prototype item 8): the person's session is konnect's HttpOnly cookie
 * on konnect's host, which no script reads. konnect's pages call its /mcp from their own origin, and
 * konnect, at `konnect.<domain>`, from its own, with a credentialed fetch that carries the cookie
 * because the two hosts are one site. Signing in to either signs in to both.
 *
 * - Sign in: the page goes to konnect's `/api/session/oauth/start?return=<this page>`, konnect's own
 *   OAuth sign-in (GitHub, or the stub in tests), which sets the cookie on konnect's host and sends
 *   the page back. Nothing is kept in this origin's storage meanwhile.
 * - Calls: /mcp with the cookie (credentials: 'include'); konnect refreshes an expired access token
 *   itself, setting the cookie anew on the answer.
 * - Signed out: konnect answers 401 when the session has ended (signed out elsewhere, its grant
 *   expired, access removed); the session says so once (onSignedOut), and the page offers sign-in.
 *   One 401 alone isn't that: a call that met its access token just as it expired, or crossed
 *   another's refresh, is refused while the sign-in is good, and the refresh token's cookie renews
 *   it on the next call. So a 401 is asked once more, with the cookies konnect has set since, and
 *   only a second is the session ended. A 401 is answered before anything is done, so the same
 *   call twice does nothing twice.
 * - Sign out: DELETE /api/session, which ends the session and clears the cookies, in both apps.
 *
 * The session's /mcp client, konnectSession, is `@konjir/konnect-client/mcp`'s.
 */

/** A fetch as the browser's, which a test may stand in for. */
export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** konnect answered 401: there is no session, or it has ended. */
export class SignedOut extends Error { override name = 'SignedOut'; }

/** Whether a request can be sent again as it is: no body, or one held whole (never a stream, read once). */
const again = (input: RequestInfo | URL, init?: RequestInit) =>
  !(typeof Request !== 'undefined' && input instanceof Request && input.body) && !(typeof ReadableStream !== 'undefined' && init?.body instanceof ReadableStream);

/**
 * A fetch that asks a call konnect answered 401 once more, the same call with the cookies konnect
 * has set since, and gives back that answer (the module's comment says why). Credentials are the
 * call's own: konnect's artifacts' and uploads' routes take it as it is.
 */
export function askedTwice(send: Fetch = (i, init) => fetch(i, init)): Fetch {
  return async (input, init) => {
    const go = () => send(typeof Request !== 'undefined' && input instanceof Request ? input.clone() : input, init);
    const res = await go();
    if (res.status !== 401 || !again(input, init)) return res;
    await res.body?.cancel().catch(() => undefined);
    return go();
  };
}

/**
 * A fetch that carries konnect's cookie, and calls `onSignedOut` when konnect answers 401 twice:
 * once, and again when the same call is asked once more (askedTwice).
 */
export function sessionFetch(onSignedOut: () => void, send: Fetch = (i, init) => fetch(i, init)): Fetch {
  const twice = askedTwice(send);
  return async (input, init) => {
    const res = await twice(input, { ...init, credentials: 'include' });
    if (res.status === 401) onSignedOut();
    return res;
  };
}

/** Where to send the page to sign in, coming back to `back` (a page of konnect's or konnect's own). */
export const signInHref = (server: string, back: string) => `${server}/api/session/oauth/start?return=${encodeURIComponent(back)}`;

/**
 * Whether this browser holds a session for konnect at all (its cookie or a refresh token's), without
 * checking it: asked first, so a page nobody has signed in on never calls /mcp only to be told 401.
 */
export async function present(server: string, send: Fetch = (i, init) => fetch(i, init)): Promise<boolean> {
  const res = await send(`${server}/api/session/present`, { credentials: 'include' });
  // Only konnect's own answer says nobody is signed in: a proxy's 502 while konnect restarts, or a
  // page that isn't its JSON, says nothing either way, so it is an error, never a signed-out browser.
  const answer = res.ok ? await res.json().catch(() => undefined) as { present?: unknown } | undefined : undefined;
  if (typeof answer?.present !== 'boolean') throw new Error(`konnect couldn't be asked whether this browser is signed in (${res.status})`);
  return answer.present;
}

/** Signs out of the session both apps share: konnect ends it and clears its cookies. */
export async function signOut(server: string, send: Fetch = (i, init) => fetch(i, init)): Promise<void> {
  const res = await send(`${server}/api/session`, { method: 'DELETE', credentials: 'include' });
  if (!res.ok) throw new Error(`konnect refused to sign out (${res.status})`);
}

