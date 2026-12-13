import { expect, test } from 'vitest';
import { PAGES, clearOfServer, inviteOf, invitePlace, parseRoute } from '#lib/pages.ts';
import { fromLegacyHash, parsePlace, placeLink } from '#lib/util.ts';

test('every page of Kolab\'s keeps clear of the server\'s own paths', () => {
  for (const p of PAGES) expect(clearOfServer(p)).toBe(true);
  expect(clearOfServer('/mcp')).toBe(false);
  expect(clearOfServer('/OAuth/authorize')).toBe(false);
  expect(clearOfServer('/.well-known/oauth-authorization-server')).toBe(false);
});

test('a place is read from the path as apps/web read it from the fragment, its element the URL\'s', () => {
  expect(parseRoute(parsePlace('/node/orders@3', '#R1').place)).toStrictEqual({ view: 'node', name: 'orders', version: 3, focus: 'orders#R1' });
  expect(parseRoute(parsePlace('/read/billing/checkout').place)).toMatchObject({ view: 'node', kolab: 'billing', name: 'checkout' });
  expect(parseRoute(parsePlace('/read/billing').place)).toStrictEqual({ view: 'read', kolab: 'billing' });
  expect(parseRoute(parsePlace('/lineage/orders', '#R2').place)).toStrictEqual({ view: 'lineage', focus: 'orders#R2' });
  expect(parseRoute(parsePlace('/rulings/D104').place)).toStrictEqual({ view: 'rulings', ref: 'D104' });
  expect(parseRoute(parsePlace('/people').place)).toStrictEqual({ view: 'people' });
  expect(parseRoute(parsePlace('/').place)).toStrictEqual({ view: 'home' });
  expect(parseRoute(parsePlace('/nowhere').place)).toStrictEqual({ view: 'missing', what: 'nowhere' });
  expect(parsePlace('/k/hub/node/orders', '#R1')).toStrictEqual({ kolab: 'hub', place: 'node/orders#R1' });
  expect(parsePlace('/k/hub')).toStrictEqual({ kolab: 'hub', place: '' });
});

test('a place\'s link, with its kolab or without, and an apps/web address as the path it is now', () => {
  expect(placeLink('node/orders@3#R1')).toBe('/node/orders@3#R1');
  expect(placeLink('people', 'hub')).toBe('/k/hub/people');
  expect(placeLink('', 'hub')).toBe('/k/hub');
  expect(placeLink('')).toBe('/');
  expect(fromLegacyHash('#/k/hub/node/orders#R1')).toBe('/k/hub/node/orders#R1');
  expect(fromLegacyHash('#R1')).toBeUndefined();
});

test('an invite\'s link is found, and taken out, bare or after a kolab', () => {
  const secret = `kji_${'a'.repeat(43)}`;
  expect(inviteOf(`/invite/${secret}`)).toBe(secret);
  expect(inviteOf(`/k/hub/invite/${secret}`)).toBe(secret);
  expect(inviteOf('/invite/nope')).toBeUndefined();
  expect(invitePlace('/invite/nope')).toBe(true);
  expect(invitePlace('/people')).toBe(false);
});
