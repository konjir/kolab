// The hosted service moved to konnect.konjir.com (Lee, 2026-12-13): a new login goes there, and a
// machine whose sign-ins are all kept under the old address keeps talking to it, which still answers.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@jest/globals';
import { konnectUrl } from '../src/context.js';
import { HOSTED_URL, LEGACY_HOSTED_URL } from '../src/teams.js';

const machine = (files: Record<string, string[]>) => {
  const dir = mkdtempSync(join(tmpdir(), 'konnect-hosted-'));
  mkdirSync(join(dir, 'teams'), { recursive: true, mode: 0o700 });
  for (const [team, urls] of Object.entries(files)) {
    writeFileSync(join(dir, 'teams', `${team}.json`), JSON.stringify(Object.fromEntries(urls.map((u) => [u, { tokens: { access_token: 'a', token_type: 'Bearer' } }]))));
  }
  return { KONNECT_CONFIG_DIR: dir };
};

test('konnect talks to konnect.konjir.com, unless every sign-in it keeps is under the old address', () => {
  expect(HOSTED_URL).toBe('https://konnect.konjir.com/mcp');
  expect(konnectUrl(machine({}))).toBe(HOSTED_URL);
  expect(konnectUrl(machine({ hub: [LEGACY_HOSTED_URL] }))).toBe(LEGACY_HOSTED_URL);
  expect(konnectUrl(machine({ hub: [LEGACY_HOSTED_URL], side: [HOSTED_URL] }))).toBe(HOSTED_URL);
  expect(konnectUrl({ ...machine({ hub: [LEGACY_HOSTED_URL] }), KONNECT_URL: 'http://127.0.0.1:7420/mcp' })).toBe('http://127.0.0.1:7420/mcp');
});
