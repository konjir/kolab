/**
 * What asking Kolab's page for a sign-in takes and gives, the same on a phone (authorize.ts) and in
 * a browser (authorize.web.ts).
 */
import type { DiscoveryDocument } from 'expo-auth-session';

/** What Kolab's page is asked. */
export interface Ask {
  discovery: DiscoveryDocument;
  /** Kolab's issuer, which its answer must name (RFC 9207). */
  issuer: string;
  clientId: string; redirectUri: string; scopes: string[];
  /** The Kolab MCP URL the sign-in is for. */
  url: string;
  /** Where in the app the person was going, to go on to once signed in. */
  next?: string;
}

/** Kolab's answer: the code, and the PKCE verifier it is exchanged with. */
export interface Answer { code: string; verifier: string }

/** A sign-in begun before the page was left for Kolab's, and the answer it came back with: only in a browser. */
export interface Resumed { url: string; clientId: string; redirectUri: string; next?: string; answer: Answer }

/** The person closed the sign-in, or Kolab's page refused it: `message` says which, as Kolab did. */
export class SignInStopped extends Error { name = 'SignInStopped'; }

/** Kolab doesn't know the client registration used (invalid_client): register again. */
export class InvalidClient extends Error { name = 'InvalidClient'; }
