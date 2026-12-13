// The template a release publishes (kolab/<version>/kolab.template.json, docs/plans/konnect-pwa-self-hosting.md,
// "Publishing it"), and the one deploy-branch.sh deploys: the CDK app synthesized in memory, written minified.
//
//   tsx scripts/template.ts <file> [--image <uri>] [--stack-name <name>]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { kolabApp } from '../src/app.js';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(`--${name}`); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const image = flag('image');
const stackName = flag('stack-name');
const [file] = args;
if (!file) throw new Error('usage: tsx scripts/template.ts <file> [--image <uri>] [--stack-name <name>]');
const outdir = mkdtempSync(join(tmpdir(), 'kolab-cdk-'));
try {
  const { app, stack } = kolabApp({ image, stackName, outdir });
  const template = app.synth().getStackByName(stack.stackName).template as object;
  const text = JSON.stringify(template);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`${file}: ${text.length} bytes, ${Object.keys((template as { Resources: object }).Resources).length} resources`);
} finally {
  rmSync(outdir, { recursive: true, force: true });
}
