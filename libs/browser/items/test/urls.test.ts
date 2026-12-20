import { expect, test } from 'vitest';
import { urlsIn } from '../src/urls.ts';

test('an address written out is a link, the words around it kept', () => {
  expect(urlsIn('see https://github.com/x/y/pull/12 now')).toStrictEqual(['see ', { href: 'https://github.com/x/y/pull/12' }, ' now']);
  expect(urlsIn('http://a.example/b?c=d&e=f#g')).toStrictEqual([{ href: 'http://a.example/b?c=d&e=f#g' }]);
  expect(urlsIn('no address here')).toStrictEqual(['no address here']);
  expect(urlsIn('')).toStrictEqual([]);
});

test('what ends its sentence is not part of it: a full stop, a comma, a quote, a bracket opened before it', () => {
  expect(urlsIn('It is at https://a.example/b.')).toStrictEqual(['It is at ', { href: 'https://a.example/b' }, '.']);
  expect(urlsIn('(see https://a.example/b), then "https://c.example/d".')).toStrictEqual(['(see ', { href: 'https://a.example/b' }, '), then "', { href: 'https://c.example/d' }, '".']);
  expect(urlsIn('https://a.example/b?! really')).toStrictEqual([{ href: 'https://a.example/b' }, '?! really']);
  // A bracket of its own stays.
  expect(urlsIn('https://en.wikipedia.org/wiki/A_(b)')).toStrictEqual([{ href: 'https://en.wikipedia.org/wiki/A_(b)' }]);
  expect(urlsIn('(https://en.wikipedia.org/wiki/A_(b))')).toStrictEqual(['(', { href: 'https://en.wikipedia.org/wiki/A_(b)' }, ')']);
});

test('only http and https, with a host, standing on its own', () => {
  expect(urlsIn('javascript:alert(1) ftp://a.example mailto:a@b.example')).toStrictEqual(['javascript:alert(1) ftp://a.example mailto:a@b.example']);
  expect(urlsIn('http:// and https://. are words')).toStrictEqual(['http:// and https://. are words']);
  expect(urlsIn('xhttps://a.example')).toStrictEqual(['xhttps://a.example']);
  expect(urlsIn('two https://a.example https://b.example')).toStrictEqual(['two ', { href: 'https://a.example' }, ' ', { href: 'https://b.example' }]);
});
