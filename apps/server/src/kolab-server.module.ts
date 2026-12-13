import { Module, RequestMethod, type DynamicModule, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { McpHttpModule } from '@onivoro/server-mcp';
import { appWebOrigins, type Kolab } from '@konjir/engine';
import { AdminTools, BreakGlassAudit, TenancyTools } from './admin-tools.js';
import { AgentTools } from './agent-tools.js';
import { MemberTools } from './member-tools.js';
import { TeamTools } from './team-tools.js';
import { DocTools } from './doc-tools.js';
import { KonjirAuth } from './auth.js';
import { HealthController } from './health.controller.js';
import { Inboxes } from './inboxes.js';
import { ListenScope } from './listen-scope.js';
import { ListenStreams } from './listen-streams.js';
import { McpClients } from './mcp-clients.js';
import { McpWording } from './wording.js';
import { AgentStates } from './agent-states.js';
import { InstructionsAccess, OperatingInstructions, ReviewerInstructions, SERVER_INSTRUCTIONS } from './instructions.js';
import { KOLAB, MCP_ROUTE, OAUTH_OPTIONS, PUSH_OPTIONS, SERVER_INFO, SERVER_OPTIONS, WEB_OPTIONS, type PushOptions, type ServerOptions } from './tokens.js';
import { AgentConfigTools } from './agent-config.js';
import { AgentQuestionTools } from './agent-questions.js';
import { PushNotifications, PushTools } from './push.js';
import type { IdentityProvider } from './oauth/identity.js';
import { OAuthController } from './oauth/oauth.controller.js';
import { WebPeople, WebRefresher, WebSessionGuard } from './web/auth.js';
import { WebController, WebSessionController } from './web/web.controller.js';
import { WebEventsController, WebStreams } from './web/events.controller.js';
import { WebService } from './web/web.service.js';

/**
 * Whether `spec` names an npm package at one exact version (`@konjir/kolab@1.2.3`, `kolab@1.2.3-rc.1`):
 * what `npx` may be told to run (W3.7). A bare name or a range would run whatever is published under it next.
 */
export const isPinnedNpmSpec = (spec: string) => /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*@(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/.test(spec);

export interface KolabServerModuleOptions extends ServerOptions {
  kolab: Kolab;
  /** The public hostname a TLS proxy serves this Kolab on (e.g. kolab.konjir.com). */
  publicHost?: string;
  /** konnect's host (KONJIR_KONNECT_HOST): its origin may call /mcp, behind the public host too. */
  konnectHost?: string;
  /** Host names beside loopback's that a local Kolab answers on (kolab.localhost, beside konnect.localhost). */
  localHosts?: string[];
  /** How often a web event stream checks its kolab's versions, in ms (3 s by default). */
  webVersionsPollMs?: number;
  /**
   * Who signs people in (D55): GitHub, and Apple once it is set up, in production; several are
   * offered on Kolab's sign-in page in this order. Without one, there is no OAuth, and only
   * hand-issued tokens work.
   */
  identity?: IdentityProvider | IdentityProvider[];
  /** Whether the web interface still takes a pasted session token: by default, only when there is no identity provider. */
  webTokenSignIn?: boolean;
  /** The published kolab CLI's npm spec, pinned to an exact version (KONJIR_CLI_NPM_SPEC, W3.7). */
  cliNpmSpec?: string;
  /** Push notifications to konnect's app (S4): off without an Expo access token. */
  push?: PushOptions;
  /** As OAuthOptions.trustProxy (KONJIR_TRUST_PROXY). */
  trustProxy?: boolean;
}

/**
 * Kolab over MCP, served by @onivoro/server-mcp as a stateless Streamable
 * HTTP endpoint at /mcp (MCP 2026-07-28, with the SDK's fallback for 2025-era clients),
 * plus GET /healthz, the web interface's API and server-sent events under /api (API8), and Kolab's
 * OAuth 2.1 authorization server (D55): its metadata under /.well-known, its endpoints under /oauth.
 * startServer serves the web interface's pages themselves.
 */
@Module({})
export class KolabServerModule implements NestModule {
  /**
   * A listen stream may subscribe only to its own session's kolab's resources (D50). ListenScope
   * sees subscriptions/listen alone, which suffices only while the transport is stateless (no
   * `session` below): a 2025-era resources/subscribe would bypass it. apps/cli/test/listen.test.ts
   * pins that.
   */
  configure(consumer: MiddlewareConsumer) {
    // How its errors name the CLI's commands, by the client it comes from (McpWording): first, so all that answers it runs within it.
    consumer.apply(McpWording).forRoutes({ path: MCP_ROUTE, method: RequestMethod.POST });
    consumer.apply(ListenScope).forRoutes({ path: MCP_ROUTE, method: RequestMethod.POST });
    // Who connects: each client's name and version, logged when the server is given a clientLog (McpClients).
    consumer.apply(McpClients).forRoutes({ path: MCP_ROUTE, method: RequestMethod.POST });
  }

  static register(options: KolabServerModuleOptions): DynamicModule {
    const { kolab, publicHost, konnectHost, localHosts = [], webVersionsPollMs, identity, webTokenSignIn, cliNpmSpec, push, trustProxy, ...serverOptions } = options;
    if (cliNpmSpec !== undefined && !isPinnedNpmSpec(cliNpmSpec)) throw new Error(`KONJIR_CLI_NPM_SPEC is a package pinned to an exact version, such as @konjir/kolab@1.2.3, not ${JSON.stringify(cliNpmSpec)}`);
    const handIssuedTokens = serverOptions.handIssuedTokens !== false;
    const identities = identity === undefined ? [] : Array.isArray(identity) ? identity : [identity];
    const ids = identities.map((i) => i.id);
    if (new Set(ids).size !== ids.length || ids.some((i) => !/^[a-z][a-z0-9-]{0,31}$/.test(i))) throw new Error(`identity providers have distinct lowercase ids, not ${ids.join(', ')}`);
    return {
      module: KolabServerModule,
      imports: [
        McpHttpModule.registerAndServeHttp({
          metadata: { ...SERVER_INFO, instructions: SERVER_INSTRUCTIONS },
          route: MCP_ROUTE,
          // Its acceptListenStream gates each listen stream as it opens (D41).
          authStrategy: KonjirAuth,
          // A request without a valid token gets 401, naming the protected-resource metadata that
          // leads an MCP client to Kolab's authorization server (D55). Behind the TLS proxy, its URL
          // is the public one; on loopback, the request's own origin.
          requireBearerAuth: publicHost
            ? { resourceMetadataUrl: `https://${publicHost}/.well-known/oauth-protected-resource/${MCP_ROUTE}` }
            : true,
          // Only a Konjir admin's own session and the break-glass token see the admin verbs (W2.22).
          toolVisibility: 'authorized',
          exposeErrorMessages: false,
          // DNS-rebinding guard. Locally, a loopback host name on any port, whatever forwarding headers
          // say, and no browser origin but our own; behind the TLS proxy, its host name or loopback,
          // and its own origin or konnect's app's in a browser (appWebOrigins; server.ts's appCors
          // answers that one's CORS, and locally stands in for this list).
          ...(publicHost
            ? { allowedHosts: [publicHost, 'localhost', '127.0.0.1', '[::1]'], allowedOrigins: [`https://${publicHost}`, ...appWebOrigins(kolab.appRedirects.devSchemes), ...(konnectHost ? [`https://${konnectHost}`] : [])] }
            : localHosts.length ? { allowedHosts: ['localhost', '127.0.0.1', '[::1]', ...localHosts] } : { trustForwardedHosts: false }),
        }),
      ],
      controllers: [HealthController, OAuthController, WebSessionController, WebController, WebEventsController],
      providers: [
        { provide: KOLAB, useValue: kolab },
        { provide: SERVER_OPTIONS, useValue: { ...serverOptions, handIssuedTokens } },
        { provide: OAUTH_OPTIONS, useValue: { identities, publicHost, localHosts, konnectHost, trustProxy } },
        { provide: PUSH_OPTIONS, useValue: push ?? { accessToken: null, preview: true } },
        {
          provide: WEB_OPTIONS,
          useValue: {
            adminToken: serverOptions.adminToken, publicHost, localHosts, konnectHost, trustProxy, versionsPollMs: webVersionsPollMs,
            // One button on the web page, which leads to Kolab's own sign-in page, where each provider has its own.
            tokenSignIn: webTokenSignIn ?? !identities.length, identityLabel: identities.length ? identities.map((i) => i.label).join(' or ') : undefined, handIssuedTokens, cliNpmSpec,
            // How long a grant lasts past its last refresh: the refresh token's cookie lasts as long.
            grantTtlS: () => kolab.oauth.refreshTtlS,
          },
        },
        WebService,
        WebPeople,
        WebRefresher,
        WebSessionGuard,
        WebStreams,
        KonjirAuth,
        AgentTools,
        MemberTools,
        PushTools,
        AgentConfigTools,
        AgentQuestionTools,
        PushNotifications,
        TeamTools,
        DocTools,
        AdminTools,
        BreakGlassAudit,
        TenancyTools,
        Inboxes,
        ListenStreams,
        AgentStates,
        ListenScope,
        McpClients,
        McpWording,
        OperatingInstructions,
        ReviewerInstructions,
        InstructionsAccess,
      ],
    };
  }
}
