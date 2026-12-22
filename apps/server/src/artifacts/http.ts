import { Router, json, type NextFunction, type Request, type Response } from 'express';
import { ArtifactError, EDITS, type Artifacts, type Edit, type TableOp } from '@konjir/artifacts';
import { AccessError, LimitError, RoleError, TenancyError } from '@konjir/engine';
import { OAuthError } from '@onivoro/server-mcp';
import type { KonjirAuth } from '../auth.js';

/**
 * konnect's artifacts over HTTP (docs/plans/konnect-artifacts.md), for the app and the command
 * line, with a person's session cookie (mcpCookieAuth, before this) or a bearer token:
 *
 * - `POST   /api/teams/:team/artifacts`               publish: the raw bytes, what they are in headers
 * - `POST   /api/teams/:team/artifacts/:id/versions`  a new version, the same way
 * - `GET    /api/teams/:team/artifacts`               list (?in, made_by, q, limit, before)
 * - `GET    /api/teams/:team/artifacts/:id`           one (?v, text=1)
 * - `GET    /api/teams/:team/artifacts/:id/content`   its bytes (?v, download=1)
 * - `GET    /api/teams/:team/artifacts/:id/frame`     a live one's sandboxed page (?v)
 * - `POST   /api/teams/:team/artifacts/:id/share`     {public, version?}
 * - `POST   /api/teams/:team/artifacts/:id/edit`      {edit}
 * - `POST   /api/teams/:team/artifacts/:id/table`     a table's edit: {ops, message?} (konjir_edit_table); a conflict is a 409 with `conflict`
 * - `GET    /api/teams/:team/artifacts/:id/table`     a table's rows (?v, where and columns as JSON, offset, limit: konjir_read_table)
 * - `DELETE /api/teams/:team/artifacts/:id`
 *
 * and, for anyone, a public link's: `GET /api/public/artifacts/:token` (what it is),
 * `…/content` and `…/frame`, rate-limited by address.
 *
 * An upload is `application/octet-stream`, whatever it holds, so no body parser reads it; what it
 * is comes in headers, each URI-encoded: konnect-to, konnect-title, konnect-kind,
 * konnect-language, konnect-file-name, konnect-content-type, konnect-message, konnect-reply-to,
 * konnect-edit.
 *
 * Bytes are never served as a page of konnect's: every answer is nosniff and sandboxed (an opaque
 * origin, no script), raster images and SVG inline for the app's <img>, everything else as an
 * attachment. A live artifact runs only in its frame, sandboxed without allow-same-origin, so it
 * can't reach konnect's cookies or API, and loads scripts only from the installation's sources.
 */
export function artifactRoutes(artifacts: Artifacts, auth: KonjirAuth): Router {
  const r = Router();
  const small = json({ limit: 16 * 1024 });
  const at = '/:team/artifacts';
  r.post(at, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const bytes = await body(req, await artifacts.maxVersionBytes());
    const h = (n: string) => header(req, n);
    const out = await artifacts.publish(token, {
      to: h('to') ?? '', bytes, title: h('title'), kind: h('kind'), language: h('language'), fileName: h('file-name'),
      contentType: h('content-type'), message: h('message'), replyTo: h('reply-to'), edit: edit(h('edit')),
    });
    res.status(201).json(out);
  }));
  r.post(`${at}/:id/versions`, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const bytes = await body(req, await artifacts.maxVersionBytes());
    res.status(201).json(await artifacts.addVersion(token, param(req, 'id'), { bytes, fileName: header(req, 'file-name'), contentType: header(req, 'content-type'), message: header(req, 'message') }));
  }));
  r.get(at, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const q = req.query;
    res.json(await artifacts.list(token, { in: str(q.in), madeBy: str(q.made_by), query: str(q.q), limit: q.limit ? Number(q.limit) : undefined, before: str(q.before) }));
  }));
  r.get(`${at}/:id`, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    res.setHeader('cache-control', 'private, no-cache');
    res.json(await artifacts.get(token, param(req, 'id'), { version: version(req), text: req.query.text === '1' }));
  }));
  r.get(`${at}/:id/content`, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const v = version(req);
    const c = await artifacts.content(token, param(req, 'id'), v);
    // A version never changes: one named is kept by the browser (and the app's service worker).
    sendBytes(res, c, { download: req.query.download === '1', cache: v ? 'private, max-age=31536000, immutable' : 'private, no-cache' });
  }));
  r.get(`${at}/:id/frame`, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const v = version(req);
    if (!framed(req)) throw new ArtifactError('missing', 'a frame opens only inside konnect\'s pages');
    // Never kept long: its policy is the installation's script sources as they are now.
    sendFrame(res, await artifacts.frame(token, param(req, 'id'), v), 'private, no-cache');
  }));
  r.post(`${at}/:id/share`, small, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const b = (req.body ?? {}) as { public?: unknown; version?: unknown };
    if (typeof b.public !== 'boolean') throw new ArtifactError('limit', 'say public: true or false');
    res.json(await artifacts.share(token, param(req, 'id'), { public: b.public, version: typeof b.version === 'number' ? b.version : undefined }));
  }));
  r.post(`${at}/:id/edit`, small, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const e = edit((req.body as { edit?: unknown } | undefined)?.edit);
    if (!e) throw new ArtifactError('limit', `say edit: ${EDITS.join(' or ')}`);
    res.json(await artifacts.setEdit(token, param(req, 'id'), e));
  }));
  // A table's edit can carry rows of text: up to a version's size, as JSON.
  r.post(`${at}/:id/table`, json({ limit: '26mb' }), handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const b = (req.body ?? {}) as { ops?: unknown; message?: unknown };
    if (!Array.isArray(b.ops)) throw new ArtifactError('limit', 'say ops: a list of operations');
    res.json(await artifacts.editTable(token, param(req, 'id'), b.ops as TableOp[], { message: typeof b.message === 'string' ? b.message : undefined }));
  }));
  r.get(`${at}/:id/table`, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    const q = req.query;
    res.setHeader('cache-control', 'private, no-cache');
    res.json(await artifacts.readTable(token, param(req, 'id'), {
      version: version(req), where: jsonOf(q.where, 'where'), columns: jsonOf(q.columns, 'columns'),
      offset: q.offset ? Number(q.offset) : undefined, limit: q.limit ? Number(q.limit) : undefined,
    }));
  }));
  r.delete(`${at}/:id`, handle(async (req, res) => {
    const token = await sessionFor(req, auth, artifacts);
    res.json(await artifacts.remove(token, param(req, 'id')));
  }));
  return r;
}

/** A public link's routes, for anyone: at most `perMinute` requests a minute from one address. */
export function publicArtifactRoutes(artifacts: Artifacts, addressOf: (req: Request) => string | undefined, perMinute = 120): Router {
  const r = Router();
  const limit = rateLimit(perMinute);
  r.use((req, res, next) => {
    // No address to count it by (a socket already gone): refused, never one bucket everyone shares.
    const key = addressOf(req);
    if (key && limit(key)) return next();
    res.setHeader('retry-after', '60');
    res.status(429).json({ error: 'rate_limited', message: 'too many requests: wait a minute' });
  });
  r.get('/:token', handle(async (req, res) => {
    const p = await artifacts.published(param(req, 'token'));
    res.setHeader('cache-control', 'no-cache');
    res.setHeader('x-robots-tag', 'noindex');
    const { load: _load, frame: _frame, ...about } = p;
    const text = ['markdown', 'code', 'svg', 'mermaid', 'html', 'table'].includes(p.kind) ? new TextDecoder().decode(await p.load()) : undefined;
    res.json({ ...about, ...(text !== undefined ? { text } : {}) });
  }));
  r.get('/:token/content', handle(async (req, res) => {
    const p = await artifacts.published(param(req, 'token'));
    sendBytes(res, { bytes: await p.load(), kind: p.kind, content_type: p.version.content_type, file_name: p.version.file_name, title: p.title, n: p.version.n }, { download: req.query.download === '1', cache: 'no-cache' });
  }));
  r.get('/:token/frame', handle(async (req, res) => {
    if (!framed(req)) throw new ArtifactError('missing', 'there is nothing at this link');
    const p = await artifacts.published(param(req, 'token'));
    sendFrame(res, await p.frame(), 'no-cache');
  }));
  return r;
}

// ---- helpers

const INLINE = /^image\/(png|jpeg|gif|webp|avif|svg\+xml)$/;
/** What every artifact's bytes are served with: never sniffed, and sandboxed should they be opened as a page. */
const CONTENT_POLICY = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'";

function sendBytes(res: Response, c: { bytes: Uint8Array; kind: string; content_type: string; file_name: string | null; title: string; n: number }, o: { download: boolean; cache: string }) {
  res.setHeader('content-type', c.content_type);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-security-policy', CONTENT_POLICY);
  res.setHeader('cross-origin-resource-policy', 'same-origin');
  res.setHeader('x-robots-tag', 'noindex');
  res.setHeader('cache-control', o.cache);
  const name = c.file_name ?? `${c.title.replace(/[^\w .-]+/g, '').trim().slice(0, 80) || 'artifact'}${extensionOf(c.content_type)}`;
  const disposition = !o.download && INLINE.test(c.content_type) ? 'inline' : 'attachment';
  res.setHeader('content-disposition', `${disposition}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(Buffer.from(c.bytes));
}

/**
 * Whether the browser is loading a frame into an <iframe>: a live artifact's page is never opened
 * on its own, at konnect's address, without the page around it that says whose it is.
 */
const framed = (req: Request) => req.headers['sec-fetch-dest'] === 'iframe';

function sendFrame(res: Response, f: { html: string; policy: string }, cache: string) {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('x-content-type-options', 'nosniff');
  // Framed only by konnect's own pages, which put it in an <iframe sandbox>; the header sandboxes it even opened alone.
  res.setHeader('content-security-policy', `${f.policy}; frame-ancestors 'self'`);
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-robots-tag', 'noindex');
  res.setHeader('cache-control', cache);
  res.send(f.html);
}

const EXTENSIONS: Record<string, string> = {
  'text/markdown': '.md', 'text/html': '.html', 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
  'image/webp': '.webp', 'application/pdf': '.pdf', 'text/plain': '.txt', 'text/vnd.mermaid': '.mmd', 'text/csv': '.csv',
};
const extensionOf = (type: string) => EXTENSIONS[type.split(';')[0].trim()] ?? '';

/** A query parameter given as JSON (a table's where, its columns), or nothing. */
function jsonOf<T>(v: unknown, name: string): T | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  try { return JSON.parse(v) as T; } catch { throw new ArtifactError('limit', `${name} is JSON`); }
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const param = (req: Request, name: string) => String((req.params as Record<string, string>)[name] ?? '');
const edit = (v: unknown): Edit | undefined => (typeof v === 'string' && (EDITS as readonly string[]).includes(v) ? v as Edit : undefined);
function version(req: Request): number | undefined {
  const v = req.query.v;
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new ArtifactError('missing', `no version ${String(v)}`);
  return n;
}

/** A header of an upload's, `konnect-<name>`, URI-decoded. */
function header(req: Request, name: string): string | undefined {
  const v = req.headers[`konnect-${name}`];
  if (typeof v !== 'string' || !v) return undefined;
  try { return decodeURIComponent(v); } catch { throw new ArtifactError('limit', `konnect-${name} is not URI-encoded`); }
}

/** An upload's bytes, refused past `max` before they are all read. */
function body(req: Request, max: number): Promise<Uint8Array> {
  if (!/^application\/octet-stream\b/i.test(req.headers['content-type'] ?? '')) {
    return Promise.reject(new ArtifactError('limit', 'send the bytes as application/octet-stream, what they are in konnect-content-type'));
  }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > max) return Promise.reject(new ArtifactError('too_large', `a version holds at most ${max} bytes; this is ${declared}`));
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (b: Buffer) => {
      size += b.length;
      if (size > max) {
        req.removeAllListeners('data');
        req.resume();
        reject(new ArtifactError('too_large', `a version holds at most ${max} bytes`));
        return;
      }
      parts.push(b);
    });
    req.on('end', () => resolve(new Uint8Array(Buffer.concat(parts))));
    req.on('error', reject);
  });
}

/**
 * The session a request acts as: its bearer token (the command line's, or the cookie's, which
 * mcpCookieAuth set as one), a session's and not the break-glass token, in the team its path names.
 */
async function sessionFor(req: Request, auth: KonjirAuth, artifacts: Artifacts): Promise<string> {
  const token = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) throw new Unauthorized();
  const info = await auth.verifyAccessToken(token).catch((e: unknown) => { throw e instanceof OAuthError ? new Unauthorized() : e; });
  if (!info.scopes.includes('agent')) throw new RoleError('artifacts need a session of your own, not the admin token');
  const team = param(req, 'team');
  if ((await artifacts.sessionTeam(token)) !== team) throw new AccessError(`this session works in another team, not ${team}`);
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
        : e instanceof ArtifactError ? ({ missing: [404, 'not_found'], refused: [403, 'forbidden'], limit: [400, 'refused'], too_large: [413, 'too_large'], off: [503, 'artifacts_off'], conflict: [409, 'conflict'] } as const)[e.why]
        // A team archived: the engine's refusal, or its triggers' (a write that reached the database).
        : ARCHIVED.test(String((e as Error)?.message ?? '')) ? [403, 'forbidden']
        : e instanceof AccessError || e instanceof RoleError ? [403, 'forbidden']
        : e instanceof LimitError || e instanceof TenancyError ? [400, 'refused']
        : [0, ''];
      if (!status) return next(e);
      res.setHeader('x-content-type-options', 'nosniff');
      res.status(status).json({ error, message: e instanceof Unauthorized ? 'sign in' : (e as Error).message, ...(e instanceof ArtifactError && e.conflict ? { conflict: e.conflict } : {}) });
    });
  };
}

/** At most `n` a minute for each key (an address, an IPv6 one by its /64: clientAddress), in this process. */
function rateLimit(n: number) {
  let seen = new Map<string, number>();
  let window = Date.now();
  return (key: string) => {
    // Counted in fixed minutes: each minute starts a new map, so nothing is ever walked.
    const now = Date.now();
    if (now - window >= 60_000) { seen = new Map(); window = now; }
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return count <= n;
  };
}
