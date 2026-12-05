/**
 * Asking Kolab's page for a sign-in from a phone: the system's auth session (expo-auth-session,
 * ASWebAuthenticationSession on iOS), which opens the page and hands back its answer. In a browser,
 * authorize.web.ts.
 */
import { AuthRequest, CodeChallengeMethod, ResponseType } from 'expo-auth-session';
import { PREVIEW_REDIRECT, PRODUCTION_REDIRECT } from './app-links';
import { InvalidClient, SignInStopped, type Answer, type Ask, type Resumed } from './ask';

export { InvalidClient, SignInStopped, type Answer, type Ask, type Resumed } from './ask';

/**
 * The one redirect a variant registers and is sent back to: its own https link for preview and
 * production, and for development its own private scheme, `com.konjir.konnect.dev:/oauth`.
 */
export function redirectFor(variant: string, scheme: string): string {
  if (variant === 'production') return PRODUCTION_REDIRECT;
  if (variant === 'preview') return PREVIEW_REDIRECT;
  if (variant === 'development') return `${scheme}:/oauth`;
  throw new Error(`no redirect for the variant ${JSON.stringify(variant)}`);
}

export async function askKolab(ask: Ask): Promise<Answer> {
  const request = new AuthRequest({
    clientId: ask.clientId, redirectUri: ask.redirectUri, responseType: ResponseType.Code,
    usePKCE: true, codeChallengeMethod: CodeChallengeMethod.S256,
    scopes: ask.scopes, extraParams: { resource: ask.url },
  });
  // Ephemeral: no cookies shared with Safari, and no system prompt before the page opens.
  // An https redirect completes in the auth session as a Universal Link (iOS 17.4 and later).
  const result = await request.promptAsync(ask.discovery, { preferEphemeralSession: true, preferUniversalLinks: ask.redirectUri.startsWith('https:') });
  if (result.type === 'error' && result.params.error === 'invalid_client') throw new InvalidClient(result.params.error_description ?? 'Kolab doesn\'t know this app\'s registration');
  if (result.type === 'error') throw new SignInStopped(result.params.error_description ?? result.error?.message ?? 'Kolab refused the sign-in');
  if (result.type !== 'success') throw new SignInStopped('The sign-in was closed before it finished');
  // Every Kolab's code comes back through the same app link, so the code must be this Kolab's own
  // (RFC 9207): one another server's page sent is never sent on to this one's token endpoint.
  if (result.params.iss !== ask.issuer) throw new SignInStopped(`the sign-in came back from ${result.params.iss ?? 'a server that didn\'t say'}, not ${ask.issuer}`);
  return { code: result.params.code!, verifier: request.codeVerifier! };
}

/** A phone's sign-in never leaves the app, so there is none to take up again. */
export function takeResumed(): Resumed | undefined { return undefined; }
