// Web push (PROTOTYPE, docs/plans/konnect-pwa-self-hosting.md part 4, migration 0067): RFC 8291's
// encryption against the RFC's own example, VAPID signing, and a push from a message through the
// outbox to a mock push service on this machine, which decrypts it with the subscription's private
// key; a 410 from it forgets the subscription.
import { createECDH, createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@jest/globals';
import { webPushEndpoint, type Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect, webSignIn } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';
import { decryptPush, encryptPush, makeVapidKeys, vapidAuthorization, verifyVapid } from '../src/web-push.js';

const b64u = (b: Buffer) => b.toString('base64url');

test('RFC 8291, Appendix A: the example push encrypts to the RFC\'s bytes, and decrypts back', () => {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'));
  const sub = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  const body = encryptPush(Buffer.from('When I grow up, I want to be a watermelon'), sub, { ecdh, salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') });
  expect(b64u(body)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  const plain = decryptPush(body, { ...sub, privateKey: Buffer.from('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', 'base64url') });
  expect(plain.toString()).toBe('When I grow up, I want to be a watermelon');
});

test('VAPID: the header verifies against konnect\'s public key, for the endpoint\'s origin, and not against another key', () => {
  const keys = makeVapidKeys();
  expect([keys.publicKey.length, keys.privateKey.length]).toStrictEqual([87, 43]);
  const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://team.example', 1_000_000_000_000);
  expect(verifyVapid(header, keys.publicKey)).toStrictEqual({ aud: 'https://fcm.googleapis.com', exp: 1_000_000_000 + 12 * 3600, sub: 'https://team.example' });
  expect(() => verifyVapid(header, makeVapidKeys().publicKey)).toThrow('not a VAPID authorization by that key');
});

test('an endpoint is a known push service\'s, https on its default port; http on this machine only when local endpoints are on', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(webPushEndpoint(ok, false)).toBe(ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:444/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'http://127.0.0.1:9/x', 'https://u:p@fcm.googleapis.com/x', 'nope', 7]) {
    expect(() => webPushEndpoint(bad, false)).toThrow('endpoint is the subscription\'s endpoint');
  }
  expect(webPushEndpoint('http://127.0.0.1:9/x', true)).toBe('http://127.0.0.1:9/x');
});

/** A push service on this machine: what it was posted, and what it answers next. */
async function mockPushService() {
  const got: { path: string; headers: IncomingMessage['headers']; body: Buffer }[] = [];
  let answer = 201;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => { got.push({ path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(answer).end(); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closeAtEnd({ close: () => new Promise<void>((r) => server.close(() => r())) });
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, got, answer: (n: number) => { answer = n; } };
}

/** A browser's subscription, made here: its keys, and the private key that reads what is pushed to it. */
function subscription(endpoint: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { endpoint, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(randomBytes(16)) }, privateKey: ecdh.getPrivateKey() };
}

/** `person`'s sign-in through another app on their own computer (a loopback redirect, `choose:team`): its access token. */
async function otherAppSignIn(konnect: Konnect, person: string, team: string) {
  const redirectUri = 'http://127.0.0.1:8123/callback';
  const client = (await konnect.registerClient({ name: 'Another app', redirectUris: [redirectUri] })).id;
  const verifier = randomBytes(32).toString('base64url');
  const { binding, state } = await konnect.beginAuthorization({ provider: 'github', clientId: client, redirectUri, codeChallenge: createHash('sha256').update(verifier).digest('base64url'), scope: 'konjir choose:team' });
  const { csrf } = await konnect.identifyAuthorization(binding, state, person);
  const { code } = await konnect.consentPerson(binding, csrf, { team });
  return (await konnect.exchangeCode({ code, clientId: client, redirectUri, codeVerifier: verifier })).accessToken;
}

test('a direct message is pushed to the recipient\'s web push subscription, encrypted to it and VAPID-signed; a 410 forgets it', async () => {
  const konnect = await openKonnect();
  await konnect.addActor('ann');
  await konnect.addActor('bo');
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.grant('hub', 'bo', 'write');
  const server = await startServer({ adminToken: null, konnect, webRoot: null, push: { preview: true, web: { vapid: null, subject: 'https://team.example', localEndpoints: true } } });
  closeAtEnd(server);
  const vapid = (await konnect.db.query<{ public_key: string }>(`select public_key from web_push_vapid`)).rows[0].public_key;
  const service = await mockPushService();
  const ann = await webSignIn(konnect, 'ann', 'hub');
  const sub = subscription(`${service.origin}/push/ann-1`);
  const { subscription: saved } = await konnect.registerWebPush(ann.access, sub);
  expect(saved.endpoint).toBe(sub.endpoint);

  const bo = await konnect.openSession('bo', { team: 'hub' });
  const m = await konnect.sendMessage(bo, 'ann', 'the deploy is green');
  await konnect.drainOutbox();
  expect(service.got).toHaveLength(1);
  const [push] = service.got;
  expect([push.path, push.headers['content-encoding'], push.headers.ttl, push.headers.urgency]).toStrictEqual(['/push/ann-1', 'aes128gcm', '3600', 'high']);
  expect(verifyVapid(String(push.headers.authorization), vapid)).toMatchObject({ aud: service.origin, sub: 'https://team.example' });
  expect(JSON.parse(decryptPush(push.body, { ...sub.keys, privateKey: sub.privateKey }).toString())).toStrictEqual({
    title: 'bo', body: 'the deploy is green', badge: 1, data: { team: 'hub', kind: 'dm', with: 'bo', message_id: m.id },
  });

  // The push service says the subscription is gone: konnect forgets it, and pushes it nothing more.
  service.answer(410);
  await konnect.sendMessage(bo, 'ann', 'are you there?');
  await konnect.drainOutbox();
  expect(service.got).toHaveLength(2);
  expect((await konnect.db.query(`select 1 from web_push_subscription`)).rows).toHaveLength(0);
  await konnect.sendMessage(bo, 'ann', 'hello?');
  await konnect.drainOutbox();
  expect(service.got).toHaveLength(2);
});

test('the VAPID key pair: made once and kept; a key given in its place drops every subscription made to the old one', async () => {
  const konnect = await openKonnect();
  const made = makeVapidKeys();
  const first = await konnect.webPushVapid(null, () => made);
  expect(first).toStrictEqual({ ...made, dropped: 0 });
  expect(await konnect.webPushVapid(null, () => { throw new Error('made again'); })).toStrictEqual({ ...made, dropped: 0 });
  await konnect.addActor('ann');
  await konnect.createTeam('hub', { owner: 'ann' });
  konnect.push.localEndpoints = true;
  await konnect.registerWebPush((await webSignIn(konnect, 'ann', 'hub')).access, subscription('http://127.0.0.1:9/push/a'));
  const given = makeVapidKeys();
  expect(await konnect.webPushVapid(given, makeVapidKeys)).toStrictEqual({ ...given, dropped: 1 });
  // Given, the private key lives in the environment alone.
  expect((await konnect.db.query(`select public_key, private_key from web_push_vapid`)).rows).toStrictEqual([{ public_key: given.publicKey, private_key: null }]);
});

test('only konnect\'s own sign-in subscribes, a person\'s, with a subscription\'s keys as the browser gives them', async () => {
  const konnect = await openKonnect();
  await konnect.addActor('ann');
  await konnect.createTeam('hub', { owner: 'ann' });
  konnect.push.localEndpoints = true;
  const sub = subscription('http://127.0.0.1:9/push/a');
  const handIssued = await konnect.openSession('ann', { team: 'hub' });
  await expect(konnect.registerWebPush(handIssued, sub)).rejects.toThrow('this session is no sign-in through an app');
  const ann = (await webSignIn(konnect, 'ann', 'hub')).access;
  await expect(konnect.registerWebPush(ann, { ...sub, keys: { ...sub.keys, auth: 'short' } })).rejects.toThrow('keys.auth');
  await expect(konnect.registerWebPush(ann, { ...sub, endpoint: 'https://evil.example/x' })).rejects.toThrow('endpoint is the subscription\'s endpoint');
  await konnect.registerWebPush(ann, sub);
  expect(await konnect.unregisterWebPush(ann, sub.endpoint)).toStrictEqual({ unregistered: true });
  expect(await konnect.unregisterWebPush(ann, sub.endpoint)).toStrictEqual({ unregistered: false });
});

test('konnect in a browser subscribes with konnect\'s own web sign-in, the session cookie it shares with konnect\'s pages; another app\'s sign-in does not', async () => {
  const konnect = await openKonnect();
  await konnect.addActor('ann');
  await konnect.createTeam('hub', { owner: 'ann' });
  konnect.push.localEndpoints = true;
  const sub = subscription('http://127.0.0.1:9/push/web');
  // A grant of konnect's own web client, konjir-web, as its sign-in page leaves one (web.controller.ts's callback).
  const web = (await webSignIn(konnect, 'ann', 'hub')).access;
  expect((await konnect.registerWebPush(web, sub)).subscription.endpoint).toBe(sub.endpoint);
  expect(await konnect.unregisterWebPush(web, sub.endpoint)).toStrictEqual({ unregistered: true });
  // Another app on the person's computer (a loopback redirect, as konnect's CLI's): not konnect's.
  const other = await otherAppSignIn(konnect, 'ann', 'hub');
  await expect(konnect.registerWebPush(other, sub)).rejects.toThrow('is for konnect\'s own app only');
});
