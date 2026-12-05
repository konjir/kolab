// Serves the app's web export (dist/web, from `expo export --platform web`) as konnect.konjir.com's
// CloudFront does (deploy/terraform/modules/konnect-web): a path that is no file answers with
// index.html, and every answer carries the page's Content-Security-Policy.
//
//   node scripts/web-serve.mjs [--dir dist/web] [--port 8081] [--kolab http://127.0.0.1:7432]
//
// The port is 8081 by default, Expo's web server's own: the one origin on this machine a Kolab that
// allows development builds takes for the app (APP_WEB_DEV_ORIGIN in libs/engine). `--kolab` is the
// Kolab the page may call, for the policy's connect-src. On loopback only.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentSecurityPolicy } from './web-csp.mjs';

const TYPES = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.ico': 'image/x-icon', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.map': 'application/json',
};

export async function serve({ dir, port = 8081, kolab = 'http://127.0.0.1:7432' }) {
  const root = resolve(dir);
  const csp = contentSecurityPolicy(new URL(kolab).origin);
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(400).end(); return; }
    // As CloudFront's function (deploy/terraform/modules/konnect-web/spa.js): a path that isn't a
    // file of the build is a screen of the app, answered with the page itself, which routes it; a
    // file of the build that isn't there is missing.
    if (!(path.startsWith('/_expo/') || path.startsWith('/assets/') || /^\/[^/]+\.[a-z0-9]+$/.test(path))) file = join(root, 'index.html');
    else if (!(await stat(file).then((s) => s.isFile(), () => false))) { res.writeHead(404, { 'content-type': 'text/plain', 'content-security-policy': csp }).end('not found'); return; }
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': type, 'content-security-policy': csp, 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff',
        'cache-control': path.startsWith('/_expo/static/') || path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done, failed) => { server.once('error', failed); server.listen(port, '127.0.0.1', done); });
  return { url: `http://localhost:${port}`, close: () => new Promise((done) => server.close(() => done())) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
  const here = fileURLToPath(new URL('..', import.meta.url));
  const { url } = await serve({ dir: arg('dir', join(here, 'dist', 'web')), port: Number(arg('port', '8081')), kolab: arg('kolab', 'http://127.0.0.1:7432') });
  console.log(`konnect's web export at ${url}`);
}
