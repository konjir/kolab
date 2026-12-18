/**
 * Pins in konnect's app (docs/plans/konnect-pins.md), against the local server
 * (apps/server/scripts/konnect-local.ts): Ann pins a message from its actions, with a label, and
 * the strip shows it at once on another of her pages, and a pin Bo makes shows on hers, live. The
 * strip's text jumps to the message; its × hides it until something new is pinned. The panel
 * unpins; `p` pins a focused message; on a phone, the long-press sheet pins and unpins, and the
 * panel is a sheet over the screen.
 */
import { expect, test, devices, type BrowserContext, type Page } from '@playwright/test';
import { call, konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

/** The tests' own channel, so their pins and messages leave #general as other tests expect it. */
const ROOM = '/hub/c/channel/pins';
const RUN = Math.random().toString(36).slice(2, 7);
const boClient = async () => teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.bo!));
/** Bo says `text` in #pins: its id. */
const say = async (text: string) => (await konnectApi(await boClient()).sendChannelMessage('pins', text)).sent.id;
const pinAsBo = async (message: string, label?: string) => call(await boClient(), 'konjir_pin_message', { message, ...(label ? { label } : {}) });
const unpinAsBo = async (message: string) => call(await boClient(), 'konjir_unpin_message', { message }).catch(() => undefined);

let ann: BrowserContext;
let phone: BrowserContext;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  await konnectApi(await boClient()).makeChannel('pins').catch(() => undefined);
  ann = await browser.newContext();
  const first = await ann.newPage();
  await signIn(first, ROOM);
  // Live before the tests start: after the suite's other sign-ins, the server may take a while to let this one listen.
  await expect(first.getByTestId('shell')).toHaveAttribute('data-live', 'true', { timeout: 75_000 });
  // Closed, so its live stream leaves room for the tests' pages (a browser holds six connections to a host).
  await first.close();
});
test.afterAll(async () => { await ann.close(); await phone?.close(); });
const opened: Page[] = [];
/** Each test starts with nothing pinned in #pins, whatever the one before left. */
async function unpinAll() {
  const c = await boClient();
  const { pins } = await call<{ pins: { message_id: string }[] }>(c, 'konjir_list_pins', { to: '#pins' });
  for (const p of pins) await unpinAsBo(p.message_id);
}
test.beforeEach(unpinAll);
test.afterEach(async () => { await Promise.all(opened.splice(0).map((p) => p.close())); });
async function open(path: string, context = ann) {
  const page = await context.newPage();
  opened.push(page);
  await page.goto(`${KONNECT}${path}`);
  await expect(page.getByTestId('shell')).toBeVisible();
  // Its live stream open, so what changes after this shows on it.
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true', { timeout: 20_000 });
  return page;
}
const messageWith = (page: Page, text: string) => page.getByTestId('message').filter({ hasText: text });

test('pinned from a message\'s actions with a label: the strip shows it at once on another page, and Bo\'s pin on hers; the strip jumps to it', async () => {
  const first = `Deploy with make ship ${RUN}`;
  const id = await say(first);
  const page = await open(ROOM);
  const other = await open(ROOM);
  await expect(page.getByTestId('pinned-strip')).toBeHidden();

  const row = messageWith(page, first);
  await row.hover();
  await row.getByTestId('pin-toggle').click();
  const editor = page.getByTestId('pin-editor');
  await expect(editor).toBeVisible();
  // A label and Pin: a pin has no end date.
  await expect(editor.getByTestId('pin-label')).toBeFocused();
  await expect(editor.getByRole('radio')).toHaveCount(0);
  await expect(editor.locator('fieldset, input[type="date"]')).toHaveCount(0);
  await expect(editor.getByTestId('pin-save')).toHaveText('Pin');
  await editor.getByTestId('pin-label').fill(`Deploy runbook ${RUN}`);
  await editor.getByTestId('pin-label').press('Enter');
  await expect(editor).toBeHidden();
  await expect(page.getByTestId('pinned-newest')).toHaveText(`Deploy runbook ${RUN}`);
  await expect(row.getByTestId('pin-marker')).toBeVisible();
  // Live, on another page: the strip and the marker.
  await expect(other.getByTestId('pinned-newest')).toHaveText(`Deploy runbook ${RUN}`);
  await expect(messageWith(other, first).getByTestId('pin-marker')).toHaveAttribute('title', `Pinned by ann: Deploy runbook ${RUN}`);

  // Bo pins another: it shows at once, the newest, with the count of the others.
  const second = `main is red ${RUN}`;
  const id2 = await say(second);
  await pinAsBo(id2);
  await expect(other.getByTestId('pinned-newest')).toHaveText(second);
  await expect(other.getByTestId('pinned-more')).toHaveText('+1 more');

  // The pin's text jumps to its message, marked.
  await other.getByTestId('pinned-newest').click();
  await expect(other).toHaveURL(new RegExp(`\\?message=${id2}$`));
  await expect(other.locator(`[data-testid="message"][data-id="${id2}"]`)).toHaveClass(/marked/);
  await unpinAsBo(id2);
  await unpinAsBo(id);
});

test('the panel lists the pins newest first and unpins; × hides the strip until something new is pinned', async () => {
  const a = `Standing context A ${RUN}`;
  const b = `Standing context B ${RUN}`;
  const ia = await say(a);
  const ib = await say(b);
  await pinAsBo(ia, `Context A ${RUN}`);
  await pinAsBo(ib);
  const page = await open(ROOM);
  await expect(page.getByTestId('pinned-strip')).toHaveAttribute('data-count', '2');

  await page.getByTestId('pinned-more').click();
  await expect(page).toHaveURL(/[?&]pins=%23pins/);
  const panel = page.getByTestId('pins-panel');
  await expect(panel.getByTestId('pin')).toHaveCount(2);
  await expect(panel.getByTestId('pin').first()).toContainText(b);
  await expect(panel.getByTestId('pin').nth(1)).toContainText(`Context A ${RUN}`);
  await expect(panel.getByTestId('pin').nth(1)).toContainText('Pinned by bo');
  await panel.locator(`[data-message="${ib}"]`).getByTestId('pin-unpin').click();
  await expect(panel.getByTestId('pin')).toHaveCount(1);
  await expect(page.getByTestId('pinned-newest')).toHaveText(`Context A ${RUN}`);
  // Escape closes it.
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  // Hidden: it stays hidden on another page, and when a pin is unpinned.
  await page.getByTestId('pinned-hide').click();
  await expect(page.getByTestId('pinned-strip')).toBeHidden();
  const again = await open(ROOM);
  await expect(again.getByTestId('message').first()).toBeVisible();
  await expect(again.getByTestId('pinned-strip')).toBeHidden();
  // Something new pinned: back.
  const c = `Something new ${RUN}`;
  const ic = await say(c);
  await pinAsBo(ic);
  await expect(again.getByTestId('pinned-newest')).toHaveText(c);
  await expect(page.getByTestId('pinned-newest')).toHaveText(c);
  await unpinAsBo(ia);
  await unpinAsBo(ic);
});

test('p on a focused message pins it (Enter in the popover) and unpins it', async () => {
  const text = `Pinned from the keyboard ${RUN}`;
  await say(text);
  const page = await open(ROOM);
  const row = messageWith(page, text);
  await row.locator('.msg').focus();
  await page.keyboard.press('p');
  await expect(page.getByTestId('pin-editor')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('pin-editor')).toBeHidden();
  await expect(row.getByTestId('pin-marker')).toBeVisible();
  await expect(page.getByTestId('pinned-newest')).toHaveText(text);
  await row.locator('.msg').focus();
  await page.keyboard.press('p');
  await expect(row.getByTestId('pin-marker')).toBeHidden();
  await expect(page.getByTestId('pinned-strip')).toBeHidden();
});

test('on a phone, the long-press sheet pins and unpins, and the panel is a sheet over the screen', async ({ browser }) => {
  // Ann's session, on a phone: no second sign-in (the server limits how many it takes a minute, across the whole suite).
  phone = await browser.newContext({ ...devices['Pixel 7'], storageState: await ann.storageState() });
  const text = `Pinned on a phone ${RUN}`;
  await say(text);
  const page = await open(ROOM, phone);
  const row = messageWith(page, text);
  await expect(row).toBeVisible();
  await row.locator('.msg').dispatchEvent('contextmenu');
  const sheet = page.getByTestId('message-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('sheet-pin').click();
  const editor = page.getByTestId('pin-editor');
  await expect(editor).toBeVisible();
  await editor.getByTestId('pin-save').click();
  await expect(editor).toBeHidden();
  await expect(page.getByTestId('pinned-newest')).toHaveText(text);

  await page.getByTestId('pinned-more').click();
  const panel = page.getByTestId('pins-panel');
  await expect(panel).toBeVisible();
  // A card says who pinned it and when, and nothing more: no end date, nothing to change one.
  await expect(panel.getByTestId('pin').locator('.meta')).toHaveText(/^Pinned by \S+ · \S+$/);
  await expect(panel.getByTestId('pin')).not.toContainText('until');
  await expect(panel.getByTestId('pin-until')).toHaveCount(0);
  await panel.getByTestId('pin-jump').click();
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/\?message=/);

  await row.locator('.msg').dispatchEvent('contextmenu');
  await expect(sheet.getByTestId('sheet-pin')).toHaveText('Unpin');
  await sheet.getByTestId('sheet-pin').click();
  await expect(page.getByTestId('pinned-strip')).toBeHidden();
});
