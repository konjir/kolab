// Prototype item 8's browser rig (run make-tls.sh first): does a sign-in that leaves konnect's origin come back to it, with its
// storage, and does a cookie on Kolab's host reach konnect's credentialed fetch? Three hosts on one
// HTTPS port: konnect.<d>, kolab.<d>, and an identity provider on another site (idp.*).
import { createServer } from 'node:https';
import { readFileSync, appendFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const dir = new URL('.', import.meta.url).pathname;
const port = Number(process.env.PORT ?? 8443);
const logFile = `${dir}rig.log`;
const codes = new Map();
let next = null;
let idpDelay = 1500;
const log = (o) => { const line = JSON.stringify({ at: new Date().toISOString(), ...o }); console.log(line); appendFileSync(logFile, line + '\n'); };

const parts = (host) => { const h = host.split(':')[0]; const [first, ...rest] = h.split('.'); return { first, domain: rest.join('.'), h }; };
const cookies = (req) => Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));

const konnectPage = (domain, path) => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="manifest" href="/manifest.webmanifest"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="rig8"><title>rig8 konnect</title>
<style>body{font:18px -apple-system,sans-serif;margin:16px}button{font-size:20px;margin:6px 0;display:block;width:100%;padding:12px}pre{white-space:pre-wrap;font-size:13px}</style></head><body>
<h3>konnect rig (${path})</h3><pre id="out">…</pre>
<button onclick="go('nav','Lax')">(b) cookie by navigation</button>
<button onclick="go('claim','Lax')">(b) cookie by claim fetch</button>
<button onclick="go('oauth','Lax')">(a) token: redirect + sessionStorage</button>
<button onclick="who()">whoami</button>
<button onclick="out()">sign out</button>
<script>
const KOLAB = location.protocol + '//kolab.${domain}' + (location.port ? ':' + location.port : '');
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const say = (o) => { document.getElementById('out').textContent = JSON.stringify(o, null, 1); fetch('/log', { method: 'POST', body: JSON.stringify(o) }); };
function go(mode) {
  sessionStorage.setItem('pending', mode + ':' + Date.now()); localStorage.setItem('lpending', mode + ':' + Date.now());
  say({ leaving: mode, standalone });
  setTimeout(() => location.assign(KOLAB + '/login?mode=' + mode + '&return=' + encodeURIComponent(location.origin + '/back')), 300);
}
async function who(extra = {}) {
  let r; try { r = await (await fetch(KOLAB + '/whoami', { credentials: 'include' })).json(); } catch (e) { r = { error: String(e) }; }
  say({ ...extra, standalone, path: location.pathname, ss: sessionStorage.getItem('pending'), ls: localStorage.getItem('lpending'), tokenLS: localStorage.getItem('token'), kolab: r, ua: navigator.userAgent, secure: isSecureContext });
}
async function out() { await fetch(KOLAB + '/logout', { method: 'POST', credentials: 'include' }); localStorage.removeItem('token'); who({ signedOut: true }); }
(async () => {
  const q = new URLSearchParams(location.search);
  if (location.pathname === '/back' && q.get('code')) {
    const mode = q.get('mode');
    history.replaceState(null, '', '/back');
    if (mode === 'claim') {
      const r = await fetch(KOLAB + '/claim', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: q.get('code') }) });
      return who({ claimed: r.status });
    }
    if (mode === 'oauth') {
      const pending = sessionStorage.getItem('pending');
      const r = await fetch(KOLAB + '/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: q.get('code') }) });
      const t = await r.json(); if (t.token && pending) localStorage.setItem('token', t.token);
      return who({ exchanged: r.status, hadVerifier: !!pending });
    }
  }
  await who({ load: true });
  if (location.pathname === '/') {
    const n = await (await fetch('/next')).json();
    if (n.mode) go(n.mode);
  }
})();
</script></body></html>`;

const idpPage = (next) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font:20px -apple-system,sans-serif;margin:16px">
<h3>Pretend GitHub (another site)</h3><p>Authorize konnect?</p><a id="ok" href="${next}" style="font-size:24px">Authorize</a>
<script>setTimeout(() => document.getElementById('ok').click(), ${idpDelay})</script></body></html>`;

const server = createServer({ key: readFileSync(`${dir}tls/leaf.key`), cert: readFileSync(`${dir}tls/leaf.pem`) }, async (req, res) => {
  const { first, domain, h } = parts(req.headers.host ?? '');
  const url = new URL(req.url, `https://${req.headers.host}`);
  const origin = req.headers.origin;
  const konnectOrigin = `https://konnect.${domain}${port === 443 ? '' : `:${port}`}`;
  const cors = () => { if (origin === konnectOrigin) { res.setHeader('access-control-allow-origin', origin); res.setHeader('access-control-allow-credentials', 'true'); res.setHeader('vary', 'Origin'); } };
  const body = () => new Promise((ok) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => ok(b)); });
  if (url.pathname === '/next') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ mode: next })); log({ host: h, gaveNext: next }); next = null; return; }
  if (url.pathname === '/set-delay') { idpDelay = Number(url.searchParams.get('ms')); res.end('ok'); return; }
  if (url.pathname === '/set-next') { next = url.searchParams.get('mode'); res.end('ok'); return; }
  if (url.pathname === '/log' && req.method === 'POST') { log({ host: h, page: JSON.parse(await body() || '{}') }); res.end(); return; }
  if (first === 'konnect') {
    if (url.pathname === '/manifest.webmanifest') {
      res.setHeader('content-type', 'application/manifest+json');
      res.end(JSON.stringify({ name: 'rig8 konnect', short_name: 'rig8', start_url: '/', scope: '/', display: 'standalone', background_color: '#fff', theme_color: '#123', icons: [] }));
      return;
    }
    res.setHeader('content-type', 'text/html'); res.setHeader('cache-control', 'no-store');
    res.end(konnectPage(domain, url.pathname)); return;
  }
  if (first === 'idp') { res.setHeader('content-type', 'text/html'); res.end(idpPage(url.searchParams.get('next'))); return; }
  if (first === 'kolab') {
    const p = url.pathname;
    if (req.method === 'OPTIONS') {
      cors(); res.setHeader('access-control-allow-methods', 'GET, POST'); res.setHeader('access-control-allow-headers', 'content-type'); res.statusCode = 204; res.end(); return;
    }
    const set = (sid) => res.setHeader('set-cookie', [
      `s_strict=${sid}; Path=/; Secure; HttpOnly; SameSite=Strict`, `s_lax=${sid}; Path=/; Secure; HttpOnly; SameSite=Lax`, `p_strict=${sid}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000`,
      `s_hoststrict=${sid}; Path=/; Secure; HttpOnly; SameSite=Strict`.replace('s_hoststrict', '__Host-s'),
    ]);
    if (p === '/login') {
      const mode = url.searchParams.get('mode'); const ret = url.searchParams.get('return');
      const idpHost = domain.endsWith('localhost') ? `idp.localhost` : 'idp.lvh.me';
      const next = `https://kolab.${domain}:${port}/cb?mode=${mode}&return=${encodeURIComponent(ret)}`;
      log({ host: h, kolabLogin: mode, ua: req.headers['user-agent'], cookies: Object.keys(cookies(req)) });
      res.statusCode = 302; res.setHeader('location', `https://${idpHost}:${port}/authorize?next=${encodeURIComponent(next)}`); res.end(); return;
    }
    if (p === '/cb') {
      const mode = url.searchParams.get('mode'); const ret = url.searchParams.get('return');
      const code = randomBytes(8).toString('hex'); codes.set(code, mode);
      if (mode === 'nav') set(`nav-${code}`);
      log({ host: h, kolabCallback: mode, setCookie: mode === 'nav', ua: req.headers['user-agent'] });
      res.statusCode = 302; res.setHeader('location', `${ret}?mode=${mode}&code=${code}`); res.end(); return;
    }
    if (p === '/claim' && req.method === 'POST') {
      cors(); const { code } = JSON.parse(await body());
      if (codes.get(code) !== 'claim') { res.statusCode = 400; res.end('{}'); return; }
      codes.delete(code); set(`claim-${code}`); log({ host: h, claimed: code, secFetchSite: req.headers['sec-fetch-site'] }); res.end('{}'); return;
    }
    if (p === '/token' && req.method === 'POST') {
      cors(); const { code } = JSON.parse(await body());
      if (codes.get(code) !== 'oauth') { res.statusCode = 400; res.end('{}'); return; }
      codes.delete(code); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ token: `tok-${code}` })); return;
    }
    if (p === '/whoami') {
      cors(); res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ cookies: cookies(req), secFetchSite: req.headers['sec-fetch-site'] ?? null })); return;
    }
    if (p === '/logout' && req.method === 'POST') {
      cors(); res.setHeader('set-cookie', ['s_strict=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0', 's_lax=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0', '__Host-s=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0']);
      res.end('{}'); return;
    }
    if (p === '/') { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><meta name="viewport" content="width=device-width"><body style="font:18px sans-serif"><h3>Kolab's own page</h3><pre>${JSON.stringify(cookies(req), null, 1)}</pre></body>`); return; }
  }
  res.statusCode = 404; res.end('not here');
});
server.listen(port, '0.0.0.0', () => console.log(`rig on ${port}`));
