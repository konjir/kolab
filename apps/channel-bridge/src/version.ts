import { readFileSync } from 'node:fs';

// konnect's bundle (apps/konnect/scripts/bundle.mjs), which carries the bridge, defines this as its version.
declare const KONJIR_VERSION: string | undefined;

/** The bridge's version: konnect's, when it runs inside konnect's bundle; else its package.json's (one level up from src/ and dist/ alike). */
export const VERSION: string = typeof KONJIR_VERSION === 'string' ? KONJIR_VERSION
  : JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
