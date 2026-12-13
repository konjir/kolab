// Signing in (docs/plans/konnect-pwa-self-hosting.md, prototype item 8): the person's session is
// Kolab's HttpOnly cookie on Kolab's host; konnect, on another origin of the same site, calls
// Kolab's /mcp with it (credentials: 'include'), and Kolab's own pages call it from their own
// origin. One sign-in signs in to both; signing out of either signs out of both. Against the sign-in
// Kolab of playwright.config.ts: the stub identity in place of GitHub, access tokens of 3 s and
// grants of 12 s.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { SIGNIN_KOLAB as KOLAB, SIGNIN_KONNECT as KONNECT } from './hosts.ts';

test.describe.configure({ mode: 'serial' });

/** Through Kolab's own sign-in page (the stub signs ada-e2e in), from wherever the page started it. */
async function throughKolab(page: Page) {
  await expect(page.getByRole('heading', { name: 'Sign in to Kolab' })).toBeVisible();
  const title = page.getByLabel(/^The new kolab's title/);
  if (await title.isVisible()) await title.fill('Ada\'s kolab');
  await page.getByRole('button', { name: 'Allow' }).click();
}

/** From konnect's checks (`/dev`), which say who is signed in and call Kolab on a click. */
async function signInFromKonnect(page: Page) {
  await page.goto(`${KONNECT}/dev`);
  await page.getByTestId('sign-in-link').click();
  await page.getByTestId('sign-in-with-kolab').click();
  await throughKolab(page);
  await expect(page).toHaveURL(`${KONNECT}/dev`);
  await expect(page.getByTestId('who')).toHaveText(/^ada-e2e in /);
}

/** Every /mcp request konnect's page sends, with what it carried and Kolab's answer. */
function mcpCalls(page: Page) {
  const seen: { origin?: string; authorization?: string; cookie: boolean; status: number; setCookie: boolean }[] = [];
  page.on('response', async (res) => {
    const req = res.request();
    if (!req.url().startsWith(`${KOLAB}/mcp`) || req.method() === 'OPTIONS') return;
    const h = await req.allHeaders();
    const set = (await res.headersArray()).some((x) => x.name.toLowerCase() === 'set-cookie' && x.value.startsWith('konjir_session='));
    seen.push({ origin: h.origin, authorization: h.authorization, cookie: /konjir_session=/.test(h.cookie ?? ''), status: res.status(), setCookie: set });
  });
  return seen;
}

const sessionCookie = async (context: BrowserContext) => (await context.cookies(KOLAB)).find((c) => c.name === 'konjir_session');

test('signing in from konnect signs in to both apps; konnect calls /mcp with the cookie; signing out signs out of both', async ({ page, context }) => {
  const calls = mcpCalls(page);
  await signInFromKonnect(page);

  // The session is Kolab's cookie, on Kolab's host, out of script's reach; konnect keeps no token,
  // only whose cache to show (a name).
  const c = await sessionCookie(context);
  expect(c).toMatchObject({ domain: 'kolab.konjir.localhost', path: '/', httpOnly: true, sameSite: 'Strict' });
  // (SvelteKit keeps its scroll positions and snapshots in sessionStorage, and nothing else is kept.)
  await expect.poll(() => page.evaluate(() => [{ ...localStorage }, Object.keys(sessionStorage).filter((k) => !k.startsWith('sveltekit:')), document.cookie]))
    .toStrictEqual([{ 'konnect.person': 'ada-e2e' }, [], '']);

  // A signed-in call to Kolab's /mcp from konnect's origin: the team's channels.
  await page.getByTestId('call').click();
  await expect(page.getByTestId('channels')).toHaveText('1 channel');
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) expect(call).toMatchObject({ origin: KONNECT, authorization: undefined, cookie: true, status: expect.any(Number) });
  expect(calls.filter((x) => x.status >= 400)).toStrictEqual([]);

  // Kolab's own pages are signed in by the same sign-in.
  await page.goto(`${KOLAB}/`);
  await expect(page).toHaveURL(`${KOLAB}/`);
  await expect(page.getByTestId('who')).toHaveText(/^ada-e2e in /);

  // Signing out in konnect signs out of both.
  await page.goto(`${KONNECT}/dev`);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
  expect(await sessionCookie(context)).toBeUndefined();
  await page.goto(`${KOLAB}/`);
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
  // And the token is ended at Kolab, not only forgotten: the old cookie no longer opens /mcp.
  const r = await context.request.post(`${KOLAB}/mcp`, {
    headers: { origin: KONNECT, cookie: `konjir_session=${encodeURIComponent(c!.value)}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  expect(r.status()).toBe(401);
});

test('an access token that expires is refreshed by Kolab as konnect calls, unseen', async ({ page, context }) => {
  const calls = mcpCalls(page);
  await signInFromKonnect(page);
  const before = (await sessionCookie(context))!.value;
  await page.waitForTimeout(4_000); // past the 3 s access token
  await page.getByTestId('call').click();
  await expect(page.getByTestId('channels')).toHaveText('1 channel');
  await expect(page.getByTestId('who')).toHaveText(/^ada-e2e in /);
  expect(calls.some((x) => x.setCookie)).toBe(true);
  expect((await sessionCookie(context))!.value).not.toBe(before);
  expect(calls.filter((x) => x.status === 401)).toStrictEqual([]);
});

test('signing in on Kolab\'s own page signs konnect in; signing out there ends konnect\'s session too', async ({ page, context }) => {
  await page.goto(`${KOLAB}/`);
  await page.getByTestId('sign-in-link').click();
  await throughKolab(page);
  await expect(page).toHaveURL(`${KOLAB}/`);
  await expect(page.getByTestId('who')).toHaveText(/^ada-e2e in /);

  const konnect = await context.newPage();
  await konnect.goto(`${KONNECT}/dev`);
  await expect(konnect.getByTestId('who')).toHaveText(/^ada-e2e in /);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
  // konnect, still showing the person, finds the session ended at its next call.
  await konnect.getByTestId('call').click();
  await expect(konnect.getByTestId('ended')).toBeVisible();
  await expect(konnect.getByTestId('sign-in-link')).toBeVisible();
});

test('a session whose grant expires signs konnect out at its next call', async ({ page }) => {
  await signInFromKonnect(page);
  await page.waitForTimeout(13_000); // past the 12 s grant, with no call to renew it
  await page.getByTestId('call').click();
  await expect(page.getByTestId('ended')).toBeVisible();
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
});

test('the cookie opens /mcp only for konnect\'s and Kolab\'s own pages (CSRF), and a sign-in goes back only to them', async ({ page, context }) => {
  await signInFromKonnect(page);
  const cookie = `konjir_session=${encodeURIComponent((await sessionCookie(context))!.value)}`;
  const call = (headers: Record<string, string>) => context.request.post(`${KOLAB}/mcp`, {
    headers: { cookie, accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...headers },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  // Another host of the same site (which SameSite doesn't stop) and another site: the cookie isn't
  // read, and the endpoint's own origin guard refuses them besides (403); no origin at all: no session (401).
  const statuses = async (...hs: Record<string, string>[]) => Promise.all(hs.map(async (h) => (await call(h)).status()));
  expect(await statuses({ origin: KONNECT.replace('konnect.', 'evil.') }, { origin: 'https://evil.example' }, {})).toStrictEqual([403, 403, 401]);
  // A form's content type, from konnect's origin: no session either.
  expect((await call({ origin: KONNECT, 'content-type': 'text/plain' })).status()).toBe(401);
  // konnect's own call: the session.
  expect((await call({ origin: KONNECT })).status()).toBe(200);

  // Only konnect's origin is let read /mcp's answers with credentials.
  const pre = (origin: string) => context.request.fetch(`${KOLAB}/mcp`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
  expect((await pre(KONNECT)).headers()).toMatchObject({ 'access-control-allow-origin': KONNECT, 'access-control-allow-credentials': 'true' });
  expect((await pre(KONNECT.replace('konnect.', 'evil.'))).headers()['access-control-allow-origin']).toBeUndefined();

  // A sign-in comes back only to konnect's pages or Kolab's own.
  const start = (back: string) => context.request.get(`${KOLAB}/api/session/oauth/start?return=${encodeURIComponent(back)}`, { maxRedirects: 0 });
  expect((await start(`${KONNECT}/hub`)).status()).toBe(302);
  expect((await start('https://evil.example/')).status()).toBe(400);
  expect((await start(`${KONNECT.replace('konnect.', 'evil.')}/`)).status()).toBe(400);
});
