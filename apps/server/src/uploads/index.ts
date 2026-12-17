import type { Request } from 'express';
import type { Uploads } from '@konjir/uploads';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { ChannelPurgeHook, Konnect } from '@konjir/engine';
import { KonjirAuth } from '../auth.js';
import { WEB_OPTIONS, type WebOptions } from '../tokens.js';
import { WebPeople, WebRefresher } from '../web/auth.js';
import { mcpCookieAuth, mcpTeamRefused } from '../web/mcp-cookie.js';
import { uploadRoutes } from './http.js';
import { UPLOADS, UploadTools } from './tools.js';

/**
 * Uploads in konnect's server (docs/plans/konnect-uploads.md): everything of theirs here is in this
 * folder, over the module that does the work (libs/uploads). The server meets it in a few places,
 * each one line, so a fork that doesn't want uploads takes those out with this folder: its module
 * (makeUploads), its providers, its items and its channel-purge hook in KonnectServerModule (uploadProviders, uploadItems,
 * uploadPurgeHook), and its routes
 * (mountUploads) and its sweep (startUploadSweep) in startServer.
 */
export { engineHost, makeUploads } from './host.js';
export { UPLOADS, UploadTools } from './tools.js';
export { uploadItem, uploadItems } from './items.js';

/** Its tools, over the module given. */
/** An upload's page in konnect's app, where its message's link goes: the app's although it ends in the file's name. */
export const UPLOAD_PAGE = /^\/[a-z0-9][a-z0-9-]{0,39}\/uploads\/[0-9A-HJKMNP-TV-Z]{26}\/[^/]+$/;

/** What uploads keep of a channel, which go with it when it is purged (Konnect.onChannelPurged, migration 0076): its files, counted as `files`. */
export const uploadPurgeHook = (uploads: Uploads): ChannelPurgeHook => ({
  name: 'files',
  count: (q, team, channel) => uploads.inChannel(q, team, channel),
  purge: (tx, team, channel) => uploads.purgeChannel(tx, team, channel),
});

export const uploadProviders = (uploads: Uploads) => [{ provide: UPLOADS, useValue: uploads }, UploadTools];

/** Its routes, with the person's cookie as /mcp takes it, before the server's body parsers. */
export function mountUploads(app: NestExpressApplication, konnect: Konnect) {
  const uploads = app.get<Uploads>(UPLOADS);
  const teamOf = (req: Request) => /^\/([^/]+)\/uploads(?:\/|$)/.exec(req.path)?.[1];
  app.use('/api/teams', mcpCookieAuth(app.get<WebOptions>(WEB_OPTIONS), app.get(WebPeople), app.get(WebRefresher), konnect, { anyBody: true, teamOf }));
  app.use('/api/teams', mcpTeamRefused());
  app.use('/api/teams', uploadRoutes(uploads, app.get(KonjirAuth)));
}

/**
 * Removes pending uploads a day old and stored bytes nothing shows any more (Uploads.sweep), every
 * `ms` (10 minutes). Each sweep's work is idempotent, so two servers at once only repeat a little.
 * Gives back what stops it.
 */
export function startUploadSweep(uploads: Uploads, ms = 10 * 60_000, log: (e: unknown) => void = () => undefined): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    uploads.sweep().catch(log).finally(() => { running = false; });
  };
  const timer = setInterval(tick, ms);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
