#!/usr/bin/env node
// Compares www.konjir.com as deploy/site/build.mjs builds it with apps/browser/www's build
// (docs/plans/konnect-pwa-self-hosting.md, prototype item 9), from the same sources in site/src/:
//
//   node apps/browser/www/scripts/compare-site.mjs [--no-build] [--json <file>]
//
// It builds the old site into a temporary directory (a copy of deploy/site/, site/src/ and the
// favicon, so the committed site/ is never touched) and the new one into apps/browser/www/dist
// (unless --no-build), then compares, page by page:
//  - the set of addresses, and the files served as they are (Open Graph images, favicon, licences,
//    robots.txt, sitemap.xml);
//  - each page's <title>, description, canonical URL, robots, Open Graph and Twitter tags;
//  - its headings (level, id and text), the text of its <main>, normalised, and its links, in the
//    header, in <main> and in the footer;
//  - that every internal link in the new build, and every #id it names, resolves within it, as
//    does every script, style sheet, icon and Open Graph image a page names;
//  - that no page of the new build holds anything the site's CSP refuses (inline script or style,
//    a style attribute, an event handler, a data: URL);
// and reports each page's HTML, JavaScript and CSS, in bytes and gzipped, old against new.
// Differences the plan expects are listed in EXPECTED, each with why; any other fails the run.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { parse } from 'parse5';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '..');
const repo = resolve(app, '../../..');
const ORIGIN = 'https://www.konjir.com';
const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;

// --- Build both ---

const tmp = mkdtempSync(join(tmpdir(), 'konjir-old-site-'));
cpSync(join(repo, 'deploy/site'), join(tmp, 'deploy/site'), { recursive: true });
cpSync(join(repo, 'site/src'), join(tmp, 'site/src'), { recursive: true });
mkdirSync(join(tmp, 'brand'));
copyFileSync(join(repo, 'brand/konjir-mark-tile.svg'), join(tmp, 'brand/konjir-mark-tile.svg'));
const old = spawnSync(process.execPath, [join(tmp, 'deploy/site/build.mjs')], { cwd: tmp, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } });
if (old.status !== 0) throw new Error(`the old build failed:\n${old.stdout}${old.stderr}`);
const oldDir = join(tmp, 'site');
rmSync(join(oldDir, 'src'), { recursive: true });

if (!args.includes('--no-build')) {
  const b = spawnSync('npm', ['run', 'build'], { cwd: app, encoding: 'utf8' });
  if (b.status !== 0) throw new Error(`the new build failed:\n${b.stdout}${b.stderr}`);
}
const newDir = join(app, 'dist');

// --- Read a build ---

const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const urlOf = (rel) => (rel === 'index.html' ? '/' : rel.endsWith('/index.html') ? `/${rel.slice(0, -'index.html'.length)}` : `/${rel}`);
const fileOf = (dir, url) => join(dir, url.endsWith('/') ? `${url}index.html` : url);
const sha = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 12);

const attrs = (n) => Object.fromEntries((n.attrs ?? []).map((a) => [a.name, a.value]));
const text = (n) => (n.nodeName === '#text' ? n.value : n.nodeName === '#comment' ? '' : (n.childNodes ?? []).map(text).join(' '));
const norm = (s) => s.replace(/\s+/g, ' ').trim();
function* nodes(n, within = []) {
  yield [n, within];
  const inner = n.tagName ? [...within, n.tagName] : within;
  for (const c of n.childNodes ?? n.content?.childNodes ?? []) yield* nodes(c, inner);
}

function readPage(dir, rel) {
  const html = readFileSync(join(dir, rel), 'utf8');
  const doc = parse(html);
  const p = { url: urlOf(rel), title: null, meta: {}, canonical: null, styles: [], scripts: [], inlineScripts: 0, styleElements: 0, styleAttrs: 0, handlers: 0, dataUrls: 0, icon: null, headings: [], main: '', links: { header: [], main: [], footer: [] }, ids: new Set(), html };
  for (const [n, within] of nodes(doc)) {
    if (!n.tagName) continue;
    const a = attrs(n);
    if (a.id) p.ids.add(a.id);
    if ('style' in a) p.styleAttrs++;
    if (Object.keys(a).some((k) => /^on[a-z]+$/.test(k))) p.handlers++;
    if (Object.values(a).some((v) => /^\s*data:/i.test(v))) p.dataUrls++;
    switch (n.tagName) {
      case 'title': p.title = norm(text(n)); break;
      case 'meta': if (a.name || a.property) p.meta[a.name ?? a.property] = a.content; break;
      case 'link':
        if (a.rel === 'canonical') p.canonical = a.href;
        if (a.rel === 'stylesheet') p.styles.push(a.href);
        if (a.rel === 'icon') p.icon = a.href;
        break;
      case 'script': if (a.src) p.scripts.push(a.src); else p.inlineScripts++; break;
      case 'style': p.styleElements++; break;
      case 'main': p.main = norm(text(n)); break;
      case 'h1': case 'h2': case 'h3': if (within.includes('main')) p.headings.push(`${n.tagName}#${a.id ?? ''} ${norm(text(n))}`); break;
      case 'a': {
        const region = within.includes('main') ? 'main' : within.includes('footer') ? 'footer' : within.includes('header') ? 'header' : 'other';
        const label = norm(text(n)) || a['aria-label'] || '';
        (p.links[region] ??= []).push(`${a.href}${a['aria-current'] ? ` [current=${a['aria-current']}]` : ''} ${label}`);
        break;
      }
      case 'button': if (within.includes('header') && a.role === 'radio') (p.links.header).push(`radio ${a['aria-label']} checked=${a['aria-checked']}`); break;
    }
  }
  return p;
}

function readBuild(dir) {
  const files = walk(dir).map((f) => relative(dir, f).split('\\').join('/'));
  const pages = new Map();
  for (const f of files.filter((f) => f.endsWith('.html'))) pages.set(urlOf(f), readPage(dir, f));
  return { dir, files, pages };
}
const A = readBuild(oldDir);
const B = readBuild(newDir);

// --- Differences the plan expects, each with why ---

const EXPECTED = [
  { what: /^pages: only in the old build: \/konnect\/app\/(preview\/)?oauth\/$/, why: 'the native app\'s sign-in landing pages go with the app (plan, part 3)' },
  { what: /^files: only in the old build: \.well-known\//, why: 'the app links for the native app\'s sign-in go with the app' },
  { what: /^files: only in the old build: assets\/(site\.[0-9a-f]{10}\.(js|css)|fonts\/.*\.woff2)$/, why: 'scripts, styles and fonts are hashed by Vite under /_app/immutable/ instead' },
  { what: /^files: only in the new build: _app\/immutable\/assets\//, why: 'Vite\'s hashed scripts, styles and fonts (scripts/prune.mjs removes Kit\'s client bundle, which no page loads)' },
];

const diffs = [];
const differ = (what, a, b) => diffs.push({ what, old: a, new: b });
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

// Addresses and files.
for (const u of A.pages.keys()) if (!B.pages.has(u)) differ(`pages: only in the old build: ${u}`);
for (const u of B.pages.keys()) if (!A.pages.has(u)) differ(`pages: only in the new build: ${u}`);
const asIs = (f) => !f.endsWith('.html');
for (const f of A.files.filter(asIs)) if (!B.files.includes(f)) differ(`files: only in the old build: ${f}`);
for (const f of B.files.filter(asIs)) if (!A.files.includes(f)) differ(`files: only in the new build: ${f}`);
for (const f of A.files.filter((f) => asIs(f) && B.files.includes(f))) {
  const [x, y] = [readFileSync(join(A.dir, f)), readFileSync(join(B.dir, f))];
  if (!x.equals(y)) differ(`files: ${f} differs`, x.toString('utf8').slice(0, 2000), y.toString('utf8').slice(0, 2000));
}

// Each page both builds have.
const FIELDS = ['title', 'canonical'];
const META = ['description', 'robots', 'og:type', 'og:site_name', 'og:title', 'og:description', 'og:url', 'og:image', 'og:image:width', 'og:image:height', 'og:image:alt', 'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image'];
for (const [u, a] of A.pages) {
  const b = B.pages.get(u);
  if (!b) continue;
  for (const k of FIELDS) if (a[k] !== b[k]) differ(`${u}: ${k}`, a[k], b[k]);
  for (const k of META) if (a.meta[k] !== b.meta[k]) differ(`${u}: meta ${k}`, a.meta[k], b.meta[k]);
  if (!same(a.headings, b.headings)) differ(`${u}: headings`, a.headings, b.headings);
  if (a.main !== b.main) {
    let i = 0;
    while (a.main[i] === b.main[i]) i++;
    differ(`${u}: main text`, a.main.slice(Math.max(0, i - 80), i + 120), b.main.slice(Math.max(0, i - 80), i + 120));
  }
  for (const r of ['header', 'main', 'footer']) if (!same(a.links[r], b.links[r])) differ(`${u}: ${r} links`, a.links[r], b.links[r]);
}

// The new build: every internal reference resolves, and nothing the CSP refuses.
const resolves = (from, href) => {
  if (/^(https?:|mailto:)/.test(href) && !href.startsWith(ORIGIN)) return null;
  const local = href.startsWith(ORIGIN) ? href.slice(ORIGIN.length) : href;
  const [path, frag] = local.split('#');
  const target = path === '' ? from : path;
  const page = B.pages.get(target);
  if (!page && !existsSync(fileOf(B.dir, target))) return `${href}: no ${target} in the build`;
  if (frag && !page?.ids.has(frag)) return `${href}: ${target} has no id ${frag}`;
  return null;
};
const broken = [];
const csp = [];
for (const [u, p] of B.pages) {
  const refs = [...Object.values(p.links).flat().filter((l) => !l.startsWith('radio ')).map((l) => l.split(' ')[0]), ...p.styles, ...p.scripts, p.icon, p.canonical, p.meta['og:image'], p.meta['og:url'], p.meta['twitter:image']].filter(Boolean);
  for (const r of refs) {
    const why = resolves(u, r);
    if (why) broken.push(`${u}: ${why}`);
  }
  for (const k of ['inlineScripts', 'styleElements', 'styleAttrs', 'handlers', 'dataUrls']) if (p[k]) csp.push(`${u}: ${p[k]} ${k}`);
}
const sitemapLocs = [...readFileSync(join(B.dir, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
for (const loc of sitemapLocs) if (!B.pages.has(loc.slice(ORIGIN.length))) broken.push(`sitemap.xml: ${loc} is no page of the build`);

// --- Page weights ---

const size = (dir, href) => {
  const f = join(dir, href.replace(/^\//, ''));
  const buf = readFileSync(f);
  return { raw: buf.length, gz: gzipSync(buf, { level: 9 }).length };
};
const sum = (xs) => xs.reduce((s, x) => ({ raw: s.raw + x.raw, gz: s.gz + x.gz }), { raw: 0, gz: 0 });
const weight = (build, p) => ({
  html: { raw: Buffer.byteLength(p.html), gz: gzipSync(p.html, { level: 9 }).length },
  js: sum(p.scripts.map((s) => size(build.dir, s))),
  css: sum(p.styles.map((s) => size(build.dir, s))),
  scripts: p.scripts.length,
  sheets: p.styles.length,
});
const weights = [...new Set([...A.pages.keys(), ...B.pages.keys()])].sort().map((u) => ({
  url: u,
  old: A.pages.has(u) ? weight(A, A.pages.get(u)) : null,
  new: B.pages.has(u) ? weight(B, B.pages.get(u)) : null,
}));

// --- Report ---

const unexpected = diffs.filter((d) => !EXPECTED.some((e) => e.what.test(d.what)));
const expected = diffs.filter((d) => EXPECTED.some((e) => e.what.test(d.what)));
const fmt = (n) => (n == null ? '-' : n >= 1024 ? `${(n / 1024).toFixed(1)}k` : `${n}`);
const out = [];
out.push(`Old build: ${A.pages.size} pages, ${A.files.length} files (deploy/site/build.mjs, into ${oldDir})`);
out.push(`New build: ${B.pages.size} pages, ${B.files.length} files (apps/browser/www/dist)`);
out.push('', `Expected differences (${expected.length}):`);
for (const e of EXPECTED) {
  const hit = expected.filter((d) => e.what.test(d.what));
  if (hit.length) out.push(`  ${hit.length} × ${e.why}:`, ...hit.slice(0, 6).map((d) => `      ${d.what}`), ...(hit.length > 6 ? [`      … and ${hit.length - 6} more`] : []));
}
out.push('', `Other differences (${unexpected.length}):`);
for (const d of unexpected) out.push(`  ${d.what}`, ...(d.old !== undefined || d.new !== undefined ? [`    old: ${JSON.stringify(d.old)}`, `    new: ${JSON.stringify(d.new)}`] : []));
out.push('', `Internal references in the new build that don't resolve (${broken.length}):`, ...broken.map((b) => `  ${b}`));
out.push('', `What the CSP would refuse in the new build (${csp.length}):`, ...csp.map((c) => `  ${c}`));
out.push('', 'Page weights, bytes (gzipped): HTML, JavaScript, CSS, old -> new');
out.push(`  ${'page'.padEnd(24)} ${'HTML'.padEnd(26)} ${'JS'.padEnd(26)} CSS`);
const cell = (o, n, k) => `${fmt(o?.[k].raw)} (${fmt(o?.[k].gz)}) -> ${fmt(n?.[k].raw)} (${fmt(n?.[k].gz)})`.padEnd(26);
for (const w of weights) out.push(`  ${w.url.padEnd(24)} ${cell(w.old, w.new, 'html')} ${cell(w.old, w.new, 'js')} ${cell(w.old, w.new, 'css')}`);
console.log(out.join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ diffs, expected: expected.map((d) => d.what), unexpected, broken, csp, weights }, null, 2));
rmSync(tmp, { recursive: true });

const ok = !unexpected.length && !broken.length && !csp.length;
console.log(`\n${ok ? 'PASS' : 'FAIL'}: ${unexpected.length} unexpected difference(s), ${broken.length} unresolved reference(s), ${csp.length} CSP refusal(s)`);
process.exit(ok ? 0 : 1);
