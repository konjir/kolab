import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { hostNameOf } from './hosts.js';

/**
 * The built web interface (apps/web's dist/), as the server finds it: @konjir/web's package, a
 * workspace of this repository. Null when it can't be found.
 */
export function defaultWebRoot(): string | null {
  try {
    return join(dirname(createRequire(import.meta.url).resolve('@konjir/web/package.json')), 'dist');
  } catch {
    return null;
  }
}

/**
 * The SvelteKit builds of konnect and Kolab's web app (apps/browser, docs/plans/konnect-pwa-self-hosting.md),
 * as the server finds them: each a workspace package's dist/. Null when one can't be found.
 */
export function defaultBrowserRoot(app: 'konnect' | 'kolab'): string | null {
  try {
    return join(dirname(createRequire(import.meta.url).resolve(`@konjir/browser-${app}/package.json`)), 'dist');
  } catch {
    return null;
  }
}

/** Kolab's own routes, which the page never shadows: its API, MCP, health, and its authorization server (D55). */
const OWN = /^\/(api|mcp|healthz|oauth|\.well-known)(\/|$)/i;

/**
 * The page's security headers: everything is Kolab's own, the fonts included (bundled with the
 * page), so no third party sees who opens it. The referrer goes to Kolab alone (`same-origin`),
 * never `no-referrer`: under that, a browser may send `Origin: null` with the page's own changes,
 * and /api refuses any origin but Kolab's (checkOrigin). The page's routes live in the fragment,
 * which no Referer carries.
 */
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
  "img-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');

/**
 * The policy for a SvelteKit build's page (apps/browser): its index.html runs an inline start
 * script, and Kit's own components carry static style attributes (the route announcer's), which
 * `style-src 'self'` blocks. Each is allowed by its hash alone, read from the build as it is now
 * (the scripts in index.html; the `style="…"` attributes in its compiled templates, under
 * _app/immutable), so nothing else inline runs or applies. Other builds get the plain policy.
 */
const buildPolicies = new Map<string, { mtime: number; csp: string }>();
const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
function cspFor(index: string | null): string {
  if (!index || !existsSync(index)) return CSP;
  const mtime = statSync(index).mtimeMs;
  const known = buildPolicies.get(index);
  if (known?.mtime === mtime) return known.csp;
  const scripts = [...readFileSync(index, 'utf8').matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => sha(m[1]));
  const styles = new Set<string>();
  const immutable = join(dirname(index), '_app', 'immutable');
  if (existsSync(immutable)) {
    for (const f of readdirSync(immutable, { recursive: true, encoding: 'utf8' })) {
      if (!f.endsWith('.js')) continue;
      for (const m of readFileSync(join(immutable, f), 'utf8').matchAll(/\sstyle="([^"\\]*)"/g)) styles.add(sha(m[1]));
    }
  }
  let csp = scripts.length ? CSP.replace("script-src 'self'", `script-src 'self' ${scripts.join(' ')}`) : CSP;
  if (styles.size) csp += `; style-src-attr 'unsafe-hashes' ${[...styles].join(' ')}`;
  buildPolicies.set(index, { mtime, csp });
  return csp;
}

/**
 * Where the other app is, told to a page as it is served (prototype item 8): konnect's page is given
 * Kolab's origin, whose /mcp it calls with the person's session cookie, and Kolab's page konnect's,
 * in a `<meta name="konjir-kolab">` or `<meta name="konjir-konnect">` before `</head>`, so a
 * self-hosted stack's hosts may be named anything (libs/browser/kolab-client reads them). konnect's
 * policy lets it connect to Kolab's origin, and to no other.
 */
export interface PageLinks { meta: string; origin: (req: Request) => string | undefined; connect?: boolean }

const escapeAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function sendIndex(req: Request, res: Response, index: string, csp: string, links?: PageLinks) {
  const other = links?.origin(req);
  if (!links || !other) {
    secure(res, csp);
    return res.sendFile(index, { dotfiles: 'allow' });
  }
  secure(res, links.connect ? csp.replace("connect-src 'self'", `connect-src 'self' ${other}`) : csp);
  const html = readFileSync(index, 'utf8').replace('</head>', `<meta name="${links.meta}" content="${escapeAttr(other)}"></head>`);
  res.type('html').send(html);
}

function secure(res: Response, csp = CSP) {
  res.setHeader('content-security-policy', csp);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('x-frame-options', 'DENY');
}

/**
 * Serves the web interface (API8) at the root: its files, and index.html for any other page the
 * single-page app routes (GET, asking for HTML, with no file extension), but never /api, /mcp,
 * /healthz, /oauth or /.well-known. Vite names each asset by its content hash, so assets are
 * cached for a year and index.html not at all. With no build, the root says how to make one.
 */
export function webApp(root: string | null, opts: { missing?: string; links?: PageLinks } = {}) {
  const index = root ? join(root, 'index.html') : null;
  const files = staticFiles(root);
  return (req: Request, res: Response, next: NextFunction) => {
    if (/^\/api(\/|$)/i.test(req.path)) res.setHeader('x-content-type-options', 'nosniff');
    if ((req.method !== 'GET' && req.method !== 'HEAD') || OWN.test(req.path)) return next();
    const root = req.path === '/' || req.path === '/index.html';
    const page = () => {
      // A missing file (a name with an extension) is a 404, never the page.
      if ((!root && /\.[A-Za-z0-9]+$/.test(req.path)) || !req.accepts('html')) return next();
      res.setHeader('cache-control', 'no-cache');
      // Kolab's own file, at a path it chose: served even from a checkout under a dot folder (.claude/worktrees).
      if (index && existsSync(index)) return sendIndex(req, res, index, cspFor(index), opts.links);
      secure(res, cspFor(index));
      res.status(503).type('text/plain').send(opts.missing ?? 'The Kolab web interface is not built. Run `npx nx run @konjir/web:build` in the Kolab checkout, then reload.\n');
    };
    if (!files || root) return page();
    files(req, res, (err?: unknown) => (err ? next(err) : page()));
  };
}

/**
 * A build's files: those named by content hash (Vite's assets/, SvelteKit's _app/immutable/)
 * cached for a year, everything else (index.html, _app/version.json, a worker, a manifest) never.
 */
function staticFiles(root: string | null) {
  return root ? express.static(root, {
    index: false, fallthrough: true, redirect: false,
    setHeaders: (res, path) => {
      secure(res as unknown as Response);
      res.setHeader('cache-control', /[\\/](assets|_app[\\/]immutable)[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }) : undefined;
}

/**
 * konnect at its own host (KONJIR_KONNECT_HOST, docs/plans/konnect-pwa-self-hosting.md, part 1): a
 * request whose host is `host` is konnect's, whatever its path, and nothing of the server's is
 * answered there (/mcp, /api and /oauth are Kolab's host's alone). Its files, and its fallback page
 * (index.html) for any other page it routes; anything else (another method, a missing file, a
 * request not for HTML) a 404. Any other host goes on to Kolab.
 */
export function konnectApp(root: string | null, host: string, links?: PageLinks) {
  const index = root ? join(root, 'index.html') : null;
  const files = staticFiles(root);
  return (req: Request, res: Response, next: NextFunction) => {
    if (hostNameOf(req.headers.host) !== host) return next();
    const notFound = () => { secure(res); res.status(404).type('text/plain').send('Not found\n'); };
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound();
    const root = req.path === '/' || req.path === '/index.html';
    const page = () => {
      if ((!root && /\.[A-Za-z0-9]+$/.test(req.path)) || !req.accepts('html')) return notFound();
      res.setHeader('cache-control', 'no-cache');
      if (index && existsSync(index)) return sendIndex(req, res, index, cspFor(index), links);
      secure(res, cspFor(index));
      res.status(503).type('text/plain').send('konnect is not built. Run `npx nx run @konjir/browser-konnect:build` in the Kolab checkout, then reload.\n');
    };
    if (!files || root) return page();
    files(req, res, (err?: unknown) => (err ? next(err) : page()));
  };
}
