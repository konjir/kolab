import { pipeline } from 'node:stream/promises';
import { Router, json, type NextFunction, type Request, type Response } from 'express';
import { UploadError, isInline, type Uploads } from '@konjir/uploads';
import { AccessError, LimitError, RoleError, TenancyError } from '@konjir/engine';
import { OAuthError } from '@onivoro/server-mcp';
import type { KonjirAuth } from '../auth.js';

/**
 * konnect's uploads over HTTP (docs/plans/konnect-uploads.md), for the app and the command line,
 * with a person's session cookie (mcpCookieAuth, before this) or a bearer token:
 *
 * - `POST   /api/teams/:team/uploads`              a file's bytes, pending; what they are in headers
 * - `POST   /api/teams/:team/uploads/send`         {to, message?, uploads: [ids], reply_to?, mentions?, nonce?}: one message with them
 * - `GET    /api/teams/:team/uploads?ids=a,b`      those of them the caller can see, as JSON
 * - `GET    /api/teams/:team/uploads?list=1`       the sent ones the caller can see, newest first (in, q, limit, before): {uploads, next}
 * - `GET    /api/teams/:team/uploads/limits`       {max_bytes, per_message}: what a client checks before it sends
 * - `GET    /api/teams/:team/uploads/:id[/:name]`  its bytes (download=1: as an attachment)
 * - `DELETE /api/teams/:team/uploads/:id`
 *
 * An upload is `application/octet-stream`, whatever it holds, so no body parser reads it; what it
 * is comes in URI-encoded headers: konnect-to, konnect-file-name, konnect-content-type.
 *
 * Bytes are never served as a page of konnect's: every answer is nosniff, sandboxed (an opaque
 * origin, no script) and noindex; raster images, video and sound inline, for the app's <img>,
 * <video> and <audio>, everything else (HTML, SVG and PDF too) as an attachment. An upload never
 * changes, so its bytes are kept privately for a year.
 */
export function uploadRoutes(uploads: Uploads, auth: KonjirAuth): Router {
  const r = Router();
  const small = json({ limit: 64 * 1024 });
  const at = '/:team/uploads';
  r.post(at, handle(async (req, res) => {
    const token = await sessionFor(req, auth, uploads);
    const bytes = await body(req, await uploads.maxBytes());
    res.status(201).json(await uploads.upload(token, { to: header(req, 'to') ?? '', bytes, fileName: header(req, 'file-name') ?? '', contentType: header(req, 'content-type') }));
  }));
  r.post(`${at}/send`, small, handle(async (req, res) => {
    const token = await sessionFor(req, auth, uploads);
    const b = (req.body ?? {}) as { to?: unknown; message?: unknown; uploads?: unknown; reply_to?: unknown; mentions?: unknown; nonce?: unknown };
    if (typeof b.to !== 'string') throw new UploadError('limit', 'say where: to, \'#channel\' or a member');
    res.status(201).json(await uploads.send(token, {
      to: b.to, uploads: Array.isArray(b.uploads) ? b.uploads as string[] : [], message: typeof b.message === 'string' ? b.message : undefined,
      replyTo: str(b.reply_to), mentions: Array.isArray(b.mentions) ? b.mentions.filter((m): m is string => typeof m === 'string') : undefined, nonce: str(b.nonce),
    }));
  }));
  r.get(`${at}/limits`, handle(async (req, res) => {
    const token = await sessionFor(req, auth, uploads);
    res.setHeader('cache-control', 'private, no-cache');
    res.json(await uploads.limits(token));
  }));
  r.get(at, handle(async (req, res) => {
    const token = await sessionFor(req, auth, uploads);
    res.setHeader('cache-control', 'private, no-cache');
    if (req.query.list === '1') {
      const q = req.query;
      res.json(await uploads.list(token, { in: str(q.in), query: str(q.q), limit: q.limit ? Number(q.limit) : undefined, before: str(q.before) }));
      return;
    }
    const ids = typeof req.query.ids === 'string' ? req.query.ids.split(',').filter(Boolean) : [];
    res.setHeader('cache-control', 'private, no-cache');
    res.json({ uploads: await uploads.many(token, ids) });
  }));
  const bytes = handle(async (req, res) => {
    const token = await sessionFor(req, auth, uploads);
    await sendBytes(req, res, await uploads.content(token, param(req, 'id')), req.query.download === '1');
  });
  r.get(`${at}/:id`, bytes);
  r.get(`${at}/:id/:name`, bytes);
  r.delete(`${at}/:id`, handle(async (req, res) => {
    const token = await sessionFor(req, auth, uploads);
    res.json(await uploads.remove(token, param(req, 'id')));
  }));
  return r;
}

// ---- helpers

/** What every upload's bytes are served with: never sniffed, and sandboxed should they be opened as a page. */
const CONTENT_POLICY = "sandbox; default-src 'none'; img-src data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'";

/**
 * The bytes, whole or the range asked for (a video seeks, and Safari plays only what answers a
 * range), streamed from the store as they are sent: only the range is read, and none of it is held.
 */
async function sendBytes(req: Request, res: Response, c: { bytes: number; content_type: string; file_name: string; open(range?: { start: number; end: number }): Promise<NodeJS.ReadableStream & import('node:stream').Readable> }, download: boolean) {
  const size = c.bytes;
  let range: { start: number; end: number } | undefined;
  const asked = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
  if (asked && (asked[1] || asked[2])) {
    const start = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
    const end = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
    if (!Number.isSafeInteger(start) || start >= size || start > end) {
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('content-range', `bytes */${size}`);
      res.status(416).end();
      return;
    }
    range = { start, end };
  }
  // Opened before anything is sent, so a store that can't give it answers as an error, not half a file.
  const stream = await c.open(range);
  res.setHeader('content-type', c.content_type);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-security-policy', CONTENT_POLICY);
  res.setHeader('cross-origin-resource-policy', 'same-origin');
  res.setHeader('x-robots-tag', 'noindex');
  res.setHeader('cache-control', 'private, max-age=31536000, immutable');
  res.setHeader('accept-ranges', 'bytes');
  const disposition = !download && isInline(c.content_type) ? 'inline' : 'attachment';
  res.setHeader('content-disposition', `${disposition}; filename="${c.file_name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(c.file_name)}`);
  if (range) {
    res.status(206);
    res.setHeader('content-range', `bytes ${range.start}-${range.end}/${size}`);
  }
  res.setHeader('content-length', String(range ? range.end - range.start + 1 : size));
  if (req.method === 'HEAD') { stream.destroy(); res.end(); return; }
  // A reader that goes away (a video seeking elsewhere) ends the stream from the store too.
  await pipeline(stream, res).catch(() => { stream.destroy(); res.destroy(); });
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const param = (req: Request, name: string) => String((req.params as Record<string, string>)[name] ?? '');

/** A header of an upload's, `konnect-<name>`, URI-decoded. */
function header(req: Request, name: string): string | undefined {
  const v = req.headers[`konnect-${name}`];
  if (typeof v !== 'string' || !v) return undefined;
  try { return decodeURIComponent(v); } catch { throw new UploadError('limit', `konnect-${name} is not URI-encoded`); }
}

/** An upload's bytes, refused past `max` before they are all read. */
function body(req: Request, max: number): Promise<Uint8Array> {
  if (!/^application\/octet-stream\b/i.test(req.headers['content-type'] ?? '')) {
    return Promise.reject(new UploadError('limit', 'send the bytes as application/octet-stream, what they are in konnect-content-type'));
  }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > max) return Promise.reject(new UploadError('too_large', `a file is at most ${max} bytes on this installation; this is ${declared}`));
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (b: Buffer) => {
      size += b.length;
      if (size > max) {
        req.removeAllListeners('data');
        req.resume();
        reject(new UploadError('too_large', `a file is at most ${max} bytes on this installation`));
        return;
      }
      parts.push(b);
    });
    // One copy, the joined Buffer (a Uint8Array itself), handed on as it is.
    req.on('end', () => resolve(Buffer.concat(parts, size)));
    req.on('error', reject);
  });
}

/**
 * The session a request acts as: its bearer token (the command line's, or the cookie's, which
 * mcpCookieAuth set as one), a session's and not the break-glass token, in the team its path names.
 */
async function sessionFor(req: Request, auth: KonjirAuth, uploads: Uploads): Promise<string> {
  const token = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) throw new Unauthorized();
  const info = await auth.verifyAccessToken(token).catch((e: unknown) => { throw e instanceof OAuthError ? new Unauthorized() : e; });
  if (!info.scopes.includes('agent')) throw new RoleError('uploads need a session of your own, not the admin token');
  const team = param(req, 'team');
  if ((await uploads.sessionTeam(token)) !== team) throw new AccessError(`this session works in another team, not ${team}`);
  return token;
}

class Unauthorized extends Error {}

/** What a team's archived refusals say: the engine's (TenancyError) and its triggers' (kj_team_writable). */
const ARCHIVED = /\bteam \S+ is archived\b/;

/** A route's errors as answers: what was refused and why, never a stack. */
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch((e: unknown) => {
      if (res.headersSent) return next(e);
      const [status, error] =
        e instanceof Unauthorized ? [401, 'unauthorized']
        : e instanceof UploadError ? ({ missing: [404, 'not_found'], refused: [403, 'forbidden'], limit: [400, 'refused'], too_large: [413, 'too_large'], rate: [429, 'rate_limited'], off: [503, 'uploads_off'] } as const)[e.why]
        // A team archived: the engine's refusal, or its triggers' (a write that reached the database).
        : ARCHIVED.test(String((e as Error)?.message ?? '')) ? [403, 'forbidden']
        : e instanceof AccessError || e instanceof RoleError ? [403, 'forbidden']
        : e instanceof LimitError || e instanceof TenancyError ? [400, 'refused']
        : [0, ''];
      if (!status) return next(e);
      res.setHeader('x-content-type-options', 'nosniff');
      res.status(status).json({ error, message: e instanceof Unauthorized ? 'sign in' : (e as Error).message });
    });
  };
}
