import { expect, test } from 'vitest';
import { PAGES, clearOfServer } from '#lib/pages.ts';

test('every page of Kolab\'s keeps clear of the server\'s own paths', () => {
  for (const p of PAGES) expect(clearOfServer(p.href)).toBe(true);
  expect(clearOfServer('/mcp')).toBe(false);
  expect(clearOfServer('/OAuth/authorize')).toBe(false);
  expect(clearOfServer('/.well-known/oauth-authorization-server')).toBe(false);
});
