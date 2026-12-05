/**
 * Asking Kolab's page for a sign-in from a browser: the whole page goes to Kolab's, and Kolab sends
 * it back to this origin's `/oauth` with its answer (app/oauth.tsx), so the sign-in is in two
 * halves with a page load between. What the second half needs is kept for this tab alone
 * (sessionStorage), and only until it is taken: the PKCE verifier, the state the answer must
 * carry, and where it was asked.
 *
 * A full-page redirect, not a pop-up: a browser blocks a window opened after the app has waited on
 * Kolab (its discovery document, the registration), and a pop-up can't be relied on to answer.
 */
import { InvalidClient, SignInStopped, type Answer, type Ask, type Resumed } from './ask';

export { InvalidClient, SignInStopped, type Answer, type Ask, type Resumed } from './ask';

const PENDING_KEY = 'konnect.sign-in.pending';

interface Pending { state: string; verifier: string; issuer: string; url: string; clientId: string; redirectUri: string; next?: string; at: number }

/** Kolab's own sign-in page lasts 20 minutes; an answer later than that is to nothing. */
const PENDING_MS = 20 * 60_000;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/**
 * In a browser the app's redirect is its own origin's `/oauth`, whichever build it is: Kolab takes
 * `https://konnect.konjir.com/oauth` as the app's (APP_WEB_REDIRECT_URI), and where it allows
 * development builds, Expo's web server's on this machine. A copy served anywhere else isn't
 * konnect's app to Kolab, and its sign-in is refused there.
 */
export function redirectFor(_variant: string, _scheme: string): string {
  return `${window.location.origin}/oauth`;
}

/** Sends the page to Kolab's. It never answers: the answer comes to `/oauth`, in a new page load (takeResumed). */
export async function askKolab(ask: Ask): Promise<Answer> {
  const verifier = random();
  const state = random();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const pending: Pending = { state, verifier, issuer: ask.issuer, url: ask.url, clientId: ask.clientId, redirectUri: ask.redirectUri, ...(ask.next ? { next: ask.next } : {}), at: Date.now() };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  const u = new URL(ask.discovery.authorizationEndpoint!);
  u.search = new URLSearchParams({
    response_type: 'code', client_id: ask.clientId, redirect_uri: ask.redirectUri, state,
    code_challenge: challenge, code_challenge_method: 'S256', scope: ask.scopes.join(' '), resource: ask.url,
  }).toString();
  window.location.assign(u.toString());
  return new Promise<Answer>(() => undefined);
}

/**
 * The sign-in this tab began, with the answer Kolab sent the page back with, taken once: the
 * answer is removed from the address bar and this entry of the tab's history before anything else,
 * and what was kept for it is forgotten, whether or not the answer is good. Nothing when the page
 * isn't an answer to a sign-in this tab began.
 */
export function takeResumed(): Resumed | undefined {
  const here = new URL(window.location.href);
  if (here.pathname.replace(/\/+$/, '') !== '/oauth') return undefined;
  const q = here.searchParams;
  if (!q.has('code') && !q.has('error') && !q.has('state')) return undefined;
  window.history.replaceState(window.history.state, '', '/oauth');
  const raw = sessionStorage.getItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  let pending: Pending | undefined;
  try { pending = raw ? JSON.parse(raw) as Pending : undefined; } catch { pending = undefined; }
  if (!pending || Date.now() - pending.at > PENDING_MS) throw new SignInStopped('this tab has no sign-in under way: start again');
  // The state is this tab's own, so an answer to anyone else's sign-in is never taken for it.
  if (q.get('state') !== pending.state) throw new SignInStopped('the sign-in that came back isn\'t the one this tab began');
  // The code must be this Kolab's own (RFC 9207).
  if (q.get('iss') !== pending.issuer) throw new SignInStopped(`the sign-in came back from ${q.get('iss') ?? 'a server that didn\'t say'}, not ${pending.issuer}`);
  const error = q.get('error');
  if (error === 'invalid_client') throw new InvalidClient(q.get('error_description') ?? 'Kolab doesn\'t know this app\'s registration');
  if (error) throw new SignInStopped(q.get('error_description') ?? (error === 'access_denied' ? 'The sign-in was closed before it finished' : 'Kolab refused the sign-in'));
  const code = q.get('code');
  if (!code) throw new SignInStopped('Kolab\'s answer had no code');
  return { url: pending.url, clientId: pending.clientId, redirectUri: pending.redirectUri, ...(pending.next ? { next: pending.next } : {}), answer: { code, verifier: pending.verifier } };
}
