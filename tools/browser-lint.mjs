// The browser apps' and libraries' lint (docs/plans/konnect-pwa-self-hosting.md, "Working against
// drift"): run from a project under apps/browser or libs/browser as `node ../../../tools/browser-lint.mjs .`.
// It fails on the forms SvelteKit 3 and Svelte 5 have dropped or replaced, which an agent writing
// from memory reaches for, and on imports that cross the workspace's boundaries: an app never
// imports another app, a library never imports an app, and every package imported is declared in
// the project's package.json. Exits non-zero, naming each breach.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = resolve(process.argv[2] ?? '.');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
const isApp = relative(root, project).startsWith(`apps${sep}`);

/** What SvelteKit 3 and Svelte 5 replaced, and with what. Each is matched in .svelte, .ts and .js sources. */
const DRIFT = [
  [/['"]\$lib(\/[^'"]*)?['"]/, '$lib is gone in SvelteKit 3: use #lib (package.json "imports")'],
  [/['"]\$app\/stores['"]/, '$app/stores is gone: use $app/state'],
  [/['"]\$app\/environment['"]/, '$app/environment is now $app/env'],
  [/['"]\$service-worker['"]/, '$service-worker is gone: use $app/manifest, $app/env and $app/paths'],
  [/['"]\$env\//, '$env/* is deprecated: use $app/env/public or $app/env/private'],
  [/import\s*\{[^}]*\b(base|assets|resolveRoute)\b[^}]*\}\s*from\s*['"]\$app\/paths['"]/, 'base, assets and resolveRoute are gone from $app/paths: use resolve() and asset()'],
  [/\b(noScroll|keepFocus)\s*:/, 'goto\'s noScroll and keepFocus are gone: use reset: false'],
  [/\breplaceState\s*:/, 'goto\'s replaceState is now replace'],
  [/\binvalidateAll\b/, 'invalidateAll is deprecated: use refreshAll'],
  [/\b(pushState|replaceState)\s*\(/, 'pushState and replaceState are deprecated: use goto(url, { shallow: true })'],
  [/data-sveltekit-[a-z-]+=["']off["']/, 'data-sveltekit-* takes false, not "off"'],
];
/** Svelte 4's forms, in .svelte files only. */
const SVELTE4 = [
  [/\bexport\s+let\s/, 'export let is Svelte 4: use $props()'],
  [/^\s*\$:/m, '$: is Svelte 4: use $derived or $effect'],
  [/\son:[a-z]+(\|[a-z|]+)?=/, 'on:event is Svelte 4: use the onevent attribute'],
  [/<slot[\s/>]/, '<slot> is Svelte 4: use snippets and {@render}'],
  [/\bcreateEventDispatcher\b/, 'createEventDispatcher is Svelte 4: take callback props'],
  [/<svelte:component\b/, '<svelte:component> is not needed in Svelte 5: components are dynamic'],
];

const breaches = [];
if (existsSync(join(project, 'svelte.config.js'))) breaches.push('svelte.config.js: SvelteKit 3 takes its configuration in vite.config.ts, as sveltekit({…})');

const files = [];
const walk = (d) => {
  if (!existsSync(d)) return;
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(svelte|ts|js)$/.test(f)) files.push(p);
  }
};
for (const d of ['src', 'test', 'e2e', 'scripts']) walk(join(project, d));

// Workspace packages, by name, with where each lives.
const workspace = new Map();
for (const dir of ['apps', 'libs', 'apps/browser', 'libs/browser']) {
  for (const name of readdirSync(join(root, dir))) {
    const p = join(root, dir, name, 'package.json');
    if (existsSync(p)) workspace.set(JSON.parse(readFileSync(p, 'utf8')).name, join(dir, name));
  }
}
const declared = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies }));
const builtins = new Set(builtinModules);
const IMPORT = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
const inBrowser = (f) => relative(project, f).startsWith(`src${sep}`);

for (const f of files) {
  const text = readFileSync(f, 'utf8');
  const at = relative(root, f);
  for (const [re, why] of DRIFT) if (re.test(text) && !f.endsWith('browser-lint.mjs')) breaches.push(`${at}: ${why}`);
  if (f.endsWith('.svelte')) for (const [re, why] of SVELTE4) if (re.test(text)) breaches.push(`${at}: ${why}`);
  for (const m of text.matchAll(IMPORT)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (spec.startsWith('.')) {
      if (!resolve(dirname(f), spec).startsWith(project + sep)) breaches.push(`${at} imports ${spec}, outside its project: share it through a library under libs/browser`);
      continue;
    }
    if (spec.startsWith('$') || spec.startsWith('#')) continue;
    const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    if (spec.startsWith('node:') || builtins.has(name)) {
      if (inBrowser(f) && !/\.test\.ts$/.test(f)) breaches.push(`${at} imports ${spec}, a Node module, in code that runs in a browser`);
      continue;
    }
    const where = workspace.get(name);
    if (where?.startsWith('apps')) breaches.push(`${at} imports ${spec}, an app: ${isApp ? 'an app never imports another app' : 'a library never imports an app'}; share it through a library`);
    else if (!declared.has(name)) breaches.push(`${at} imports ${spec}, which ${relative(root, join(project, 'package.json'))} doesn't declare`);
  }
}

if (breaches.length) {
  for (const b of breaches) console.error(`lint: ${b}`);
  process.exit(1);
}
console.log(`lint: ${pkg.name}'s ${files.length} files use SvelteKit 3's and Svelte 5's forms and keep to the workspace's boundaries`);
