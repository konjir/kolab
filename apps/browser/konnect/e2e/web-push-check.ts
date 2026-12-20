/**
 * The test's own reading of a web push (RFC 8291's aes128gcm, RFC 8292's VAPID), written apart from
 * the server's (apps/server/src/web-push.ts), so the two check each other: a mock push service
 * decrypts with the subscription's private key and verifies the signature with konnect's public key.
 */
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto';

const u = (s: string) => Buffer.from(s, 'base64url');

export function decryptPush(body: Buffer, sub: { p256dh: string; auth: string; privateKey: Buffer }): Buffer {
  const salt = body.subarray(0, 16);
  const keyLength = body.readUInt8(20);
  const serverKey = body.subarray(21, 21 + keyLength);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(sub.privateKey);
  const ikm = hkdfSync('sha256', ecdh.computeSecret(serverKey), u(sub.auth), Buffer.concat([Buffer.from('WebPush: info\0'), u(sub.p256dh), serverKey]), 32);
  const key = hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const iv = hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const record = body.subarray(21 + keyLength);
  const d = createDecipheriv('aes-128-gcm', Buffer.from(key), Buffer.from(iv));
  d.setAuthTag(record.subarray(-16));
  const plain = Buffer.concat([d.update(record.subarray(0, -16)), d.final()]);
  const end = plain.lastIndexOf(2);
  if (end < 0 || plain.subarray(end + 1).some((b) => b !== 0)) throw new Error('no last-record delimiter');
  return plain.subarray(0, end);
}

export function verifyVapid(authorization: string, publicKey: string): { aud: string; exp: number; sub: string } {
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(authorization);
  if (!m || m[4] !== publicKey) throw new Error('not signed with konnect\'s key');
  const raw = u(publicKey);
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  if (!verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, u(m[3]))) throw new Error('bad VAPID signature');
  return JSON.parse(u(m[2]).toString());
}
