import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { Konnect } from '@konjir/engine';
import { log, type Logger } from '@konjir/log';
import { JsonNestLogger, serverErrors } from './json-logger.js';
import { MAX_REQUEST_BYTES, MAX_SMALL_REQUEST_BYTES } from '@konjir/types';
import { json, urlencoded, type NextFunction, type Request, type Response } from 'express';
import { OAuthError } from '@onivoro/server-mcp';
import compression from 'compression';
import { KonjirAuth } from './auth.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { KonnectServerModule } from './konnect-server.module.js';
import type { IdentityProvider } from './oauth/identity.js';
import { defaultAppRoot, webApp } from './web/static.js';
import { legacyHosts, legacyHostsFromEnv } from './web/hosts.js';
import { mcpCookieAuth, mcpTeamRefused } from './web/mcp-cookie.js';
import { WebPeople, WebRefresher } from './web/auth.js';
import { WEB_OPTIONS, type WebOptions } from './tokens.js';
export { legacyHostsFromEnv } from './web/hosts.js';
import { pushOptionsFromEnv } from './push.js';
import type { PushOptions } from './tokens.js';
import type { ArtifactStore } from '@konjir/artifacts';
import { artifactStoreFromEnv, makeArtifacts, mountArtifacts, startArtifactSweep } from './artifacts/index.js';
import { Origin } from './blob-store.js';
import { UPLOAD_PAGE, makeUploads, mountUploads, startUploadSweep } from './uploads/index.js';
import { startChannelSweep } from './channel-removal-tools.js';
import { mountArtifactFromUpload } from './artifact-from-upload/index.js';
import { makePins } from './pins/index.js';
import { clientAddress } from './oauth/oauth.controller.js';

export { INSTRUCTIONS } from './instructions.js';
export { answersUri, uriOf } from './uris.js';
export { isPinnedNpmSpec } from './konnect-server.module.js';
// konnect's JSON log lines (P11, D68), for `konnect-server`'s own lines: the CLI loads the server, never the library.
export { log } from '@konjir/log';
export { JsonNestLogger, serverErrors } from './json-logger.js';
export { GitHubIdentity, StubIdentity, type IdentityProvider } from './oauth/identity.js';
export { EXPO_PUSH_URL, expoSender, pushOptionsFromEnv } from './push.js';
export type { PushOptions } from './tokens.js';

export interface KonjirServer { url: string; konnect: Konnect; close(): Promise<void> }

/**
 * KONJIR_APP_DEV_SCHEMES: `on` lets konnect's development builds sign in, by their schemes on a
 * phone and from Expo's web server on this machine (local-konnect),
 * `off` refuses them; unset leaves the server as it was opened (off, unless a test opened it on).
 * Anything else is refused, so a typo never turns them on in production.
 */
export function appDevSchemesFromEnv(env: Record<string, string | undefined> = process.env): boolean | undefined {
  const v = env.KONJIR_APP_DEV_SCHEMES?.trim().toLowerCase();
  if (v === undefined || v === '') return undefined;
  if (v === 'on') return true;
  if (v === 'off') return false;
  throw new Error('KONJIR_APP_DEV_SCHEMES is on or off');
}

/**
 * KONJIR_INITIAL_ADMIN: the GitHub username made a Konjir admin when it signs in while this server
 * has no admin (docs/plans/konnect-pwa-self-hosting.md, part 5; Konnect.initialAdmin). Unset or
 * empty, none. Anything but a GitHub username's shape is refused, so a typo never waits for a stranger.
 */
export function initialAdminFromEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  const v = env.KONJIR_INITIAL_ADMIN?.trim();
  if (!v) return undefined;
  if (!GITHUB_LOGIN.test(v)) throw new Error(`KONJIR_INITIAL_ADMIN is a GitHub username (letters, digits and single hyphens, at most 39), with no @: not ${JSON.stringify(env.KONJIR_INITIAL_ADMIN)}`);
  return v;
}
const GITHUB_LOGIN = /^(?=.{1,39}$)[A-Za-z0-9](-?[A-Za-z0-9])*$/;

/**
 * KONJIR_TRUST_PROXY: `on` when a load balancer in the same network is the only way in (deploy/aws's
 * stack), so a client is counted by the address the balancer appends to X-Forwarded-For, whatever
 * the balancer's own address (OAuthOptions.trustProxy); `off` or unset trusts only a proxy on this
 * machine. Anything else is refused.
 */
export function trustProxyFromEnv(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.KONJIR_TRUST_PROXY?.trim().toLowerCase();
  if (v === undefined || v === '' || v === 'off') return false;
  if (v === 'on') return true;
  throw new Error('KONJIR_TRUST_PROXY is on or off');
}

export async function startServer(opts: {
  port?: number; host?: string; dataDir?: string; konnect?: Konnect;
  /** The break-glass admin token (W2.22, D69); null disables it, leaving Konjir's admins, people who sign in, alone. */
  adminToken: string | null;
  /** Postgres to store in. Without it, PGlite in `dataDir`, or in memory. */
  databaseUrl?: string;
  /** The database's password as each connection opens, in place of the URL's (database-password.ts). */
  databasePassword?: () => Promise<string>;
  /** The one public hostname a TLS proxy serves it on (e.g. konnect.konjir.com). Accepted alongside localhost. */
  publicHost?: string;
  /**
   * Hosts it answered on before (KONJIR_LEGACY_HOSTS by default, legacyHostsFromEnv; production's
   * kolab.konjir.com), which installed clients still call: /mcp and the OAuth endpoints a client
   * calls answer there, and everything else is sent to the public host (web/hosts.ts). Only with a
   * public host.
   */
  legacyHosts?: string[];
  /** konnect's app to serve at the root: apps/browser/konnect's dist/ by default; null for none. */
  webRoot?: string | null;
  /** How often a web event stream checks its team's versions, in ms (3 s by default). */
  webVersionsPollMs?: number;
  /** How many teams a person may own when they make their own (D54; 10 by default). */
  teamsPerPerson?: number;
  /** How many live agents a person may have (D56; 1000 by default, KONJIR_AGENTS_PER_PERSON). */
  agentsPerPerson?: number;
  /** How many days a hand-issued session token lasts (W2.22; 30 by default, KONJIR_HAND_ISSUED_TOKEN_DAYS). */
  handIssuedTokenDays?: number;
  /**
   * Who signs people in (D55): GitHubIdentity in production; StubIdentity in tests. Several are offered on konnect's sign-in page, in this order. Without one, no OAuth.
   */
  identity?: IdentityProvider | IdentityProvider[];
  /** Whether the web interface still takes a pasted session token: by default, only without an identity provider. */
  webTokenSignIn?: boolean;
  /** Whether hand-issued session tokens still work beside OAuth's (true by default, during the transition). */
  handIssuedTokens?: boolean;
  /** The published konnect CLI's npm spec, pinned to an exact version (KONJIR_CLI_NPM_SPEC, W3.7). */
  cliNpmSpec?: string;
  /** False: apply no migration to its own konnect's database, and refuse one that needs any (W2.24). True by default. */
  migrate?: boolean;
  /** False: its own konnect runs no outbox worker, so it never claims or runs a job (W2.24). True by default. */
  worker?: boolean;
  /** The clock agents' states are judged by (konjir_say_state), in ms: Date.now by default; tests move it instead of sleeping. */
  agentStateClock?: () => number;
  /** Where each MCP client that connects is logged (event mcp_client): `konnect-server` gives konnect's logger; none by default. */
  clientLog?: Logger;
  /**
   * Push notifications to konnect's app (S4): by default from the environment (pushOptionsFromEnv:
   * KONJIR_EXPO_ACCESS_TOKEN and KONJIR_PUSH_PREVIEW), off without a token. Tests give their own fetch.
   */
  push?: PushOptions;
  /**
   * Whether konnect's development builds' private-use schemes (APP_DEV_REDIRECT_URIS) are redirect
   * URIs here, beside the app's https link, and its development build in a browser on this machine
   * (APP_WEB_DEV_ORIGIN) may sign in and call /mcp: by default KONJIR_APP_DEV_SCHEMES=on, for
   * local-konnect; never in production. A server given with them on keeps them unless this says false.
   */
  appDevSchemes?: boolean;
  /**
   * The GitHub username made a Konjir admin on signing in while konnect has none (KONJIR_INITIAL_ADMIN
   * by default, initialAdminFromEnv); null for none, whatever the environment says.
   */
  initialAdmin?: string | null;
  /** Whether any peer is the trusted proxy in front (KONJIR_TRUST_PROXY by default, trustProxyFromEnv); only with a public host. */
  trustProxy?: boolean;
  /**
   * Where artifacts' and uploads' bytes are kept (blob-store.ts, blobStoreFromEnv): by default the
   * S3 bucket KONJIR_ARTIFACT_BUCKET names, else, with no public host, a folder (KONJIR_ARTIFACT_DIR,
   * or beside dataDir); null turns both off. One store serves both, each under keys of its own.
   */
  artifactStore?: ArtifactStore | null;
  /**
   * Routes of the caller's own, mounted before any of the server's but the legacy hosts': for a
   * local server's tests alone (scripts/konnect-local.ts), never production's.
   */
  routes?: (app: NestExpressApplication) => void;
}): Promise<KonjirServer> {
  const trustProxy = opts.trustProxy ?? trustProxyFromEnv();
  if (trustProxy && !opts.publicHost) throw new Error('KONJIR_TRUST_PROXY=on is for a server behind a load balancer, on a public host (KONJIR_PUBLIC_HOST)');
  const initialAdmin = opts.initialAdmin === undefined ? initialAdminFromEnv() : opts.initialAdmin ?? undefined;
  const konnect = opts.konnect ?? await Konnect.open({ dataDir: opts.dataDir, databaseUrl: opts.databaseUrl, databasePassword: opts.databasePassword, migrate: opts.migrate });
  if (initialAdmin) konnect.initialAdmin.login = initialAdmin;
  if (opts.teamsPerPerson !== undefined) konnect.ownTeams.max = opts.teamsPerPerson;
  if (opts.agentsPerPerson !== undefined) konnect.oauth.agentsPerPerson = opts.agentsPerPerson;
  const devSchemes = opts.appDevSchemes ?? appDevSchemesFromEnv();
  if (devSchemes !== undefined) konnect.appRedirects.devSchemes = devSchemes;
  if (opts.handIssuedTokenDays !== undefined) {
    if (!(Number.isFinite(opts.handIssuedTokenDays) && opts.handIssuedTokenDays > 0 && opts.handIssuedTokenDays <= 365)) {
      throw new Error(`a hand-issued token lasts more than 0 and at most 365 days, not ${opts.handIssuedTokenDays}`);
    }
    konnect.sessions.handIssuedTtlS = Math.max(1, Math.round(opts.handIssuedTokenDays * 86_400));
  }
  const legacy = opts.legacyHosts ?? legacyHostsFromEnv();
  if (legacy.length && !opts.publicHost) throw new Error('KONJIR_LEGACY_HOSTS is for a server on a public host (KONJIR_PUBLIC_HOST), whose old hosts installed clients still call');
  if (opts.publicHost && legacy.includes(opts.publicHost.toLowerCase())) throw new Error(`KONJIR_LEGACY_HOSTS names the public host itself, ${opts.publicHost}`);
  const push = opts.push ?? { ...pushOptionsFromEnv(), ...(opts.clientLog ? { log } : {}) };
  // Web push's VAPID subject, unless given: who runs this server, by its host (Apple refuses a push without one).
  if (push.web && !push.web.subject) push.web = { ...push.web, subject: `https://${opts.publicHost ?? 'localhost'}` };
  const origin = new Origin(opts.publicHost ? `https://${opts.publicHost}` : '');
  const stored = opts.artifactStore !== undefined ? { store: opts.artifactStore } : artifactStoreFromEnv({ publicHost: opts.publicHost, dataDir: opts.dataDir });
  const artifacts = makeArtifacts(konnect, { ...stored, origin });
  const uploads = makeUploads(konnect, { store: stored.store, origin });
  const pins = makePins(konnect);
  const app = await NestFactory.create<NestExpressApplication>(
    KonnectServerModule.register({
      artifacts, uploads, pins, origin,
      konnect, adminToken: opts.adminToken, publicHost: opts.publicHost, legacyHosts: legacy, webVersionsPollMs: opts.webVersionsPollMs,
      identity: opts.identity, webTokenSignIn: opts.webTokenSignIn, handIssuedTokens: opts.handIssuedTokens,
      cliNpmSpec: opts.cliNpmSpec, agentStateClock: opts.agentStateClock, clientLog: opts.clientLog, trustProxy,
      // Push off is said in konnect's own log, by a server that logs (konnect-server gives a clientLog), never by a test's.
      push,
    }),
    // Nest's lines, and the server's own Loggers', as konnect's JSON lines, warn and error only.
    { logger: new JsonNestLogger(), bodyParser: false },
  );
  // Every 5xx answer is an error line, which the deployed stack's server-error alarm counts.
  app.use(serverErrors());
  // What it answers is compressed for a client that takes it, but never an event stream: the live
  // stream and a streamed answer go as they are, each event when it happens. Production's Caddy
  // leaves an answer already encoded alone; the self-hosting stack's load balancer compresses nothing.
  app.use(compression({ filter: (req, res) => !(req.method === 'GET' && isEventStream(req.headers.accept)) && !isEventStream(res.getHeader('content-type')) && compression.filter(req, res) }));
  // A legacy host answers what installed clients call, and sends everything else to the public host.
  if (legacy.length) app.use(legacyHosts(legacy, opts.publicHost!));
  opts.routes?.(app);
  // The MCP endpoint and the web API take bodies of up to MAX_REQUEST_BYTES (W2.21): room for the
  // largest version konnect takes (MAX_VERSION_BYTES). Everything a caller reaches before signing in
  // keeps the small limit (MAX_SMALL_REQUEST_BYTES): the OAuth routes, the web sign-in and invites
  // (/api/session), and /mcp unless the request carries a token that verifies, which is checked
  // before its body is read, and only for a body that may be over the small limit. Past either, a
  // clear refusal. A body a parser has read isn't read again.
  // Artifacts' and uploads' routes, before any body parser: each reads its bytes by its own limit (artifacts/http.ts, uploads/http.ts).
  // Each request (to /mcp and /api above all) finds a token's session once, however many times it
  // is looked up (Konnect.request): the cookie's check, the team's session, the transport's and the
  // tool's own; until it is answered, and then nothing is kept.
  app.use(oneRequest(konnect));
  mountArtifacts(app, konnect, (req) => clientAddress(req, { publicHost: opts.publicHost, trustProxy }));
  mountUploads(app, konnect);
  mountArtifactFromUpload(app);
  const small = [json({ limit: MAX_SMALL_REQUEST_BYTES }), urlencoded({ limit: MAX_SMALL_REQUEST_BYTES, extended: true })];
  const large = [json({ limit: MAX_REQUEST_BYTES }), urlencoded({ limit: MAX_REQUEST_BYTES, extended: true })];
  app.use('/api/session', ...small);
  app.use('/api', ...large);
  // konnect's app calls /mcp with the person's session cookie, from the server's own origin.
  app.use('/mcp', mcpCookieAuth(app.get<WebOptions>(WEB_OPTIONS), app.get(WebPeople), app.get(WebRefresher), konnect));
  app.use('/mcp', mcpTeamRefused());
  const auth = app.get(KonjirAuth);
  app.use('/mcp', (req: Request, res: Response, next: NextFunction) => {
    signedIn(auth, req).then((ok) => {
      if (!ok) return next();
      large[0](req, res, (e?: unknown) => (e ? next(e) : large[1](req, res, next)));
    }, next);
  });
  app.use(...small);
  app.use(tooLarge);
  // konnect's app, at the root; the server's own routes are the module's.
  app.use(webApp(opts.webRoot === undefined ? defaultAppRoot() : opts.webRoot, { pages: [UPLOAD_PAGE] }));
  const host = opts.host ?? '127.0.0.1';
  await app.listen(opts.port ?? 0, host);
  // Its own konnect runs the outbox (REV3, W1.8): at once, for work a stopped process left, then as
  // jobs fall due. A server given to it is its owner's to start.
  if (!opts.konnect && opts.worker !== false) konnect.startWorker();
  const http = app.getHttpServer() as HttpServer;
  const { port } = http.address() as AddressInfo;
  const url = opts.publicHost ? `https://${opts.publicHost}/mcp` : `http://${host}:${port}/mcp`;
  if (!opts.publicHost) origin.origin = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
  // Its own konnect sweeps artifacts' and uploads' stored bytes, as it runs the outbox.
  const stopSweep = !opts.konnect && opts.worker !== false ? startArtifactSweep(artifacts, undefined, (e) => log.warn('artifact sweep failed', { event: 'artifact_sweep_failed', error: String(e) })) : () => undefined;
  const stopUploadSweep = !opts.konnect && opts.worker !== false ? startUploadSweep(uploads, undefined, (e) => log.warn('upload sweep failed', { event: 'upload_sweep_failed', error: String(e) })) : () => undefined;
  // And it purges deleted channels whose week is over (migration 0076), their modules' rows with them.
  const stopChannelSweep = !opts.konnect && opts.worker !== false ? startChannelSweep(konnect, undefined, (e) => log.warn('channel sweep failed', { event: 'channel_sweep_failed', error: String(e) })) : () => undefined;
  let closing: Promise<void> | undefined;
  return {
    url,
    konnect,
    // Closing again, or while it's closing, waits for the same close; after a failed close, it tries again.
    close: () => (closing ??= (async () => {
      try {
        stopSweep();
        stopUploadSweep();
        stopChannelSweep();
        // Listen streams stay open until the client goes; end them so close doesn't wait on them.
        http.closeAllConnections();
        await app.close();
      } finally {
        // Its own konnect, which no one else will close, even if the app's close failed.
        if (!opts.konnect) await konnect.close();
      }
    })().catch((e) => { closing = undefined; throw e; })),
  };
}

/** Whether an answer's Content-Type is an event stream's (text/event-stream), which is never compressed. */
function isEventStream(type: string | number | string[] | undefined): boolean {
  return /(^|,)\s*text\/event-stream\b/i.test(String(type ?? ''));
}

/** Runs the rest of a request in one Konnect.request, ended when its answer is done or the client has gone. */
function oneRequest(konnect: Konnect) {
  return (req: Request, res: Response, next: NextFunction) => {
    konnect.request((end) => {
      res.once('finish', end);
      res.once('close', end);
      next();
    });
  };
}

/**
 * Whether a request to /mcp may send a body over MAX_SMALL_REQUEST_BYTES: only one whose bearer
 * token verifies, as the transport will verify it after (KonjirAuth). A body declared within the
 * small limit needs no check, so most calls cost no extra lookup.
 */
async function signedIn(auth: KonjirAuth, req: Request): Promise<boolean> {
  const declared = req.headers['content-length'];
  if (declared !== undefined && Number(declared) <= MAX_SMALL_REQUEST_BYTES) return false;
  const token = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) return false;
  try {
    await auth.verifyAccessToken(token);
    return true;
  } catch (e) {
    // Only a refusal is a caller not signed in: a check that failed (the database away) is a 5xx.
    if (!(e instanceof OAuthError)) throw e;
    return false;
  }
}

/**
 * A request body over its limit, refused with a message that names the limit the parser applied
 * (MAX_REQUEST_BYTES or MAX_SMALL_REQUEST_BYTES): as a JSON-RPC error on the MCP endpoint, so a
 * client shows it, and as the web API's error elsewhere. Paths match as Express mounts them,
 * whatever their case.
 */
function tooLarge(err: unknown, req: { path?: string }, res: { status(n: number): { json(b: unknown): void }; headersSent?: boolean }, next: (e?: unknown) => void) {
  const e = err as { type?: string; status?: number; limit?: number } | undefined;
  if (e?.type !== 'entity.too.large' || res.headersSent) return next(err);
  const mcp = /^\/mcp(\/|$)/i.test(req.path ?? '');
  const message = e.limit === MAX_REQUEST_BYTES
    ? `the request is over ${MAX_REQUEST_BYTES / (1024 * 1024)} MiB, the most konnect takes in one call: send less at once (a version holds at most 512 KiB of text)`
    : `the request is over ${MAX_SMALL_REQUEST_BYTES / 1024} KiB, the most konnect takes here${mcp ? ' from a caller that hasn\'t signed in' : ''}`;
  if (mcp) res.status(413).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message } });
  else res.status(413).json({ error: 'too_large', message });
}
