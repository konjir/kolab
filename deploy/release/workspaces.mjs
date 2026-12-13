#!/usr/bin/env node
// The workspaces a release installs and builds: konnect's server, the @konjir/server package
// (apps/server), and konnect's web app, @konjir/browser-konnect (apps/browser/konnect), which the
// server serves, with every workspace either depends on, from the package.json files the release
// holds. Nothing else: not the konnect CLI, which production never runs, nor the marketing site.
// install.sh reads it.
//
//   node deploy/release/workspaces.mjs          one name a line
//   node deploy/release/workspaces.mjs @konjir/server @konjir/browser-konnect
//                                               the closure of the packages named instead, such as
//                                               the Docker image's (deploy/image/Dockerfile)
//
// Run from the release's top. A workspace the closure names that isn't there fails, so a release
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
