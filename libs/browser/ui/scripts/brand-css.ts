// Writes src/brand.css from @konjir/brand's tokens (npm run brand -w @konjir/browser-ui), or with
// --check fails if it no longer says what the tokens say. The apps' Content-Security-Policy allows
// only style sheets served as files (apps/server/src/web/static.ts), so the tokens are a file.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brandCss } from '../src/brand.ts';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'brand.css');
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8') !== brandCss()) {
    console.error(`${out} is stale: run npm run brand -w @konjir/browser-ui`);
    process.exit(1);
  }
  console.log('brand.css matches @konjir/brand');
} else {
  writeFileSync(out, brandCss());
  console.log(`wrote ${out}`);
}
