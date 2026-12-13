/**
 * Signing in to Kolab from a browser, for konnect and Kolab's own pages alike (docs/plans/
 * konnect-pwa-self-hosting.md, prototype item 8): the person's session is Kolab's HttpOnly cookie
 * on Kolab's host, which no script reads. Kolab's pages call its /mcp from their own origin, and
 * konnect, at `konnect.<domain>`, from its own, with a credentialed fetch that carries the cookie
 * because the two hosts are one site. Signing in to either signs in to both.
 *
 * - Sign in: the page goes to Kolab's `/api/session/oauth/start?return=<this page>`, Kolab's own
 *   OAuth sign-in (GitHub, or the stub in tests), which sets the cookie on Kolab's host and sends
 *   the page back. Nothing is kept in this origin's storage meanwhile.
 * - Calls: /mcp with the cookie (credentials: 'include'); Kolab refreshes an expired access token
 *   itself, setting the cookie anew on the answer.
 * - Signed out: Kolab answers 401 when the session has ended (signed out elsewhere, its grant
 *   expired, access removed); the session says so once (onSignedOut), and the page offers sign-in.
 * - Sign out: DELETE /api/session, which ends the session and clears the cookies, in both apps.
 *
 * Nothing here loads the MCP SDK: the session's MCP client, kolabSession, is `@konjir/kolab-client/mcp`'s.
 */

/** A fetch as the browser's, which a test may stand in for. */
export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Kolab answered 401: there is no session, or it has ended. */
export class SignedOut extends Error { override name = 'SignedOut'; }

/** A fetch that carries Kolab's cookie, and calls `onSignedOut` when Kolab answers 401. */
export function sessionFetch(onSignedOut: () => void, send: Fetch = (i, init) => fetch(i, init)): Fetch {
  return async (input, init) => {
    const res = await send(input, { ...init, credentials: 'include' });
    if (res.status === 401) onSignedOut();
    return res;
  };
}

/** Where to send the page to sign in, coming back to `back` (a page of konnect's or Kolab's own). */
export const signInHref = (kolab: string, back: string) => `${kolab}/api/session/oauth/start?return=${encodeURIComponent(back)}`;

/**
 * Whether this browser holds a session for Kolab at all (its cookie or a refresh token's), without
 * checking it: asked first, so a page nobody has signed in on never calls /mcp only to be told 401.
 */
export async function present(kolab: string, send: Fetch = (i, init) => fetch(i, init)): Promise<boolean> {
  const res = await send(`${kolab}/api/session/present`, { credentials: 'include' });
  return res.ok && (await res.json() as { present?: boolean }).present === true;
}

/** Signs out of the session both apps share: Kolab ends it and clears its cookies. */
export async function signOut(kolab: string, send: Fetch = (i, init) => fetch(i, init)): Promise<void> {
  const res = await send(`${kolab}/api/session`, { method: 'DELETE', credentials: 'include' });
  if (!res.ok) throw new Error(`Kolab refused to sign out (${res.status})`);
}

