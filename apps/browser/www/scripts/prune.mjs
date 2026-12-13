#!/usr/bin/env node
// After `vite build`: removes from dist/_app every file no page loads. Every page is prerendered
// with csr = false, so Kit's client bundle (its entry, nodes and chunks, and version.json) is never
// loaded, and it would publish the pages' sources again as JavaScript. What a page or a style sheet
// names (its CSS, the header's and the demo's scripts, the fonts) stays.
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const all = walk(dist);
const named = new Set();
for (const f of all.filter((f) => /\.(html|css)$/.test(f))) {
  for (const m of readFileSync(f, 'utf8').matchAll(/\/_app\/[^"')\s]+/g)) named.add(m[0]);
}
let removed = 0;
for (const f of all) {
  const url = `/${relative(dist, f).split('\\').join('/')}`;
  if (url.startsWith('/_app/') && !named.has(url)) {
    rmSync(f);
    removed++;
  }
}
// Empty folders left behind go too.
const prune = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) prune(join(d, e.name));
  if (d !== dist && !readdirSync(d).length) rmSync(d, { recursive: true });
};
prune(dist);
console.log(`prune: removed ${removed} file(s) from dist/_app that no page loads; kept ${named.size}`);
