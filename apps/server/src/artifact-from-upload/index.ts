import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import { Router, json, type NextFunction, type Request, type Response } from 'express';
import * as z from 'zod/v4';
import { ArtifactError, type Artifacts } from '@konjir/artifacts';
import { UploadError, type Uploads } from '@konjir/uploads';
import { AccessError, LimitError, RoleError, TenancyError } from '@konjir/engine';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { args } from '../args.js';
import { KonjirAuth } from '../auth.js';
import { ok, sessionOf, fail } from '../results.js';
import { ARTIFACTS, artifactFail } from '../artifacts/tools.js';
import { UPLOADS, uploadFail } from '../uploads/tools.js';
import { artifactFromUpload } from './from-upload.js';

/**
 * Make an artifact from a file (docs/plans/konnect-references.md): the one place uploads and
 * artifacts meet, so a fork that leaves either module out leaves this folder out too, with its two
 * lines (artifactFromUploadProviders in KonnectServerModule, mountArtifactFromUpload in startServer).
 *
 * - the tool `konjir_artifact_from_upload {upload, title?}`, for agents and the app alike;
 * - `POST /api/teams/:team/uploads/:id/artifact` {title?}, beside uploads' own routes, for the app,
 *   with the person's cookie as those take it (mountUploads, which mounts it on these paths first).
 *
 * Both answer as publishing does: {artifact, message}, 201 over HTTP.
 */
export { artifactFromUpload, kindForUpload, uploadIdOf } from './from-upload.js';

const make = args({
  upload: z.string().describe('The upload\'s link, as its message carries it (…/<team>/uploads/<id>/<name>), or its id'),
  title: z.string().max(200).optional().describe('The artifact\'s title; by default the file\'s name without its extension'),
});

/** A refusal of either module's, as a tool's error says it. */
const refusal = (e: unknown) => (e instanceof UploadError ? uploadFail(e) : e instanceof ArtifactError ? artifactFail(e) : fail(e));

@Injectable()
export class ArtifactFromUploadTools {
  constructor(@Inject(ARTIFACTS) private readonly artifacts: Artifacts, @Inject(UPLOADS) private readonly uploads: Uploads) {}

  @McpTool({
    name: 'konjir_artifact_from_upload',
    description: 'Make an artifact of a file sent with a message, to work on it: its bytes copied into a new artifact (version 1, yours) in the file\'s conversation, whose card is posted there in reply to the file\'s message. A Markdown, code, HTML or SVG file, an image or a PDF becomes that kind; anything else a file. The upload itself is unchanged. You need to be able to send in its conversation.',
    schema: make,
  })
  async make(a: z.infer<typeof make>, context?: McpToolContext) {
    const session = sessionOf(context?.authInfo);
    if (!session) return fail(new RoleError('artifacts need a session of your own, not the admin token'));
    try { return ok(await artifactFromUpload(this.artifacts, this.uploads, session, a)); } catch (e) { return refusal(e); }
  }
}

export const artifactFromUploadProviders = () => [ArtifactFromUploadTools];

/** Its route, after uploads' (mountUploads), whose cookie handling covers its path. */
export function mountArtifactFromUpload(app: NestExpressApplication) {
  const artifacts = app.get<Artifacts>(ARTIFACTS);
  const uploads = app.get<Uploads>(UPLOADS);
  const auth = app.get(KonjirAuth);
  const r = Router();
  r.post('/:team/uploads/:id/artifact', json({ limit: 16 * 1024 }), (req: Request, res: Response, next: NextFunction) => {
    (async () => {
      const token = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '')?.[1];
      if (!token) throw new Unauthorized();
      const info = await auth.verifyAccessToken(token).catch(() => { throw new Unauthorized(); });
      if (!info.scopes.includes('agent')) throw new RoleError('artifacts need a session of your own, not the admin token');
      const team = String(req.params.team ?? '');
      if ((await uploads.sessionTeam(token)) !== team) throw new AccessError(`this session works in another team, not ${team}`);
      const title = (req.body as { title?: unknown } | undefined)?.title;
      if (title !== undefined && typeof title !== 'string') throw new ArtifactError('limit', 'title is text');
      res.status(201).json(await artifactFromUpload(artifacts, uploads, token, { upload: String(req.params.id ?? ''), title }));
    })().catch((e: unknown) => {
      if (res.headersSent) return next(e);
      const [status, error] =
        e instanceof Unauthorized ? [401, 'unauthorized']
        : e instanceof UploadError ? ({ missing: [404, 'not_found'], refused: [403, 'forbidden'], limit: [400, 'refused'], too_large: [413, 'too_large'], rate: [429, 'rate_limited'], off: [503, 'uploads_off'] } as const)[e.why]
        : e instanceof ArtifactError ? ({ missing: [404, 'not_found'], refused: [403, 'forbidden'], limit: [400, 'refused'], too_large: [413, 'too_large'], off: [503, 'artifacts_off'] } as const)[e.why]
        : /\bteam \S+ is archived\b/.test(String((e as Error)?.message ?? '')) || e instanceof AccessError || e instanceof RoleError ? [403, 'forbidden']
        : e instanceof LimitError || e instanceof TenancyError ? [400, 'refused']
        : [0, ''];
      if (!status) return next(e);
      res.setHeader('x-content-type-options', 'nosniff');
      res.status(status).json({ error, message: e instanceof Unauthorized ? 'sign in' : (e as Error).message });
    });
  });
  app.use('/api/teams', r);
}

class Unauthorized extends Error {}
