#!/usr/bin/env node
// The workspaces the Docker image installs and builds (deploy/image/Dockerfile): konnect's server,
// the @konjir/server package (apps/server), and konnect's web app, @konjir/browser-konnect
// (apps/browser/konnect), which the server serves, with every workspace either depends on, from the
// package.json files in the checkout. Nothing else: not the konnect CLI, which a server never runs,
// nor the marketing site.
//
//   node deploy/image/workspaces.mjs            one name a line
//   node deploy/image/workspaces.mjs @konjir/server @konjir/browser-konnect
//                                               the closure of the packages named instead
//
// Run from the repository's top. A workspace the closure names that isn't there fails, so an image
// never builds half of what it runs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const roots = process.argv.slice(2).length ? process.argv.slice(2) : ['@konjir/server', '@konjir/browser-konnect'];
const byName = new Map();
for (const dir of ['apps', 'libs', 'apps/browser', 'libs/browser']) {
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir)) {
    const file = join(dir, name, 'package.json');
    if (!existsSync(file)) continue;
    const p = JSON.parse(readFileSync(file, 'utf8'));
    byName.set(p.name, Object.keys({ ...p.dependencies, ...p.devDependencies, ...p.peerDependencies }).filter((d) => d.startsWith('@konjir/')));
  }
}
const seen = [];
const visit = (name) => {
  if (seen.includes(name)) return;
  const deps = byName.get(name);
  if (!deps) {
    console.error(`workspaces.mjs: ${name} is no workspace this release holds`);
    process.exit(1);
  }
  seen.push(name);
  for (const d of deps) visit(d);
};
for (const r of roots) visit(r);
console.log(seen.sort().join('\n'));
