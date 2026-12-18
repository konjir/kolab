import { Module, RequestMethod, type DynamicModule, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { McpHttpModule } from '@onivoro/server-mcp';
import type { Konnect } from '@konjir/engine';
import { AdminTools, BreakGlassAudit, TenancyTools } from './admin-tools.js';
import { AgentTools } from './agent-tools.js';
import { MemberTools } from './member-tools.js';
import { TeamTools } from './team-tools.js';
import { KonjirAuth } from './auth.js';
import { HealthController } from './health.controller.js';
import { Inboxes } from './inboxes.js';
import { ListenScope } from './listen-scope.js';
import { ListenStreams } from './listen-streams.js';
import { McpClients } from './mcp-clients.js';
import { OlderArguments } from './older-names.js';
import { AgentStates } from './agent-states.js';
import { SERVER_INSTRUCTIONS } from './instructions.js';
import { KONNECT, MCP_ROUTE, OAUTH_OPTIONS, PUSH_OPTIONS, SERVER_INFO, SERVER_OPTIONS, WEB_OPTIONS, type PushOptions, type ServerOptions } from './tokens.js';
import { AgentConfigTools } from './agent-config.js';
import { AgentQuestionTools } from './agent-questions.js';
import { PushNotifications, PushTools } from './push.js';
import type { IdentityProvider } from './oauth/identity.js';
import { OAuthController } from './oauth/oauth.controller.js';
import { WebPeople, WebRefresher, WebSessionGuard } from './web/auth.js';
import { WebSessionController } from './web/web.controller.js';
import { WebService } from './web/web.service.js';
import type { Artifacts } from '@konjir/artifacts';
import { artifactProviders, makeArtifacts } from './artifacts/index.js';
import type { Uploads } from '@konjir/uploads';
import { makeUploads, uploadItems, uploadProviders } from './uploads/index.js';
import { artifactItems } from './artifacts/index.js';
import { itemProviders, makeItems } from './items/index.js';
import { artifactFromUploadProviders } from './artifact-from-upload/index.js';
import type { Pins } from '@konjir/pins';
import { makePins, pinPurgeHook, pinProviders } from './pins/index.js';
import { ChannelRemovalTools } from './channel-removal-tools.js';
import { artifactPurgeHook } from './artifacts/index.js';
import { uploadPurgeHook } from './uploads/index.js';
import { Origin } from './blob-store.js';

/**
 * Whether `spec` names an npm package at one exact version (`@konjir/konnect@1.2.3`, `team@1.2.3-rc.1`):
 * what `npx` may be told to run (W3.7). A bare name or a range would run whatever is published under it next.
 */
export const isPinnedNpmSpec = (spec: string) => /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*@(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/.test(spec);

export interface KonnectServerModuleOptions extends ServerOptions {
  konnect: Konnect;
  /** The one public hostname a TLS proxy serves it on (e.g. konnect.konjir.com). */
  publicHost?: string;
  /** Hosts it answered on before (KONJIR_LEGACY_HOSTS, web/hosts.ts), which installed clients still call. */
  legacyHosts?: string[];
  /** How often a web event stream checks its team's versions, in ms (3 s by default). */
  webVersionsPollMs?: number;
  /**
   * Who signs people in (D55): GitHub in production; several are
   * offered on konnect's sign-in page in this order. Without one, there is no OAuth, and only
   * hand-issued tokens work.
   */
  identity?: IdentityProvider | IdentityProvider[];
  /** Whether the web interface still takes a pasted session token: by default, only when there is no identity provider. */
  webTokenSignIn?: boolean;
  /** The published konnect CLI's npm spec, pinned to an exact version (KONJIR_CLI_NPM_SPEC, W3.7). */
  cliNpmSpec?: string;
  /** Push notifications to konnect's app (S4): off without an Expo access token. */
  push?: PushOptions;
  /** As OAuthOptions.trustProxy (KONJIR_TRUST_PROXY). */
  trustProxy?: boolean;
  /** Artifacts (artifacts/index.ts): startServer gives them their store; without, they are off. */
  artifacts?: Artifacts;
  /** Uploads (uploads/index.ts): startServer gives them their store; without, they are off. */
  uploads?: Uploads;
  /** Pins (pins/index.ts): startServer's, which it sweeps; without, the module's own. */
  pins?: Pins;
  /** The installation's origin, where its links lead (blob-store.ts' Origin): startServer's, which artifacts' and uploads' links share. */
  origin?: Origin;
}

/**
 * konnect over MCP, served by @onivoro/server-mcp as a stateless Streamable
 * HTTP endpoint at /mcp (MCP 2026-07-28, with the SDK's fallback for 2025-era clients),
 * plus GET /healthz, the web interface's API and server-sent events under /api (API8), and konnect's
 * OAuth 2.1 authorization server (D55): its metadata under /.well-known, its endpoints under /oauth.
 * startServer serves the web interface's pages themselves.
 */
@Module({})
export class KonnectServerModule implements NestModule {
  /**
   * A listen stream may subscribe only to its own session's team's resources (D50). ListenScope
   * sees subscriptions/listen alone, which suffices only while the transport is stateless (no
   * `session` below): a 2025-era resources/subscribe would bypass it.
   */
  configure(consumer: MiddlewareConsumer) {
    // A tool call's `kolab` argument, as older clients send it, is its `team` (OlderArguments): first, so all that reads the call sees it so.
    consumer.apply(OlderArguments).forRoutes({ path: MCP_ROUTE, method: RequestMethod.POST });
    consumer.apply(ListenScope).forRoutes({ path: MCP_ROUTE, method: RequestMethod.POST });
    // Who connects: each client's name and version, logged when the server is given a clientLog (McpClients).
    consumer.apply(McpClients).forRoutes({ path: MCP_ROUTE, method: RequestMethod.POST });
  }

  static register(options: KonnectServerModuleOptions): DynamicModule {
    const { konnect, publicHost, legacyHosts = [], webVersionsPollMs, identity, webTokenSignIn, cliNpmSpec, push, trustProxy, artifacts: givenArtifacts, uploads: givenUploads, pins: givenPins, origin = new Origin(), ...serverOptions } = options;
    if (cliNpmSpec !== undefined && !isPinnedNpmSpec(cliNpmSpec)) throw new Error(`KONJIR_CLI_NPM_SPEC is a package pinned to an exact version, such as @konjir/konnect@1.2.3, not ${JSON.stringify(cliNpmSpec)}`);
    const handIssuedTokens = serverOptions.handIssuedTokens !== false;
    const identities = identity === undefined ? [] : Array.isArray(identity) ? identity : [identity];
    const ids = identities.map((i) => i.id);
    if (new Set(ids).size !== ids.length || ids.some((i) => !/^[a-z][a-z0-9-]{0,31}$/.test(i))) throw new Error(`identity providers have distinct lowercase ids, not ${ids.join(', ')}`);
    const artifacts = givenArtifacts ?? makeArtifacts(konnect, { store: null, origin });
    const uploads = givenUploads ?? makeUploads(konnect, { store: null, origin });
    const pins = givenPins ?? makePins(konnect);
    // The things a message can point at: channels, and each module's kind, one line each (items/index.ts).
    const items = makeItems(konnect, origin, [artifactItems(artifacts), uploadItems(uploads)]);
    // What each module keeps of a channel goes with it when the channel is purged (migration 0076), one line each.
    for (const hook of [artifactPurgeHook(artifacts), uploadPurgeHook(uploads), pinPurgeHook(pins)]) konnect.onChannelPurged(hook);
    return {
      module: KonnectServerModule,
      imports: [
        McpHttpModule.registerAndServeHttp({
          metadata: { ...SERVER_INFO, instructions: SERVER_INSTRUCTIONS },
          route: MCP_ROUTE,
          // Its acceptListenStream gates each listen stream as it opens (D41).
          authStrategy: KonjirAuth,
          // A request without a valid token gets 401, naming the protected-resource metadata that
          // leads an MCP client to konnect's authorization server (D55). Behind the TLS proxy, its URL
          // is the public one; on loopback, the request's own origin.
          requireBearerAuth: publicHost
            ? { resourceMetadataUrl: `https://${publicHost}/.well-known/oauth-protected-resource/${MCP_ROUTE}` }
            : true,
          // Only a Konjir admin's own session and the break-glass token see the admin verbs (W2.22).
          toolVisibility: 'authorized',
          exposeErrorMessages: false,
          // DNS-rebinding guard. Locally, a loopback host name on any port, whatever forwarding headers
          // say, and no browser origin but our own; behind the TLS proxy, its host name, its legacy
          // hosts (web/hosts.ts) or loopback, and no browser origin but its own: konnect's app's.
          ...(publicHost
            ? { allowedHosts: [publicHost, ...legacyHosts, 'localhost', '127.0.0.1', '[::1]'], allowedOrigins: [`https://${publicHost}`] }
            : { trustForwardedHosts: false }),
        }),
      ],
      controllers: [HealthController, OAuthController, WebSessionController],
      providers: [
        { provide: KONNECT, useValue: konnect },
        { provide: SERVER_OPTIONS, useValue: { ...serverOptions, handIssuedTokens } },
        { provide: OAUTH_OPTIONS, useValue: { identities, publicHost, legacyHosts, trustProxy } },
        { provide: PUSH_OPTIONS, useValue: push ?? { accessToken: null, preview: true } },
        {
          provide: WEB_OPTIONS,
          useValue: {
            adminToken: serverOptions.adminToken, publicHost, trustProxy, versionsPollMs: webVersionsPollMs,
            // One button on the web page, which leads to konnect's own sign-in page, where each provider has its own.
            tokenSignIn: webTokenSignIn ?? !identities.length, identityLabel: identities.length ? identities.map((i) => i.label).join(' or ') : undefined, handIssuedTokens, cliNpmSpec,
            // How long a grant lasts past its last refresh: the refresh token's cookie lasts as long.
            grantTtlS: () => konnect.oauth.refreshTtlS,
          },
        },
        WebService,
        WebPeople,
        WebRefresher,
        WebSessionGuard,
        KonjirAuth,
        AgentTools,
        MemberTools,
        PushTools,
        AgentConfigTools,
        AgentQuestionTools,
        PushNotifications,
        TeamTools,
        AdminTools,
        BreakGlassAudit,
        TenancyTools,
        Inboxes,
        ListenStreams,
        AgentStates,
        ListenScope,
        McpClients,
        OlderArguments,
        ...artifactProviders(artifacts),
        ...uploadProviders(uploads),
        ...itemProviders(items),
        ...artifactFromUploadProviders(),
        ...pinProviders(pins),
        ChannelRemovalTools,
      ],
    };
  }
}
