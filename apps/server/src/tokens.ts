/** Injection tokens. Every dependency is injected by token, not by its type's metadata:
 * tsx (esbuild) doesn't emit decorator metadata, so type-based injection would break there. */
export const KOLAB = Symbol('KOLAB');
export const SERVER_OPTIONS = Symbol('SERVER_OPTIONS');

export interface ServerOptions {
  /**
   * The break-glass admin token (W2.22, D69): it runs every admin verb, each use recorded. Null
   * disables it, and then the last live Konjir admin can't be removed or archived.
   */
  adminToken: string | null;
  /**
   * Whether hand-issued session tokens (konjir_admin_open_session's, which expire after 30 days
   * by default, W2.22) still work, beside OAuth's access tokens (D55). True during the transition;
   * false turns them off, on /mcp and in the web interface. The admin token works either way.
   */
  handIssuedTokens?: boolean;
  /** The clock agents' states are judged by (AgentStates), in ms since the epoch: Date.now unless a test sets it. */
  agentStateClock?: () => number;
  /**
   * Where each MCP client that connects is logged, by the name and version it gives (event
   * mcp_client, McpClients): `kolab serve` gives Kolab's logger. Without one, none is logged.
   */
  clientLog?: import('@konjir/log').Logger;
}

/** Who this server says it is, in its MCP metadata and in the listen results it sends itself. */
export const SERVER_INFO = { name: 'konjir', version: '0.6.0' };

/** The MCP endpoint's route, as McpHttpModule is registered with it. */
export const MCP_ROUTE = 'mcp';

export const OAUTH_OPTIONS = Symbol('OAUTH_OPTIONS');

/** Kolab's authorization server's settings (D55). */
export interface OAuthOptions {
  /** Host names beside loopback's that a local Kolab answers on (kolab.localhost, beside konnect.localhost). */
  localHosts?: string[];
  /**
   * Who signs people in, in the order Kolab's sign-in page offers them: GitHub, and Apple when it is
   * set up, in production. With none, Kolab has no OAuth, and only hand-issued tokens work.
   */
  identities: import('./oauth/identity.js').IdentityProvider[];
  /** The public hostname behind the TLS proxy: the issuer's and the resource's origin. */
  publicHost?: string;
  /** konnect's host, where Kolab's own page's sign-in may end (prototype item 8). */
  konnectHost?: string;
  /**
   * Whether the peer of every request is the proxy in front, whatever its address (KONJIR_TRUST_PROXY=on):
   * a load balancer in the same network (deploy/aws's), so a client is counted by the address it
   * appends to X-Forwarded-For. Off, only a proxy on this machine (loopback, Caddy's) is trusted.
   * Only with a public host, and only where nothing but the proxy can reach the server.
   */
  trustProxy?: boolean;
}

export const PUSH_OPTIONS = Symbol('PUSH_OPTIONS');

/** Push notifications to konnect's phone app through Expo's push service (S4). */
export interface PushOptions {
  /** Expo's access token. Null: push is off, and nothing is queued. */
  accessToken: string | null;
  /** Whether a push carries the first words of its message (KONJIR_PUSH_PREVIEW); false sends only who and where. */
  preview: boolean;
  /** How to reach Expo: global fetch unless a test gives its own. Tests never reach exp.host. */
  fetch?: typeof fetch;
  /** Expo's push API's URL: EXPO_PUSH_URL unless a test gives another. */
  url?: string;
  /** Where to say, once at boot, that push is off: Kolab's log for `kolab serve` (startServer, given a clientLog); none by default, so a test's output stays its own. */
  log?: import('@konjir/log').Logger;
  /**
   * Web push to konnect in a browser (0067, PROTOTYPE): on unless KONJIR_WEB_PUSH=off, with no setup.
   * Absent: off (a test that gives its own options and no `web`).
   */
  web?: WebPushOptions;
}

/** Web push's settings (pushOptionsFromEnv). */
export interface WebPushOptions {
  /** KONJIR_VAPID_PUBLIC_KEY and KONJIR_VAPID_PRIVATE_KEY, base64url; null: the pair kept in the database, made on first start. */
  vapid: { publicKey: string; privateKey: string } | null;
  /** The VAPID subject (KONJIR_VAPID_SUBJECT), a mailto: or https: URL; by default https:// and Kolab's or konnect's host. */
  subject?: string;
  /** Whether a subscription's endpoint may be http on this machine (KONJIR_WEB_PUSH_LOCAL_ENDPOINTS=on): a mock push service's, for tests alone. */
  localEndpoints?: boolean;
  /** How to reach push services: global fetch unless a test gives its own. */
  fetch?: typeof fetch;
}

export const WEB_OPTIONS = Symbol('WEB_OPTIONS');

/** The web interface's settings (W3.1). */
export interface WebOptions {
  /** The break-glass admin token, which works in no kolab, so it never signs in to the web interface; null when disabled. */
  adminToken: string | null;
  /** The public hostname behind the TLS proxy: its pages' origin, and the cookie is Secure. */
  publicHost?: string;
  /** Host names beside loopback's that a local Kolab's pages are served on (kolab.localhost). */
  localHosts?: string[];
  /** As OAuthOptions.trustProxy. */
  trustProxy?: boolean;
  /**
   * konnect's host (KONJIR_KONNECT_HOST, docs/plans/konnect-pwa-self-hosting.md, prototype item 8):
   * one site with Kolab's, so the session cookie signs a person in to both apps at once. Its origin
   * may sign out (DELETE /api/session), ask for a sign-in that comes back to it, and call /mcp with
   * the session cookie.
   */
  konnectHost?: string;
  /**
   * How long a grant lasts past its last refresh, in seconds (the engine's oauth.refreshTtlS, 30
   * days): the refresh token's cookie is given that Max-Age, so a sign-in outlives the browser's
   * closing, as the grant does. Read at each refresh, so a test's shorter lifetime holds.
   */
  grantTtlS?: () => number;
  /** How often an event stream checks its kolab's versions for commits, in ms (3 s by default). */
  versionsPollMs?: number;
  /** Whether a person may sign in by pasting a session token (development); otherwise only with the identity provider. */
  tokenSignIn: boolean;
  /** The identity provider's name for the sign-in button, when there is one (D55). */
  identityLabel?: string;
  /** As ServerOptions.handIssuedTokens. */
  handIssuedTokens: boolean;
  /** The published kolab CLI's npm spec, pinned (`@konjir/kolab@1.2.3`), when there is one (W3.7); otherwise the page never shows `npx`. */
  cliNpmSpec?: string;
}
