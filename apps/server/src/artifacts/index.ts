import type { Request } from 'express';
import type { Artifacts } from '@konjir/artifacts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { ChannelPurgeHook, Konnect } from '@konjir/engine';
import { KonjirAuth } from '../auth.js';
import { WEB_OPTIONS, type WebOptions } from '../tokens.js';
import { WebPeople, WebRefresher } from '../web/auth.js';
import { mcpCookieAuth, mcpTeamRefused } from '../web/mcp-cookie.js';
import { artifactRoutes, publicArtifactRoutes } from './http.js';
import { ARTIFACTS, ArtifactTools } from './tools.js';

/**
 * Artifacts in konnect's server (docs/plans/konnect-artifacts.md): everything of theirs here is in
 * this folder, over the module that does the work (libs/artifacts). The server meets it in three
 * places, each one line, so a fork that doesn't want artifacts takes those out with this folder:
 * its providers, its items and its channel-purge hook in KonnectServerModule (artifactProviders, artifactItems, artifactPurgeHook), its routes (mountArtifacts) and its
 * sweep (startArtifactSweep) in startServer.
 */
export { ArtifactOrigin, artifactStoreFromEnv, engineHost, makeArtifacts } from './host.js';
export { ARTIFACTS, ArtifactTools } from './tools.js';
export { artifactItem, artifactItems } from './items.js';

/** What artifacts keep of a channel, which go with it when it is purged (Konnect.onChannelPurged, migration 0076). */
export const artifactPurgeHook = (artifacts: Artifacts): ChannelPurgeHook => ({
  name: 'artifacts',
  count: (q, team, channel) => artifacts.inChannel(q, team, channel),
  purge: (tx, team, channel) => artifacts.purgeChannel(tx, team, channel),
});

/** Its tools, over the module given. */
export const artifactProviders = (artifacts: Artifacts) => [{ provide: ARTIFACTS, useValue: artifacts }, ArtifactTools];

/** Its routes, with the person's cookie as /mcp takes it, before the server's body parsers. */
export function mountArtifacts(app: NestExpressApplication, konnect: Konnect, addressOf: (req: Request) => string | undefined) {
  const artifacts = app.get<Artifacts>(ARTIFACTS);
  const options = app.get<WebOptions>(WEB_OPTIONS);
  const teamOf = (req: Request) => /^\/([^/]+)\/artifacts(?:\/|$)/.exec(req.path)?.[1];
  app.use('/api/teams', mcpCookieAuth(options, app.get(WebPeople), app.get(WebRefresher), konnect, { anyBody: true, teamOf }));
  app.use('/api/teams', mcpTeamRefused());
  app.use('/api/teams', artifactRoutes(artifacts, app.get(KonjirAuth)));
  app.use('/api/public/artifacts', publicArtifactRoutes(artifacts, addressOf));
}

/**
 * Removes stored bytes nothing shows any more (Artifacts.sweep), every `ms` (10 minutes), from
 * one process at a time as the outbox does: each sweep's work is idempotent, so two at once only
 * repeat a little. Gives back what stops it.
 */
export function startArtifactSweep(artifacts: Artifacts, ms = 10 * 60_000, log: (e: unknown) => void = () => undefined): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    artifacts.sweep().catch(log).finally(() => { running = false; });
  };
  const timer = setInterval(tick, ms);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
