// konnect in a browser, as a person uses it (docs/plans/konnect-web.md): sign in through Kolab's
// page and come back to the address asked for, send and receive, make a team, a second tab, sign
// out. One Kolab for the file, so the tests run in order and each leaves the browser as it says.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { HANDOFF, KOLAB } from '../playwright.config';

const LOGIN_KEY = 'konnect.127.0.0.1_7432_mcp.login';
const PROTOCOL = '2026-07-28';
const SERVED = 'http://127.0.0.1:8081';

/** What the page complains of: a Content-Security-Policy refusal is an error on the console. */
function watch(page: Page): string[] {
  const said: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') said.push(m.text()); });
  page.on('pageerror', (e) => said.push(String(e)));
  page.on('response', (r) => { if (r.status() >= 400) said.push(`${r.status()} ${r.request().method()} ${r.url()} ${r.request().postData()?.slice(0, 160) ?? ''}`); });
  return said;
}

/**
 * From konnect's sign-in screen: to Kolab's pages, where the stub provider's person is Ann, saying
 * yes to each (continue as her, then her team) until Kolab sends the browser back.
 */
async function signIn(page: Page) {
  await page.getByTestId('sign-in-github').click();
  await page.waitForURL(`${KOLAB}/**`);
  for (let i = 0; i < 4 && page.url().startsWith(KOLAB); i++) {
    const before = page.url();
    await page.locator('button[name="decision"][value="allow"], button[type="submit"]').first().click();
    await page.waitForURL((u) => u.toString() !== before);
  }
}

/** Bo, by Kolab's own tool, as the phone app would send it. */
async function boSays(message: string) {
  const { url, sender } = await (await fetch(HANDOFF)).json() as { url: string; sender: { token: string } };
  const r = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${sender.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_send_channel_message' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_send_channel_message', arguments: { channel: 'general', message }, _meta: { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }),
  });
  expect(r.status).toBe(200);
  expect(await r.text()).not.toContain('"isError":true');
}

let context: BrowserContext;
let page: Page;
let said: string[];
test.beforeAll(async ({ browser }) => { context = await browser.newContext(); page = await context.newPage(); said = watch(page); });
test.afterAll(async () => { await context.close(); });
test.describe.configure({ mode: 'serial' });

test('the page is served under its policy, and a file of the build that is gone is missing, never the page', async ({ request }) => {
  // By address, not `localhost`: the server listens on 127.0.0.1 alone, and Node may try ::1 first.
  const index = await request.get(`${SERVED}/c/channel/general`);
  expect([index.status(), index.headers()['content-type'], index.headers()['cache-control']]).toEqual([200, 'text/html; charset=utf-8', 'no-cache']);
  const csp = index.headers()['content-security-policy']!;
  expect(csp).toContain("script-src 'self';");
  expect(csp).toContain(`connect-src 'self' ${KOLAB};`);
  expect(csp).not.toMatch(/script-src[^;]*unsafe/);
  expect((await request.get(`${SERVED}/_expo/static/js/web/entry-00000000000000000000000000000000.js`)).status()).toBe(404);
});

test('signing in from a conversation\'s address comes back to it, with the answer out of the address bar', async () => {
  await page.goto('/c/channel/general');
  await expect(page.getByTestId('sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('change-server')).toHaveCount(0); // one Kolab, in a browser
  await signIn(page);
  await page.waitForURL('**/c/channel/general');
  await expect(page.getByTestId('composer')).toBeVisible();
  expect(page.url()).toBe('http://localhost:8081/c/channel/general');
  // Nothing of the sign-in is left for this tab, and the sign-in itself is the browser's to keep.
  expect(await page.evaluate(() => [Object.keys(sessionStorage), Object.keys(localStorage).sort()])).toEqual([[], ['konnect.127.0.0.1_7432_mcp.client', LOGIN_KEY]]);
  // Back doesn't return to the code: the address it came in on was replaced in the tab's history.
  const heard = said.length;
  await page.goBack();
  expect(new URL(page.url()).origin).toBe(KOLAB); // Kolab's own page, the one before: no page of the app's with a code
  await page.goForward();
  said.length = heard; // Kolab refusing its own used-up page isn't the app's doing
  await expect(page.getByTestId('composer')).toBeVisible();
  expect(page.url()).toBe('http://localhost:8081/c/channel/general');
});

test('a reload stays signed in, on the same conversation', async () => {
  await page.reload();
  await expect(page.getByTestId('composer')).toBeVisible();
  await expect(page.getByText('@ann can you look at the composer next?')).toBeVisible();
});

test('a message sent shows, and one from someone else arrives without a reload', async () => {
  const mine = `from the browser ${Date.now()}`;
  await page.getByTestId('composer').fill(mine);
  await page.getByTestId('send').click();
  await expect(page.getByText(mine)).toBeVisible();
  await expect(page.getByText('Sending…')).toHaveCount(0);
  const theirs = `from bo ${Date.now()}`;
  await boSays(theirs);
  await expect(page.getByText(theirs)).toBeVisible({ timeout: 15_000 });
});

test('a message\'s menu is the page\'s own dialog, and Escape closes it', async () => {
  await page.locator('[data-testid^="msg-menu-"]').first().click();
  await expect(page.getByTestId('dialog')).toContainText('Reply');
  await expect(page.getByTestId('dialog')).toContainText('Copy');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dialog')).toHaveCount(0);
});

test('the back button of a screen opened by its address goes home, and the tab\'s title counts what is unread', async () => {
  await page.getByTestId('back').click();
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page).toHaveURL('http://localhost:8081/');
  await expect(page).toHaveTitle(/^\(\d+\) konnect$/);
});

test('making a team is the app\'s to do in a browser too, and switches to it', async () => {
  const name = `web-${Date.now().toString(36)}`;
  await page.getByTestId('team-switcher').click();
  await page.getByTestId('new-team').fill(name);
  await page.getByTestId('create-team').click();
  await expect(page.getByTestId('team-switcher')).toContainText(name, { timeout: 15_000 });
  // And back, by the same menu.
  await page.getByTestId('team-switcher').click();
  await page.getByTestId('team-hub').click();
  await expect(page.getByTestId('team-switcher')).toContainText('hub', { timeout: 15_000 });
});

test('a second tab is signed in already, and signing out in one signs out the other', async () => {
  const second = await context.newPage();
  const saidThere = watch(second);
  await second.goto('/you');
  await expect(second.getByTestId('account')).toBeVisible();
  await second.getByTestId('sign-out').click();
  await expect(second.getByTestId('sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('sign-in-screen')).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), LOGIN_KEY)).toBeNull();
  await expect(page).toHaveTitle('konnect'); // nothing counted once signed out
  expect(saidThere).toEqual([]);
  await second.close();
});

test('nothing the page did was refused by its policy', () => {
  expect(said.filter((s) => !s.includes('expo-notifications'))).toEqual([]);
});
