// konnect makes no model calls (REV5, VER7, W1.7): no model SDK in any of the workspace's manifests.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@jest/globals';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Packages whose job is calling a model: a provider's SDK, or a framework over them. */
const MODEL_SDK = /^(@anthropic-ai\/|@aws-sdk\/client-bedrock|@ai-sdk\/|@langchain\/|@google\/(genai|generative-ai)$|@mistralai\/|openai$|cohere-ai$|ollama$|langchain$|ai$)/;

test('no package of the workspace declares a model SDK (REV5)', () => {
  // Every workspace the root's package.json names (apps/*, apps/browser/*, …): each directory with a manifest.
  const globs = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { workspaces: string[] }).workspaces;
  const manifests = ['package.json', ...globs.map((g) => g.replace(/\/\*$/, '')).flatMap((dir) =>
    readdirSync(join(ROOT, dir), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${dir}/${d.name}/package.json`))
    .filter((m) => existsSync(join(ROOT, m)))];
  expect(manifests).toEqual(expect.arrayContaining(['package.json', 'apps/server/package.json', 'apps/konnect/package.json', 'libs/engine/package.json', 'apps/browser/konnect/package.json', 'libs/browser/ui/package.json']));
  const declared = manifests.flatMap((m) => {
    const pkg = JSON.parse(readFileSync(join(ROOT, m), 'utf8')) as Record<string, Record<string, string> | undefined>;
    return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
      .flatMap((field) => Object.keys(pkg[field] ?? {})).map((name) => `${m}: ${name}`);
  });
  expect(declared.length).toBeGreaterThan(10);
  expect(declared.filter((d) => MODEL_SDK.test(d.split(': ')[1]))).toStrictEqual([]);
});

test('nothing the lockfile installs is a model SDK, directly or as a dependency of a dependency (REV5, VER7)', () => {
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, unknown> };
  const installed = Object.keys(lock.packages).filter((k) => k.includes('node_modules/')).map((k) => k.slice(k.lastIndexOf('node_modules/') + 'node_modules/'.length));
  expect(installed.length).toBeGreaterThan(100);
  expect(installed).toContain('@nestjs/core');
  expect(installed.filter((name) => MODEL_SDK.test(name))).toStrictEqual([]);
});
