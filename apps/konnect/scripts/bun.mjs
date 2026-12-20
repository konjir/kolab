#!/usr/bin/env node
// Installs the Bun that apps/konnect/bun-runtimes.json pins, for this machine, in <dir>, checked
// against its pin (scripts/bun-runtime.mjs), and prints its path: what CI builds konnect with.
//
//   node apps/konnect/scripts/bun.mjs <dir>
//
// Bun is pinned in bun-runtimes.json: its version, the sha256 of each release zip used, and the
// integrity of the same build's npm tarball (@oven/<the zip's name>). A new Bun means new pins
// there: take the sha256s from the release's SHASUMS256.txt, and each integrity from
// `npm view @oven/<name>@<version> dist.integrity`.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installBun } from './bun-runtime.mjs';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(app, '../..');
const pinned = JSON.parse(readFileSync(join(app, 'bun-runtimes.json'), 'utf8'));
// The Bun release zip for each machine CI may run on. x64 uses Bun's baseline runtime, which runs on CPUs without AVX2.
const RUNTIMES = {
  'linux-x64': 'bun-linux-x64-baseline',
  'linux-arm64': 'bun-linux-aarch64',
  'darwin-arm64': 'bun-darwin-aarch64',
  'darwin-x64': 'bun-darwin-x64-baseline',
  'windows-x64': 'bun-windows-x64-baseline',
};
const dir = process.argv[2];
if (!dir) throw new Error('usage: node apps/konnect/scripts/bun.mjs <dir>');
const host = `${process.platform}-${process.arch}`;
const name = RUNTIMES[host];
if (!name) throw new Error(`no pinned Bun for ${host}`);
console.log(await installBun(name, dir, { pinned, cache: join(root, 'node_modules/.cache/konjir-bun', pinned.version) }));
