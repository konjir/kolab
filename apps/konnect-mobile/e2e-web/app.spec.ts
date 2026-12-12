// konnect in a browser, as a person uses it (docs/plans/konnect-web.md): sign in through Kolab's
// page and come back to the address asked for, send and receive, make a team, follow links that name
// a team (docs/plans/konnect-links-search-layers.md, part 1), a second tab, sign out. One Kolab for
// the file, so the tests run in order and each leaves the browser as it says.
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

/** Bo, by Kolab's own tool, as the phone app would send it; the message's id. */
async function boSays(message: string): Promise<string> {
  const { url, sender } = await (await fetch(HANDOFF)).json() as { url: string; sender: { token: string } };
  const r = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${sender.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_send_channel_message' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_send_channel_message', arguments: { channel: 'general', message }, _meta: { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }),
  });
  expect(r.status).toBe(200);
  const said = await r.text();
  expect(said).not.toContain('"isError":true');
  return /\\?"id\\?":\\?"([0-9A-Z]{26})/.exec(said)?.[1] ?? '';
}

/** The team made in a test below, for the tests after it. */
let made = '';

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

test('signing in from a conversation\'s address comes back to it, in the team, with the answer out of the address bar', async () => {
  // An address from before addresses named a team: it opens in the team the sign-in is in.
  await page.goto('/c/channel/general');
  await expect(page.getByTestId('sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('change-server')).toHaveCount(0); // one Kolab, in a browser
  await signIn(page);
  await page.waitForURL('**/hub/c/channel/general');
  await expect(page.getByTestId('composer')).toBeVisible();
  expect(page.url()).toBe('http://localhost:8081/hub/c/channel/general');
  // Nothing of the sign-in is left for this tab, and the sign-in itself is the browser's to keep.
  expect(await page.evaluate(() => [Object.keys(sessionStorage), Object.keys(localStorage).sort()])).toEqual([[], ['konnect.127.0.0.1_7432_mcp.client', LOGIN_KEY]]);
  // Back doesn't return to the code: the address it came in on was replaced in the tab's history.
  const heard = said.length;
  await page.goBack();
  expect(new URL(page.url()).origin).toBe(KOLAB); // Kolab's own page, the one before: no page of the app's with a code
  await page.goForward();
  said.length = heard; // Kolab refusing its own used-up page isn't the app's doing
  await expect(page.getByTestId('composer')).toBeVisible();
  expect(page.url()).toBe('http://localhost:8081/hub/c/channel/general');
});

test('a reload stays signed in, on the same conversation, at the same address', async () => {
  await page.reload();
  await expect(page.getByTestId('composer')).toBeVisible();
  expect(page.url()).toBe('http://localhost:8081/hub/c/channel/general');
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
  await expect(page).toHaveURL('http://localhost:8081/hub');
  await expect(page).toHaveTitle(/^\(\d+\) konnect$/);
});

test('making a team is the app\'s to do in a browser too, and switches to it, at its address', async () => {
  made = `web-${Date.now().toString(36)}`;
  await page.getByTestId('team-switcher').click();
  await page.getByTestId('new-team').fill(made);
  await page.getByTestId('create-team').click();
  await expect(page.getByTestId('team-switcher')).toContainText(made, { timeout: 15_000 });
  await expect(page).toHaveURL(`http://localhost:8081/${made}`);
  // And back, by the same menu, which changes the address too.
  await page.getByTestId('team-switcher').click();
  await page.getByTestId('team-hub').click();
  await expect(page.getByTestId('team-switcher')).toContainText('hub', { timeout: 15_000 });
  await expect(page).toHaveURL('http://localhost:8081/hub');
});

test('a link to another team\'s channel switches teams and lands there; a reload keeps the address', async () => {
  await page.goto(`/${made}/c/channel/general`);
  await expect(page.getByTestId('composer')).toBeVisible({ timeout: 15_000 });
  expect(page.url()).toBe(`http://localhost:8081/${made}/c/channel/general`);
  expect(JSON.parse((await page.evaluate((k) => localStorage.getItem(k), LOGIN_KEY))!)).toMatchObject({ team: made });
  await page.reload();
  await expect(page.getByTestId('composer')).toBeVisible();
  expect(page.url()).toBe(`http://localhost:8081/${made}/c/channel/general`);
  // A team the person isn't in: said so, with the way back to theirs.
  await page.goto('/nobodys-team/c/channel/general');
  await expect(page.getByText('You\'re not in nobodys-team')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('go-current').click();
  await expect(page).toHaveURL(`http://localhost:8081/${made}`);
  // Back to hub, by its address.
  await page.goto('/hub');
  await expect(page.getByTestId('team-switcher')).toContainText('hub', { timeout: 15_000 });
});

test('a link with ?message= opens the conversation at that message, marked', async () => {
  const id = await boSays(`the one to link to ${Date.now()}`);
  expect(id).toMatch(/^[0-9A-Z]{26}$/);
  for (let i = 1; i <= 40; i++) await boSays(`after it ${i}`);
  await page.goto(`/hub/c/channel/general?message=${id}`);
  const marked = page.getByTestId(`msg-${id}`);
  await expect(marked).toBeVisible({ timeout: 15_000 });
  await expect(marked).toHaveAttribute('aria-current', 'true');
  await expect(marked).toBeInViewport();
  await expect(page.getByText('after it 40', { exact: true })).not.toBeInViewport();
  // Scrolled down to the newest, the newer pages read on the way: what someone says next shows
  // at the bottom, not below it.
  await page.getByTestId('messages').hover();
  for (let i = 0; i < 20 && await page.getByTestId('jump-newest').count(); i++) { await page.mouse.wheel(0, 2000); await page.waitForTimeout(300); }
  await expect(page.getByTestId('jump-newest')).toHaveCount(0);
  await page.mouse.wheel(0, 4000);
  await expect(page.getByText('after it 40', { exact: true })).toBeInViewport();
  const fresh = `said just now ${Date.now()}`;
  await boSays(fresh);
  await expect(page.getByText(fresh)).toBeInViewport({ timeout: 15_000 });
});

test('a search from Home finds a message, kept in the address, and its result opens the conversation at it, marked', async () => {
  const word = `zephyr${Date.now().toString(36)}`;
  const id = await boSays(`the ${word} rollout is done`);
  for (let i = 1; i <= 40; i++) await boSays(`chatter after it ${i}`);
  await page.goto('/hub');
  await page.getByTestId('jump').fill(word);
  await expect(page.getByTestId('search-messages')).toContainText(`Search messages for “${word}”`);
  await page.getByTestId('jump').press('Enter');
  await expect(page).toHaveURL(`http://localhost:8081/hub/search?q=${word}`);
  const result = page.getByTestId(`result-${id}`);
  await expect(result).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('#general', { exact: true })).toBeVisible();
  // The words it matched in bold, the rest not.
  const weight = (text: string) => page.getByTestId(`excerpt-${id}`).getByText(text, { exact: true }).evaluate((e) => getComputedStyle(e).fontWeight);
  expect(await weight(word)).toBe('700');
  await expect(page.getByTestId(`excerpt-${id}`)).toHaveText(`the ${word} rollout is done`);
  // Typing on the screen searches again once it rests, and puts the query in the address.
  await page.getByTestId('search-field').fill(`${word} rollout`);
  await expect(page).toHaveURL(new RegExp(`/hub/search\\?q=${word}(%20|\\+)rollout$`));
  await expect(result).toBeVisible();
  // A reload is the same search.
  await page.reload();
  await expect(page.getByTestId(`result-${id}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('search-field')).toHaveValue(`${word} rollout`);
  // A word nothing has: said so.
  await page.getByTestId('search-field').fill(`${word}x`);
  await expect(page.getByTestId('search-empty')).toHaveText(`Nothing found for “${word}x”.`);
  // A query with no word to find: the server's words.
  await page.getByTestId('search-field').fill(`-${word}`);
  await page.getByTestId('search-field').press('Enter');
  await expect(page.getByText('only leaves words out')).toBeVisible();
  // Back to the one found, and into its conversation, at it.
  await page.getByTestId('search-field').fill(word);
  await page.getByTestId(`result-${id}`).click();
  await page.waitForURL(`**/hub/c/channel/general?message=${id}`);
  const marked = page.getByTestId(`msg-${id}`);
  await expect(marked).toBeVisible({ timeout: 15_000 });
  await expect(marked).toHaveAttribute('aria-current', 'true');
  await expect(marked).toBeInViewport();
  await expect(page.getByText('chatter after it 40', { exact: true })).toHaveCount(0); // read around it, not from the newest
  await page.getByTestId('jump-newest').click();
  await expect(page.getByText('chatter after it 40', { exact: true })).toBeVisible({ timeout: 15_000 });
});

test('a tab whose team the sign-in left says so, and switches back, or by the team menu', async () => {
  await page.goto('/hub/c/channel/general');
  await expect(page.getByTestId('composer')).toBeVisible();
  const other = await context.newPage();
  const saidThere = watch(other);
  await other.goto(`/${made}`);
  await expect(other.getByTestId('team-switcher')).toContainText(made, { timeout: 15_000 });
  // One sign-in serves both tabs: this one, still at hub's address, shows none of made's.
  await expect(page.getByText(`This tab is in hub; you switched to ${made}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('composer')).toHaveCount(0);
  await page.getByTestId('switch-back').click();
  await expect(page.getByTestId('composer')).toBeVisible({ timeout: 15_000 });
  await expect(other.getByText(`This tab is in ${made}; you switched to hub`)).toBeVisible({ timeout: 15_000 });
  // That tab's own team, chosen in its team menu (the desk's sidebar, beside the notice), moves the
  // sign-in back to it too.
  await other.setViewportSize({ width: 1200, height: 900 });
  await other.getByTestId('team-switcher').click();
  await other.getByTestId(`team-${made}`).click();
  await expect(other.getByText(`This tab is in ${made}`)).toHaveCount(0, { timeout: 15_000 });
  await expect(other.getByTestId('team-switcher')).toContainText(made, { timeout: 15_000 });
  await expect(page.getByText(`This tab is in hub; you switched to ${made}`)).toBeVisible({ timeout: 15_000 });
  // And back to hub, where the next sign-in (desk.spec.ts) begins.
  await page.getByTestId('switch-back').click();
  await expect(page.getByTestId('composer')).toBeVisible({ timeout: 15_000 });
  expect(saidThere).toEqual([]);
  await other.close();
});

test('instructions and a note for one team alone show in that team, marked, and in no other (part 3\'s layers)', async () => {
  const words = `In hub alone, ${Date.now().toString(36)}.`;
  const note = `hub-${Date.now().toString(36)}`;
  await page.goto('/hub/instructions');
  await expect(page.getByTestId('team-instructions-text')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Added for hub alone, read after every team\'s: where the two disagree, these win.')).toBeVisible();
  await page.getByTestId('team-instructions-text').fill(words);
  await page.getByTestId('team-instructions-save').click();
  await expect(page.getByTestId('team-instructions-save')).toHaveText('Saved', { timeout: 15_000 });
  // A note of the person's own memory, for hub alone.
  await page.getByTestId('new-note').fill(note);
  await page.getByTestId('new-note-layer-team').click();
  await page.getByTestId('new-note-add').click();
  await expect(page).toHaveURL(new RegExp(`/hub/note\\?.*layer=team`));
  await page.getByTestId('note-summary').fill('Only for hub');
  await page.getByTestId('note-text').fill('Kept in hub alone.');
  await page.getByTestId('note-save').click();
  await expect(page.getByText('A note in your memory, for hub only.')).toBeVisible({ timeout: 15_000 });
  // Read again from Kolab, it is there, and marked as hub's.
  await page.goto('/hub/instructions');
  await expect(page.getByTestId('team-instructions-text')).toHaveValue(words, { timeout: 15_000 });
  await expect(page.getByTestId(`note-${note}`)).toContainText('hub only: Only for hub');
  // Another team of the person's sees neither: its own layer is empty.
  await page.goto(`/${made}/instructions`);
  await expect(page.getByTestId('team-instructions-text')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(`Added for ${made} alone, read after every team's: where the two disagree, these win.`)).toBeVisible();
  await expect(page.getByTestId('team-instructions-text')).toHaveValue('');
  await expect(page.getByTestId(`note-${note}`)).toHaveCount(0);
  // And back to hub, where the tests after begin.
  await page.goto('/hub');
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
