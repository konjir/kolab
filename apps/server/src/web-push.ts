/**
 * Web push from konnect to konnect in a browser (docs/plans/konnect-pwa-self-hosting.md, part 4;
 * PROTOTYPE, branch proto-push): each push encrypted to its subscription's keys (RFC 8291, with
 * RFC 8188's aes128gcm), signed with konnect's VAPID key (RFC 8292), and posted to the subscription's
 * endpoint at the browser's push service. Node's own crypto, and no library: the whole of it is an
 * ECDH, two HKDFs, one AES-GCM and one ES256 signature.
 */
import { createCipheriv, createDecipheriv, createECDH, createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { maskTokens, type PushMessage, type PushSend, type PushTicket } from '@konjir/engine';
import { log } from '@konjir/log';
import { PUSH_BATCH } from '@konjir/types';

const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const unb64u = (s: string) => Buffer.from(s, 'base64url');

/** A VAPID key pair, base64url: the P-256 public key's 65 bytes uncompressed, the private key's 32. */
export interface VapidKeys { publicKey: string; privateKey: string }

/** A new VAPID key pair. */
export function makeVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const priv = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(pub.x!), unb64u(pub.y!)])), privateKey: priv.d! };
}

/** The JWK of a P-256 public key given as its 65 bytes uncompressed, base64url. */
function publicJwk(raw: string) {
  const b = unb64u(raw);
  if (b.length !== 65 || b[0] !== 4) throw new Error('a P-256 public key is 65 bytes, uncompressed (0x04, x, y)');
  return { kty: 'EC', crv: 'P-256', x: b64u(b.subarray(1, 33)), y: b64u(b.subarray(33)) };
}

/** The private KeyObject of a VAPID key pair; throws when the two halves aren't one pair. */
export function vapidPrivateKey(keys: VapidKeys): KeyObject {
  const key = createPrivateKey({ key: { ...publicJwk(keys.publicKey), d: keys.privateKey }, format: 'jwk' });
  const probe = Buffer.from('vapid');
  if (!verify('sha256', probe, { key: createPublicKey({ key: publicJwk(keys.publicKey), format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, sign('sha256', probe, { key, dsaEncoding: 'ieee-p1363' }))) {
    throw new Error('the VAPID public and private keys are not one pair');
  }
  return key;
}

/**
 * The Authorization header of a push to `endpoint` (RFC 8292): `vapid t=<JWT>, k=<public key>`, the
 * JWT ES256-signed, its audience the push service's origin, valid for 12 hours, its subject who
 * runs this server (a mailto: or https: URL; Apple refuses a push without one).
 */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now = Date.now(), key = vapidPrivateKey(keys)): string {
  const header = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${keys.publicKey}`;
}

/** The record size of the one record a push is (RFC 8188): room for the most a push service takes. */
const RECORD_SIZE = 4096;
/** The most plaintext one push carries: a record, less its tag and its delimiter. */
export const MAX_WEB_PUSH_PLAINTEXT = RECORD_SIZE - 16 - 1 - 86;

/** RFC 8291's key schedule: the content-encryption key and nonce for one push. */
function keySchedule(ecdhSecret: Buffer, authSecret: Buffer, uaPublic: Buffer, asPublic: Buffer, salt: Buffer) {
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  return { cek, nonce };
}

/**
 * `plaintext` encrypted to a subscription's keys (RFC 8291): one aes128gcm record (RFC 8188), whose
 * header carries a random salt and a fresh ECDH key of konnect's, the only key the push service sees.
 */
export function encryptPush(plaintext: Uint8Array, keys: { p256dh: string; auth: string }, opts: { salt?: Buffer; ecdh?: ReturnType<typeof createECDH> } = {}): Buffer {
  if (plaintext.length > MAX_WEB_PUSH_PLAINTEXT) throw new Error(`a web push carries at most ${MAX_WEB_PUSH_PLAINTEXT} bytes, not ${plaintext.length}`);
  const uaPublic = unb64u(keys.p256dh);
  const authSecret = unb64u(keys.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('a subscription\'s p256dh is 65 bytes and its auth 16');
  const ecdh = opts.ecdh ?? createECDH('prime256v1');
  if (!opts.ecdh) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const salt = opts.salt ?? randomBytes(16);
  const { cek, nonce } = keySchedule(ecdh.computeSecret(uaPublic), authSecret, uaPublic, asPublic, salt);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/**
 * The other way: a push's body decrypted with the subscription's private key (the browser's, which
 * a test, or the prototype's mock push service, holds for a subscription it made itself).
 */
export function decryptPush(body: Buffer, sub: { privateKey: Buffer; p256dh: string; auth: string }): Buffer {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(sub.privateKey);
  const uaPublic = unb64u(sub.p256dh);
  const { cek, nonce } = keySchedule(ecdh.computeSecret(asPublic), unb64u(sub.auth), uaPublic, asPublic, salt);
  const data = body.subarray(21 + idlen);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(data.subarray(data.length - 16));
  const padded = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (padded[end] !== 2) throw new Error('not the last record of a push');
  return padded.subarray(0, end);
}

/** Checks a VAPID Authorization header against konnect's public key; its claims when it holds. */
export function verifyVapid(authorization: string, publicKey: string): { aud: string; exp: number; sub: string } {
  const m = /^vapid t=([^,\s]+),\s*k=([A-Za-z0-9_-]+)$/.exec(authorization);
  if (!m || m[2] !== publicKey) throw new Error('not a VAPID authorization by that key');
  const [h, c, s] = m[1].split('.');
  const ok = verify('sha256', Buffer.from(`${h}.${c}`), { key: createPublicKey({ key: publicJwk(publicKey), format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, unb64u(s));
  if (!ok) throw new Error('the VAPID signature does not verify');
  return JSON.parse(unb64u(c).toString('utf8'));
}

/** What konnect's service worker is given in a push: the notification, its badge, and what to open. */
export interface WebPushPayload { title: string; body?: string; badge: number; data: PushMessage['data'] }

/** How long a push service keeps a push for a browser that's away: as long as a push job lives (PUSH_MAX_AGE_S). */
const WEB_PUSH_TTL_S = 3600;
/** How long one push service's answer may take. */
const WEB_PUSH_TIMEOUT_MS = 5_000;

/**
 * A PushSend for web push subscriptions (PushMessage.web): each message encrypted to its
 * subscription and posted to its endpoint, all of a batch at once. A 2xx is sent; 404 or 410 means
 * the subscription is gone (`unregistered`, so konnect forgets it); any other refusal is an error
 * ticket, logged at warn. Unreachable, timed out, 429 or 5xx is worth trying again: the batch
 * throws, so the outbox retries it, only when every push of it failed so (PROTOTYPE: a batch that
 * half failed so keeps error tickets for the rest; the real thing needs a ticket that says "again").
 */
export function webPushSender(opts: { vapid: VapidKeys; subject: string; fetch?: typeof fetch }): PushSend {
  const send = opts.fetch ?? fetch;
  const key = vapidPrivateKey(opts.vapid);
  return async (messages: PushMessage[]): Promise<PushTicket[]> => {
    if (messages.length > PUSH_BATCH) throw new Error(`a web push batch is at most ${PUSH_BATCH}, not ${messages.length}`);
    let again = 0;
    const tickets = await Promise.all(messages.map(async (m): Promise<PushTicket> => {
      if (!m.web) return { ok: false, unregistered: false, error: 'not a web push subscription' };
      const payload: WebPushPayload = { title: m.title, ...(m.body === undefined ? {} : { body: m.body }), badge: m.badge, data: m.data };
      let res: Response;
      try {
        res = await send(m.to, {
          method: 'POST',
          headers: {
            authorization: vapidAuthorization(m.to, opts.vapid, opts.subject, Date.now(), key),
            'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream',
            ttl: String(WEB_PUSH_TTL_S), urgency: 'high',
          },
          body: new Uint8Array(encryptPush(Buffer.from(JSON.stringify(payload)), m.web)),
          signal: AbortSignal.timeout(WEB_PUSH_TIMEOUT_MS),
        });
      } catch (e) {
        again++;
        return { ok: false, unregistered: false, error: `unreachable: ${maskTokens(e)}` };
      }
      if (res.ok) return { ok: true };
      const why = `${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`.trim();
      if (res.status === 404 || res.status === 410) {
        log.info(`a push service says a web push subscription is gone: ${why}`, { event: 'web_push_gone', status: res.status, service: new URL(m.to).host });
        return { ok: false, unregistered: true, error: why };
      }
      if (res.status === 429 || res.status >= 500) again++;
      log.warn(`a push service refused a web push: ${why}`, { event: 'web_push_refused', status: res.status, service: new URL(m.to).host });
      return { ok: false, unregistered: false, error: why };
    }));
    if (again && again === messages.length) throw new Error(`the push service could not take ${again} web push(es) now; they are tried again`);
    return tickets;
  };
}

/**
 * One PushSend for both kinds: each Expo push to `expo`, each web push (PushMessage.web) to `web`,
 * and their tickets back in the batch's order. A kind with no sender gets an error ticket.
 */
export function pushSenders(expo: PushSend | null, web: PushSend | null): PushSend {
  return async (messages) => {
    const toWeb = messages.filter((m) => m.web);
    const toExpo = messages.filter((m) => !m.web);
    const off = (what: string) => (): PushTicket => ({ ok: false, unregistered: false, error: `${what} is off on this server` });
    const [w, e] = await Promise.all([
      toWeb.length ? (web ? web(toWeb) : toWeb.map(off('web push'))) : [],
      toExpo.length ? (expo ? expo(toExpo) : toExpo.map(off('push to konnect\'s phone app'))) : [],
    ]);
    let wi = 0, ei = 0;
    return messages.map((m) => (m.web ? w[wi++] : e[ei++]));
  };
}
