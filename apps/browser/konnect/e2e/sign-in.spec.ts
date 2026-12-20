// Signing in (docs/plans/konnect-pwa-self-hosting.md): the person's session is the server's
// HttpOnly cookie, on the one origin that serves konnect's app and /mcp, which the app calls with it.
// Against the sign-in server of playwright.config.ts: the stub identity in place of GitHub, access
// tokens of 3 s and grants of 12 s.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { SIGNIN_KONNECT as KONNECT } from './hosts.ts';

test.describe.configure({ mode: 'serial' });

/** Through konnect's own sign-in page (the stub signs ada-e2e in), from wherever the page started it. */
async function throughServer(page: Page) {
  await expect(page.getByRole('heading', { name: 'Sign in to konnect' })).toBeVisible();
  // A newcomer names the new team: no name is suggested, least of all their own login.
  const name = page.getByLabel(/^The new team's name/);
  if (await name.isVisible() && !(await name.inputValue())) await name.fill('ada-team');
  const title = page.getByLabel(/^The new team's title/);
  if (await title.isVisible()) await title.fill('Ada\'s team');
  await page.getByRole('button', { name: 'Allow' }).click();
}

/** From konnect's checks (`/dev`), which say who is signed in and call konnect on a click. */
async function signInFromKonnect(page: Page) {
  await page.goto(`${KONNECT}/dev`);
  await page.getByTestId('sign-in-link').click();
  await page.getByTestId('sign-in-button').click();
  await throughServer(page);
  await expect(page).toHaveURL(`${KONNECT}/dev`);
  await expect(page.getByTestId('who')).toHaveText(/^ada-e2e in /);
}

/** Every /mcp request konnect's page sends, with what it carried and konnect's answer. */
function mcpCalls(page: Page) {
  const seen: { origin?: string; authorization?: string; cookie: boolean; status: number; setCookie: boolean }[] = [];
  page.on('response', async (res) => {
    const req = res.request();
    if (!req.url().startsWith(`${KONNECT}/mcp`) || req.method() === 'OPTIONS') return;
    const h = await req.allHeaders();
    const set = (await res.headersArray()).some((x) => x.name.toLowerCase() === 'set-cookie' && x.value.startsWith('konjir_session='));
    seen.push({ origin: h.origin, authorization: h.authorization, cookie: /konjir_session=/.test(h.cookie ?? ''), status: res.status(), setCookie: set });
  });
  return seen;
}

const sessionCookie = async (context: BrowserContext) => (await context.cookies(KONNECT)).find((c) => c.name === 'konjir_session');

test('signing in from konnect: the app calls /mcp with the cookie; signing out ends the session', async ({ page, context }) => {
  const calls = mcpCalls(page);
  await signInFromKonnect(page);

  // The session is the server's cookie, out of script's reach; konnect keeps no token,
  // only whose cache to show (a name).
  const c = await sessionCookie(context);
  expect(c).toMatchObject({ domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Strict' });
  // (SvelteKit keeps its scroll positions and snapshots in sessionStorage, and nothing else is kept.)
  await expect.poll(() => page.evaluate(() => [{ ...localStorage }, Object.keys(sessionStorage).filter((k) => !k.startsWith('sveltekit:')), document.cookie]))
    .toStrictEqual([{ 'konnect.person': 'ada-e2e' }, [], '']);

  // A signed-in call to /mcp: the team's channels.
  await page.getByTestId('call').click();
  await expect(page.getByTestId('channels')).toHaveText('1 channel');
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) expect(call).toMatchObject({ origin: KONNECT, authorization: undefined, cookie: true, status: expect.any(Number) });
  expect(calls.filter((x) => x.status >= 400)).toStrictEqual([]);

  // Signing out ends the session.
  await page.goto(`${KONNECT}/dev`);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
  expect(await sessionCookie(context)).toBeUndefined();
  // And the token is ended at konnect, not only forgotten: the old cookie no longer opens /mcp.
  const r = await context.request.post(`${KONNECT}/mcp`, {
    headers: { origin: KONNECT, cookie: `konjir_session=${encodeURIComponent(c!.value)}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  expect(r.status()).toBe(401);
});

test('an access token that expires is refreshed by konnect as konnect calls, unseen', async ({ page, context }) => {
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

test('one call refused 401 while the sign-in is good (its token met as it expired, say) is asked once more, and konnect stays signed in', async ({ page }) => {
  await signInFromKonnect(page);
  // konnect refuses the next call once, as it does a call that reaches it as its access token expires.
  const posted: string[] = [];
  await page.route(`${KONNECT}/mcp`, (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posted.push(route.request().postData() ?? '');
    return posted.length === 1
      ? route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_token', error_description: 'expired' }) })
      : route.fallback();
  });
  await page.getByTestId('call').click();
  await expect(page.getByTestId('channels')).toHaveText('1 channel');
  // The refused call was asked again, the same call, and answered.
  expect(posted.length).toBeGreaterThan(1);
  expect(posted[1]).toBe(posted[0]);
  await expect(page.getByTestId('ended')).toBeHidden();
  await expect(page.getByTestId('who')).toHaveText(/^ada-e2e in /);
});

test('konnect that can\'t be asked as the app opens (a proxy\'s 502 while it restarts) is asked again, and the sign-in is kept, never taken for nobody', async ({ page }) => {
  await signInFromKonnect(page);
  let away = 2;
  await page.route(`${KONNECT}/api/session/present`, (route) => (away-- > 0 ? route.fulfill({ status: 502, body: '' }) : route.fallback()));
  await page.reload();
  // Asked again (2 s, then 4 s): signed in as before, never sent to sign in.
  await expect(page.getByTestId('who')).toHaveText(/^ada-e2e in /, { timeout: 15_000 });
  expect(away).toBeLessThan(0);
  await expect(page.getByTestId('ended')).toBeHidden();
});

test('a session whose grant expires signs konnect out at its next call', async ({ page }) => {
  await signInFromKonnect(page);
  await page.waitForTimeout(13_000); // past the 12 s grant, with no call to renew it
  await page.getByTestId('call').click();
  await expect(page.getByTestId('ended')).toBeVisible();
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
});

test('the cookie opens /mcp only for konnect\'s own pages (CSRF), and a sign-in goes back only to them', async ({ page, context }) => {
  await signInFromKonnect(page);
  const cookie = `konjir_session=${encodeURIComponent((await sessionCookie(context))!.value)}`;
  const call = (headers: Record<string, string>) => context.request.post(`${KONNECT}/mcp`, {
    headers: { cookie, accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...headers },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  // Another origin: the cookie isn't read, and the endpoint's own origin guard refuses it besides
  // (403); no origin at all: no session (401).
  const statuses = async (...hs: Record<string, string>[]) => Promise.all(hs.map(async (h) => (await call(h)).status()));
  expect(await statuses({ origin: KONNECT.replace('localhost', '127.0.0.1') }, { origin: 'https://evil.example' }, {})).toStrictEqual([403, 403, 401]);
  // A form's content type, from konnect's origin: no session either.
  expect((await call({ origin: KONNECT, 'content-type': 'text/plain' })).status()).toBe(401);
  // konnect's own call: the session.
  expect((await call({ origin: KONNECT })).status()).toBe(200);

  // No other origin is let read /mcp's answers.
  const pre = (origin: string) => context.request.fetch(`${KONNECT}/mcp`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
  expect((await pre('https://evil.example')).headers()['access-control-allow-origin']).toBeUndefined();

  // A sign-in comes back only to konnect's own pages.
  const start = (back: string) => context.request.get(`${KONNECT}/api/session/oauth/start?return=${encodeURIComponent(back)}`, { maxRedirects: 0 });
  expect((await start(`${KONNECT}/hub`)).status()).toBe(302);
  expect((await start('https://evil.example/')).status()).toBe(400);
  expect((await start(`${KONNECT.replace('localhost', '127.0.0.1')}/`)).status()).toBe(400);
});
