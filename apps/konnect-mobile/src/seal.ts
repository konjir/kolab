/**
 * Pairing, as the phone holds its half of it (docs/plans/konnect-feature-gaps.md, phase 7): the
 * same sealing as konnect's command line (apps/konnect/src/seal.ts), byte for byte, so a machine
 * that hosts opens what the phone sealed and the phone opens its answer.
 *
 * A machine that hosts makes a code and shows it; the person types it here once. The code never
 * goes to konnect's server. Every request to the machine, and every answer from it, is sealed
 * with a key made from the code, for that machine in that team alone: the server can't read a
 * request, write one, or forge an answer, and neither can someone holding only a copy of the
 * sign-in.
 *
 * HKDF-SHA256 and AES-256-GCM, from @noble/hashes and @noble/ciphers (plain JavaScript: the
 * phone's expo-crypto has no HKDF). A sealed text is `k1.<nonce>.<sealed>.<tag>`, each part
 * base64url. `bound` says what the sealed text is, and it opens as nothing else. Tested against
 * the command line's own module (test/seal.test.ts).
 */
import { gcm } from '@noble/ciphers/aes';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { getRandomBytes } from 'expo-crypto';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Bytes as base64url, unpadded. */
export function b64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const [b, c] = [bytes[i + 1], bytes[i + 2]];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    if (b !== undefined) out += B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) out += B64[c & 63];
  }
  return out;
}

/** base64url, unpadded, as bytes; throws on anything else. */
export function raw(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error('that isn\'t base64url');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let bits = 0, held = 0, at = 0;
  for (const ch of s) {
    held = (held << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) { bits -= 8; out[at++] = (held >> bits) & 255; }
  }
  return out;
}

/** Text as UTF-8; half of a surrogate pair on its own is written as U+FFFD, as the command line writes it. */
export function utf8(said: string): Uint8Array {
  const out: number[] = [];
  for (const ch of said) {
    let c = ch.codePointAt(0)!;
    if (c >= 0xd800 && c < 0xe000) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** UTF-8 as text; what isn't UTF-8 reads as U+FFFD, one for each run that can't begin a character, as a TextDecoder reads it. */
export function text(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const a = bytes[i++]!;
    if (a < 0x80) { out += String.fromCharCode(a); continue; }
    const more = a >= 0xc2 && a < 0xe0 ? 1 : a >= 0xe0 && a < 0xf0 ? 2 : a >= 0xf0 && a < 0xf5 ? 3 : 0;
    if (!more) { out += '\ufffd'; continue; }
    // The second byte's range keeps out overlong forms, surrogates and what is past Unicode.
    let [low, high] = a === 0xe0 ? [0xa0, 0xbf] : a === 0xed ? [0x80, 0x9f] : a === 0xf0 ? [0x90, 0xbf] : a === 0xf4 ? [0x80, 0x8f] : [0x80, 0xbf];
    let c = more === 1 ? a & 31 : more === 2 ? a & 15 : a & 7;
    let read = 0;
    for (; read < more && i < bytes.length; read++) {
      const b = bytes[i]!;
      if (b < low || b > high) break;
      c = (c << 6) | (b & 63);
      i++;
      [low, high] = [0x80, 0xbf];
    }
    out += read === more ? String.fromCodePoint(c) : '\ufffd';
  }
  return out;
}

/** A code as it is shown: six groups of four, in Crockford's base32, which has no I, L, O or U to misread. */
export const CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/;
/** A sealed text, as it is written. */
export const SEALED = /^k1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/;
/** What a machine publishes of its code: a fingerprint, 32 bytes as base64url, from which the code can't be had. */
export const FINGERPRINT = /^[A-Za-z0-9_-]{43}$/;

/** A code as a person typed it, written as konnect shows one: case, spaces and dashes aside, and O, I and L read as 0 and 1. Undefined when it isn't one. */
export function readCode(given: string): string | undefined {
  const letters = given.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const code = letters.match(/.{1,4}/g)?.join('-') ?? '';
  return CODE.test(code) ? code : undefined;
}

/** What says which machine, in which team, a key is for. */
const place = (team: string, host: string) => `${team}\n${host}`;

/** The key a code gives for one machine in one team. */
export function keyOf(code: string, team: string, host: string): Uint8Array {
  if (!CODE.test(code)) throw new Error('that isn\'t a pairing code');
  return hkdf(sha256, utf8(code.replace(/-/g, '')), utf8(place(team, host)), utf8('konnect host pairing v1'), 32);
}

/** What the machine publishes of its key: the phone checks a typed code against it before keeping the code. */
export function fingerprint(key: Uint8Array, team: string, host: string): string {
  return b64(sha256.create().update(utf8('konnect host fingerprint v1\n')).update(utf8(place(team, host))).update(utf8('\n')).update(key).digest());
}

/** Seals `said` with the key, as `bound` alone. `nonce` is given only by the tests. */
export function seal(key: Uint8Array, said: string, bound: string, nonce: Uint8Array = getRandomBytes(12)): string {
  if (nonce.length !== 12) throw new Error('a nonce is 12 bytes');
  const out = gcm(key, nonce, utf8(bound)).encrypt(utf8(said));
  return `k1.${b64(nonce)}.${b64(out.subarray(0, out.length - 16))}.${b64(out.subarray(out.length - 16))}`;
}

/** Opens what was sealed with the key as `bound`; throws when it wasn't, or was changed on the way. */
export function unseal(key: Uint8Array, sealed: string, bound: string): string {
  if (typeof sealed !== 'string' || !SEALED.test(sealed)) throw new Error('that isn\'t sealed');
  const [, nonce, body, tag] = sealed.split('.') as [string, string, string, string];
  const [b, t] = [raw(body), raw(tag)];
  const both = new Uint8Array(b.length + t.length);
  both.set(b); both.set(t, b.length);
  return text(gcm(key, raw(nonce), utf8(bound)).decrypt(both));
}
