// Prototype item 7: web push from a local konnect (apps/server/scripts/konnect-local.ts) to konnect, signed in
// with konnect's session cookie (prototype item 8), which is konnect's own sign-in in a browser.
// - Through the real push service: Google Chrome (installed, channel 'chrome', headed, with a profile of its
//   own, since Chrome has no push in incognito, which a Playwright context is) subscribes at FCM;
//   Bo messages Ann; konnect encrypts and signs the push and posts it to FCM; Chrome's worker shows it,
//   and tapping it opens the conversation at the message.
// - Through a mock push service on this machine, in Playwright's own Chromium (which has no FCM): a
//   subscription the test makes itself, whose private key decrypts what konnect posts; the decrypted
//   push delivered to konnect's worker over CDP; and a 410 that has konnect forget the subscription.
import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { decryptPush, verifyVapid } from './web-push-check.ts';
import { KONNECT, MCP_FROM_NODE, seeded, sessionToken, signIn } from './hosts.ts';

// Chromium itself (new headless) for the page fixtures, not the headless shell, which crashes on a push delivered over CDP.
test.use({ channel: 'chromium' });

/** Bo's hand-issued session: he only sends. */
const bo = () => seeded().tokens.bo!;

const PROTOCOL = '2026-07-28';
/** One tools/call to konnect's /mcp, as `token`'s session: its structuredContent, or the refusal's words. */
async function call<T>(token: string, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(MCP_FROM_NODE, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': name },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }),
  });
  const { result } = await r.json() as { result: { isError?: boolean; structuredContent?: T; content?: { text?: string }[] } };
  if (result.isError) throw new Error(result.content?.map((c) => c.text).join(' '));
  return result.structuredContent as T;
}

/**
 * Ann signed in to konnect (konnect's sign-in, the stub identity for GitHub), on `at` (its
 * Notifications screen), its worker ready; her session's token, for the test's own calls.
 */
async function annSignedIn(page: Page, at = '/hub/notifications'): Promise<string> {
  await signIn(page, at);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  return sessionToken(page);
}

/**
 * Ann's page on konnect's checks (/dev), which hold no live stream: the person looks elsewhere. konnect pushes
 * a browser even while konnect is open in the team (Lee, 2026-12-12), and the worker leaves out only
 * a push for the conversation in front; this keeps these tests about the push alone.
 */
async function annLooksAway(page: Page) {
  await page.goto(`${KONNECT}/dev`);
  await expect(page.getByTestId('who')).toHaveText('ann in hub');
}

const CHROME = ['/Applications/Google Chrome.app', `${process.env.HOME}/Applications/Google Chrome.app`].some(existsSync);

test('Chrome: konnect subscribes at FCM, konnect pushes Bo\'s message through it, the worker shows it, and a tap opens the conversation at the message', async () => {
  test.skip(!CHROME || process.env.KONJIR_E2E_NO_FCM === '1', 'needs Google Chrome, and fcm.googleapis.com reachable');
  test.setTimeout(90_000);
  const profile = mkdtempSync(join(tmpdir(), 'konnect-push-'));
  let ctx: BrowserContext | undefined;
  try {
    // Headed: headless Chrome subscribes at FCM, but FCM answers its first push 410 (its GCM connection isn't kept).
    ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: false });
    await ctx.grantPermissions(['notifications'], { origin: KONNECT });
    const page = ctx.pages()[0] ?? await ctx.newPage();
    const ann = await annSignedIn(page);
    await page.getByRole('button', { name: 'Turn on push' }).click();
    await expect(page.getByTestId('push-state')).toHaveText('Push is on for this browser.', { timeout: 30_000 }); // FCM's subscribe is a round trip to Google
    const endpoint = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.endpoint);
    expect(endpoint).toMatch(/^https:\/\/fcm\.googleapis\.com\/fcm\/send\//);

    // Ann looks elsewhere; Bo writes to her.
    await annLooksAway(page);
    const { sent } = await call<{ sent: { id: string } }>(bo(), 'konjir_send_message', { to: 'ann', message: 'The deploy is green.' });
    const shown = await expect.poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, href: (n.data as { href: string }).href }))), { timeout: 45_000 }).toHaveLength(1).then(() =>
      page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, href: (n.data as { href: string }).href }))));
    expect(shown).toStrictEqual([{ title: 'bo', body: 'The deploy is green.', tag: sent.id, href: `/hub/c/dm/bo?message=${sent.id}` }]);

    // A tap (the worker's own handler, asked through its test seam: no browser automation clicks a system notification).
    await page.evaluate((tag) => navigator.serviceWorker.controller!.postMessage({ type: 'tap-notification', tag }), sent.id);
    await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/bo?message=${sent.id}`);
    await expect(page.getByRole('heading', { name: 'bo', exact: true })).toBeVisible();
    expect(await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).length)).toBe(0);

    // Turned off: konnect forgets the subscription, and the browser drops it.
    await page.goto(`${KONNECT}/hub/notifications`);
    await page.getByRole('button', { name: 'Turn off push' }).click();
    await expect(page.getByRole('button', { name: 'Turn on push' })).toBeVisible();
    expect(await call(ann, 'konjir_unregister_web_push', { endpoint })).toStrictEqual({ unregistered: false });
  } finally {
    await ctx?.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

/** A push service on this machine: what it is posted, and what it answers next. */
async function mockPushService() {
  const got: { path: string; headers: IncomingMessage['headers']; body: Buffer }[] = [];
  let answer = 201;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => { got.push({ path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(answer).end(); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, got, answer: (n: number) => { answer = n; }, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('a mock push service: konnect posts it Bo\'s message encrypted to the subscription and VAPID-signed; konnect\'s worker shows it; a 410 has konnect forget the subscription', async ({ page, context }) => {
  const service = await mockPushService();
  try {
    // Ann signs in to konnect, and is on its teams list; her sign-in registers the subscription (the test's, standing in for the browser's).
    await context.grantPermissions(['notifications'], { origin: KONNECT });
    const annMock = await annSignedIn(page, '/');
    // A subscription as a browser makes one: its own P-256 key pair and auth secret.
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const sub = { endpoint: `${service.origin}/push/ann`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
    const { public_key: vapid } = await call<{ public_key: string }>(annMock, 'konjir_get_web_push_key');
    await call(annMock, 'konjir_register_web_push', sub);

    const { sent } = await call<{ sent: { id: string } }>(bo(), 'konjir_send_message', { to: 'ann', message: 'Lunch at noon?' });
    await expect.poll(() => service.got.length, { timeout: 15_000 }).toBe(1);
    const [push] = service.got;
    expect([push.path, push.headers['content-encoding'], push.headers.urgency]).toStrictEqual(['/push/ann', 'aes128gcm', 'high']);
    expect(verifyVapid(String(push.headers.authorization), vapid)).toMatchObject({ aud: service.origin });
    const payload = decryptPush(push.body, { ...sub.keys, privateKey: ecdh.getPrivateKey() }).toString();
    expect(JSON.parse(payload)).toMatchObject({ title: 'bo', body: 'Lunch at noon?', data: { team: 'hub', kind: 'dm', with: 'bo', message_id: sent.id } });

    // What the push service would deliver, delivered to konnect's worker in this Chromium over CDP.
    await page.goto(`${KONNECT}/hub/notifications`);
    const cdp = await context.newCDPSession(page);
    const registration = new Promise<string>((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
      const r = e.registrations.find((x) => x.scopeURL === `${KONNECT}/` && !x.isDeleted);
      if (r) resolve(r.registrationId);
    }));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: KONNECT, registrationId: await registration, data: payload });
    await expect.poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, (n.data as { href: string }).href]))).toStrictEqual([['bo', 'Lunch at noon?', `/hub/c/dm/bo?message=${sent.id}`]]);
    await page.evaluate((tag) => navigator.serviceWorker.controller!.postMessage({ type: 'tap-notification', tag }), sent.id);
    await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/bo?message=${sent.id}`);

    // The push service says the subscription is gone: konnect forgets it, and posts it nothing more.
    await annLooksAway(page);
    service.answer(410);
    await call(bo(), 'konjir_send_message', { to: 'ann', message: 'Are you there?' });
    await expect.poll(() => service.got.length, { timeout: 15_000 }).toBe(2);
    await expect.poll(() => call(annMock, 'konjir_unregister_web_push', { endpoint: sub.endpoint })).toStrictEqual({ unregistered: false });
    await call(bo(), 'konjir_send_message', { to: 'ann', message: 'Hello?' });
    await page.waitForTimeout(2_000);
    expect(service.got).toHaveLength(2);
  } finally {
    await service.close();
  }
});

/** Delivers `payload` to konnect's worker, as the push service would, over CDP. */
async function deliver(page: Page, context: BrowserContext, payload: string) {
  const cdp = await context.newCDPSession(page);
  const registration = new Promise<string>((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
    const r = e.registrations.find((x) => x.scopeURL === `${KONNECT}/` && !x.isDeleted);
    if (r) resolve(r.registrationId);
  }));
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: KONNECT, registrationId: await registration, data: payload });
  await cdp.detach();
}

const shownNow = (page: Page) => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body]));

test('konnect open (Lee, 2026-12-12): konnect pushes Ann\'s browser while she is in the team; the worker shows nothing for the conversation in front, and shows another; the badge clears on opening and drops with her unread', async ({ page, context }) => {
  const service = await mockPushService();
  try {
    // The page's badge calls, recorded (a browser with no Badging API gets them too).
    await context.addInitScript(() => {
      const calls: (number | null)[] = [];
      (window as unknown as { badges: typeof calls }).badges = calls;
      Object.defineProperty(Navigator.prototype, 'setAppBadge', { configurable: true, value: async (n?: number) => { calls.push(n ?? 0); } });
      Object.defineProperty(Navigator.prototype, 'clearAppBadge', { configurable: true, value: async () => { calls.push(null); } });
    });
    const badges = () => page.evaluate(() => (window as unknown as { badges: (number | null)[] }).badges);
    await context.grantPermissions(['notifications'], { origin: KONNECT });
    const ann = await annSignedIn(page, '/hub/c/dm/bo');
    // Opening konnect cleared the badge.
    expect(await badges()).toContain(null);
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const sub = { endpoint: `${service.origin}/push/ann-open`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
    await call(ann, 'konjir_register_web_push', sub);
    const read = (body: Buffer) => decryptPush(body, { ...sub.keys, privateKey: ecdh.getPrivateKey() }).toString();

    // Ann is on her conversation with Bo, its live stream open; Bo writes: konnect pushes her browser all the same.
    await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
    const { sent } = await call<{ sent: { id: string } }>(bo(), 'konjir_send_message', { to: 'ann', message: 'Seen it?' });
    await expect.poll(() => service.got.length, { timeout: 15_000 }).toBe(1);
    const fromBo = read(service.got[0].body);
    expect(JSON.parse(fromBo)).toMatchObject({ title: 'bo', data: { team: 'hub', kind: 'dm', with: 'bo', message_id: sent.id } });
    expect(await page.evaluate(() => [document.visibilityState, document.hasFocus()])).toStrictEqual(['visible', true]);
    // In front, on that conversation: the worker shows nothing.
    await deliver(page, context, fromBo);
    await page.waitForTimeout(1_500);
    expect(await shownNow(page)).toStrictEqual([]);

    // Cy writes: another conversation, so it shows, while Ann stays on Bo's.
    const cy = seeded().tokens.cy!;
    const { sent: lunch } = await call<{ sent: { id: string } }>(cy, 'konjir_send_message', { to: 'ann', message: 'Lunch?' });
    await expect.poll(() => service.got.length, { timeout: 15_000 }).toBe(2);
    await deliver(page, context, read(service.got[1].body));
    await expect.poll(() => shownNow(page)).toStrictEqual([['cy', 'Lunch?']]);

    // Bo's, in front at its newest, konnect read; Ann reads Cy's from elsewhere (her other sessions
    // hear it): her unread drops, and so does the badge.
    const badgeNow = async () => (await call<{ teams: { badge: number }[] }>(ann, 'konjir_list_my_teams')).teams.reduce((n, t) => n + t.badge, 0);
    const before = await badgeNow();
    await call(ann, 'konjir_mark_messages_read', { with: 'cy', up_to: lunch.id });
    const after = await badgeNow();
    expect(after).toBeLessThan(before);
    await expect.poll(async () => (await badges()).at(-1)).toBe(after || null);
  } finally {
    await service.close();
  }
});
