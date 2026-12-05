#!/usr/bin/env node
// Builds konnect for a browser (docs/plans/konnect-web.md): `expo export --platform web` into
// dist/web, the static files konnect.konjir.com serves (deploy/terraform/modules/konnect-web).
//
//   node scripts/web-build.mjs [--out dist/web] [--carry-from https://konnect.konjir.com]
//
// APP_VARIANT chooses the build, as everywhere (app.config.ts): production calls Konjir's Kolab.
//
// It writes build.json beside index.html: `files`, the files of this build that Expo names by
// their content's hash. With --carry-from, it first fetches the build.json of the build that host
// serves now, and keeps that build's hashed files this one lacks beside its own, listing them as
// `previous`: a tab opened before a deploy loads its screens' scripts as it reaches them, by the
// names its own build gave them. One build back: when the host serves this very build (a deploy of
// a commit that didn't change the app), what it kept as `previous` is kept again, not dropped.
// The host is public, and no credential is used. Keeping is best effort: whatever can't be
// fetched, or isn't a build's file, is left out with a warning, and the build goes on.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HASHED_DIRS = ['_expo/static/', 'assets/'];
/** A path build.json may name: under Expo's hashed folders, of plain segments, never upward. */
export const carriable = (p) => typeof p === 'string' && p.length < 300 && HASHED_DIRS.some((d) => p.startsWith(d))
  && p.split('/').every((s) => /^[A-Za-z0-9@+\[\]()._-]+$/.test(s) && s !== '.' && s !== '..');
const MAX_FILES = 400;
const MAX_BYTES = 40 * 1024 * 1024;

/** The files of a build that Expo names by content hash, as paths from its root. */
export function hashedFiles(out) {
  const found = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else found.push(relative(out, p).split(sep).join('/')); } };
  walk(out);
  return found.filter((f) => HASHED_DIRS.some((d) => f.startsWith(d))).sort();
}

const sameFiles = (a, b) => a.length === b.length && [...a].sort().every((f, i) => f === [...b].sort()[i]);

/** A GET that gives up after 20 s, and never follows a redirect. */
const get = (fetch_, url) => fetch_(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });

/**
 * Keeps, in `out`, the hashed files of the build before this one, from the host that serves a
 * build now: that build's own files, or, when it is this same build, the ones it kept. Returns
 * the paths kept and why any were left out. It never throws: with no build there yet (the first
 * deploy), a host out of reach, or a list that isn't a build's, nothing is kept.
 */
export async function carry(out, from, own, fetch_ = fetch) {
  const left = [];
  let live;
  try {
    const r = await get(fetch_, `${from}/build.json`);
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return { carried: [], left: [`${from}/build.json answered ${r.status}`] };
    live = await r.json();
  } catch (e) {
    return { carried: [], left: [`${from} couldn't be reached (${e.cause?.code ?? e.message})`] };
  }
  const lists = [live?.files, live?.previous ?? []];
  if (!lists.every((l) => Array.isArray(l) && l.length <= MAX_FILES && l.every(carriable))) return { carried: [], left: [`${from}/build.json doesn't list a build's files`] };
  const have = new Set(own);
  const wanted = (sameFiles(live.files, own) ? live.previous ?? [] : live.files).filter((p) => !have.has(p));
  const carried = [];
  let bytes = 0;
  for (const path of wanted) {
    try {
      const r = await get(fetch_, `${from}/${path.split('/').map(encodeURIComponent).join('/')}`);
      if (!r.ok) { left.push(`${path} answered ${r.status}`); continue; }
      if (Number(r.headers.get('content-length') ?? 0) > MAX_BYTES - bytes) { left.push(`${path} and the rest: over ${MAX_BYTES} bytes`); break; }
      const body = Buffer.from(await r.arrayBuffer());
      bytes += body.length;
      if (bytes > MAX_BYTES) { left.push(`${path} and the rest: over ${MAX_BYTES} bytes`); break; }
      const file = resolve(out, path);
      if (!file.startsWith(resolve(out) + sep)) { left.push(`${path} leaves the build`); continue; }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body, { flag: 'wx' });
      carried.push(path);
    } catch (e) {
      left.push(`${path}: ${e.cause?.code ?? e.message}`);
    }
  }
  return { carried, left };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
  const here = fileURLToPath(new URL('..', import.meta.url));
  const out = resolve(here, arg('out', 'dist/web'));
  rmSync(out, { recursive: true, force: true });
  const built = spawnSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', out, '--clear'], { cwd: here, stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status ?? 1);
  const own = hashedFiles(out);
  const unlisted = own.filter((f) => !carriable(f));
  if (unlisted.length) { console.error(`web-build: the next build couldn't keep these, by their names: ${unlisted.join(', ')}`); process.exit(1); }
  const from = arg('carry-from');
  const { carried, left } = from ? await carry(out, new URL(from).origin, own) : { carried: [], left: [] };
  writeFileSync(join(out, 'build.json'), `${JSON.stringify({ files: own, previous: carried }, null, 1)}\n`);
  console.log(`web-build: ${own.length} hashed files in ${relative(here, out)}${from ? `, and ${carried.length} kept from the build ${from} serves now` : ''}`);
  for (const why of left) console.log(`${process.env.GITHUB_ACTIONS ? '::warning::' : ''}web-build: not kept from the build before: ${why}`);
}
