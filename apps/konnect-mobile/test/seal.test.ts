// The phone's sealing (src/seal.ts) against the command line's own (apps/konnect/src/seal.ts,
// node:crypto): the same key and fingerprint from a code, the identical sealed text for the same
// nonce, each opening the other's, and each refusing another `bound`, another key, and anything
// changed on the way. A machine that hosts and the phone must agree byte for byte, or nothing the
// phone asks is carried out.
import { expect, jest, test } from '@jest/globals';

/** Node's crypto, as much of it as is used here: the app's TypeScript settings know nothing of Node. */
interface NodeCrypto { randomBytes: (n: number) => Uint8Array }
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(jest.requireActual<NodeCrypto>('node:crypto').randomBytes(n)) }));

/* eslint-disable import/first */
import { cliSeal as cli } from './host-machine';
import * as app from '../src/seal';
/* eslint-enable import/first */

// Node's own, which the app's TypeScript settings know nothing of: typed by what is used here.
const randomBytes = (n: number) => new Uint8Array(jest.requireActual<NodeCrypto>('node:crypto').randomBytes(n));
declare const Buffer: { from(x: Uint8Array | string, encoding?: string): Uint8Array & { toString(encoding?: string): string; equals(other: Uint8Array): boolean } };

const TEAM = 'acme-hub', HOST = 'desktop';
const BOUND = `konnect host request v1\nstart\n${TEAM}\n${HOST}`;
const TEXTS = ['', '{"v":1,"id":"00"}', 'héllo wörld ✓ 🙂 \u0000 end', 'x'.repeat(5_000), '{"why":"日本語のテキスト"}'];

test('the same patterns, and a typed code read the same way', () => {
  for (const name of ['CODE', 'SEALED', 'FINGERPRINT'] as const) expect(app[name].source).toBe(cli[name].source);
  const code = cli.newCode();
  for (const typed of [code, code.toLowerCase(), code.replace(/-/g, ' '), `  ${code.replace(/-/g, '')}  `, code.replace(/0/g, 'O').replace(/1/g, 'l'), 'nope', '', `${code}-AAAA`, code.slice(0, -1)]) {
    expect([typed, app.readCode(typed)]).toStrictEqual([typed, cli.readCode(typed)]);
  }
  expect(app.readCode(code)).toBe(code);
});

test('a code gives the same key and the same fingerprint, for that machine in that team alone', () => {
  for (let i = 0; i < 20; i++) {
    const code = cli.newCode();
    for (const [team, host] of [[TEAM, HOST], ['a', 'b'], ['ünï/team', 'host-9'], [TEAM, 'laptop']] as const) {
      const [k, key] = [cli.keyOf(code, team, host), app.keyOf(code, team, host)];
      expect(Buffer.from(key).toString('hex')).toBe(Buffer.from(k).toString('hex'));
      expect(app.fingerprint(key, team, host)).toBe(cli.fingerprint(k, team, host));
      expect(app.fingerprint(key, team, host)).toMatch(app.FINGERPRINT);
    }
    expect(Buffer.from(app.keyOf(code, TEAM, HOST)).equals(Buffer.from(app.keyOf(code, TEAM, 'laptop')))).toBe(false);
  }
  expect(() => app.keyOf('not-a-code', TEAM, HOST)).toThrow(/isn't a pairing code/);
});

test('each opens what the other sealed, and for the same nonce the sealed text is identical', () => {
  const code = cli.newCode();
  const [k, key] = [cli.keyOf(code, TEAM, HOST), app.keyOf(code, TEAM, HOST)];
  for (const said of TEXTS) {
    const fromCli = cli.seal(k, said, BOUND);
    const fromApp = app.seal(key, said, BOUND);
    // The phone's sealing, given the nonce the command line drew, writes the very same text.
    expect(app.seal(key, said, BOUND, app.raw(fromCli.split('.')[1]!))).toBe(fromCli);
    // Nothing sealed is not a sealed text to either: no request or answer is empty.
    if (!said) { for (const open of [() => app.unseal(key, fromCli, BOUND), () => cli.unseal(k, fromApp, BOUND)]) expect(open).toThrow(/isn't sealed/); continue; }
    expect(fromApp).toMatch(app.SEALED);
    expect(app.unseal(key, fromCli, BOUND)).toBe(said);
    expect(cli.unseal(k, fromApp, BOUND)).toBe(said);
  }
});

test('nothing opens as another bound, with another key, or once changed', () => {
  const code = cli.newCode();
  const [k, key] = [cli.keyOf(code, TEAM, HOST), app.keyOf(code, TEAM, HOST)];
  const other = app.keyOf(cli.newCode(), TEAM, HOST);
  for (const sealed of [cli.seal(k, 'start it', BOUND), app.seal(key, 'start it', BOUND)]) {
    expect(app.unseal(key, sealed, BOUND)).toBe('start it');
    expect(() => app.unseal(key, sealed, BOUND.replace('start', 'stop'))).toThrow();
    expect(() => app.unseal(key, sealed, `konnect host answer v1\n${TEAM}\n${HOST}\nid`)).toThrow();
    expect(() => cli.unseal(k, sealed, BOUND.replace(HOST, 'laptop'))).toThrow();
    expect(() => app.unseal(other, sealed, BOUND)).toThrow();
    const [v, nonce, body, tag] = sealed.split('.') as [string, string, string, string];
    const flip = (s: string) => `${s[0] === 'A' ? 'B' : 'A'}${s.slice(1)}`;
    for (const changed of [[v, flip(nonce), body, tag], [v, nonce, flip(body), tag], [v, nonce, body, flip(tag)]]) expect(() => app.unseal(key, changed.join('.'), BOUND)).toThrow();
  }
  for (const not of ['', 'k1.a.b.c', 'k2.AAAAAAAAAAAAAAAA.AAAA.AAAAAAAAAAAAAAAAAAAAAA', '{"why":"unpaired"}']) expect(() => app.unseal(key, not, BOUND)).toThrow(/isn't sealed/);
});

test('bytes are written and read as the command line writes and reads them', () => {
  for (let n = 0; n < 40; n++) {
    const bytes = randomBytes(n);
    expect(app.b64(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
    expect(Buffer.from(app.raw(app.b64(bytes))).equals(Buffer.from(bytes))).toBe(true);
  }
  for (const said of [...TEXTS, '\ud83d', 'a\udc00b']) {
    expect(Buffer.from(app.utf8(said)).equals(Buffer.from(said, 'utf8'))).toBe(true);
  }
  for (let i = 0; i < 3_000; i++) {
    // Mostly bytes that begin or continue a character, so that broken sequences of every kind come up.
    const bytes = randomBytes(1 + (i % 12)).map((b, at) => (i % 3 ? b : at % 2 ? 0x80 | (b & 63) : 0xc0 | (b & 63)));
    expect(app.text(bytes)).toBe(new TextDecoder('utf-8').decode(bytes));
  }
});
