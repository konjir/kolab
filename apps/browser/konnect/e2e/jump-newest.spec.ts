/**
 * "Jump to the newest" on a phone (a touch screen, tapped): from a conversation opened at a message,
 * and from one at its newest that missed more than a page of messages while the phone was asleep.
 */
import { devices, expect, test, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
// No service worker: WebKit's requests from a page with one can't be held or cut off (page.route).
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, serviceWorkers: 'block' });

const list = (page: Page) => page.getByTestId('message-list');
const row = (page: Page, id: string) => list(page).locator(`[data-id="${id}"]`);
const jump = (page: Page) => page.getByTestId('jump-newest');

/** A channel of its own, which Ann follows (so each message there signals her), with `n` messages of Bo's in it, and how to send it more. */
async function channelOf(n: number) {
  const bo = await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.bo!));
  const api = konnectApi(bo);
  const channel = `jump-${Math.random().toString(36).slice(2, 7)}`;
  await api.makeChannel(channel);
  const ann = await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.ann!));
  await konnectApi(ann).follow(channel);
  await ann.close();
  const ids: string[] = [];
  const send = async (count: number) => { for (let i = 0; i < count; i++) ids.push((await api.sendChannelMessage(channel, `Message ${ids.length}`)).sent.id); };
  await send(n);
  return { url: `${KONNECT}/hub/c/channel/${channel}`, ids, send, close: () => bo.close() };
}

/** The newest message at the bottom of the list, and nothing to jump to. */
async function atNewest(page: Page, id: string) {
  await expect(row(page, id)).toBeInViewport();
  await expect(jump(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate((id) => {
    const sc = document.querySelector('[data-testid="message-list"]')!.getBoundingClientRect();
    return Math.abs(document.querySelector(`[data-testid="message-list"] [data-id="${id}"]`)!.getBoundingClientRect().bottom - sc.bottom);
  }, id)).toBeLessThanOrEqual(2);
}

test.beforeEach(async ({ page }) => { await signIn(page); });

test('opened at a message: a tap goes to the newest', async ({ page }) => {
  const c = await channelOf(130);
  await c.close();
  await page.goto(`${c.url}?message=${c.ids[20]!}`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await expect(jump(page)).toContainText("You're reading older messages.");
  await jump(page).tap();
  await expect(page).toHaveURL(c.url);
  await atNewest(page, c.ids.at(-1)!);
});

/**
 * The conversation open at its newest, then 120 messages missed while asleep: it stops short of its newest.
 * Gives back what cuts the page off from konnect, and connects it again.
 */
async function missed(page: Page, c: Awaited<ReturnType<typeof channelOf>>) {
  await page.goto(c.url);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await atNewest(page, c.ids.at(-1)!);
  // Its live stream open, and what that reads again read.
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
  await page.waitForTimeout(1_000);
  // Asleep: what the app asks konnect for waits until it wakes, all of them sent.
  let wake!: () => void;
  const awake = new Promise<void>((r) => { wake = r; });
  let cut = false;
  await page.route(`${KONNECT}/mcp`, async (route) => { await awake; await (cut ? route.abort() : route.continue()); });
  await c.send(120);
  wake();
  await expect(jump(page)).toContainText("You're reading older messages.", { timeout: 15_000 });
  return (off: boolean) => { cut = off; };
}

test('at its newest, with more than a page missed while asleep: a tap goes to the newest', async ({ page }) => {
  const c = await channelOf(60);
  await missed(page, c);
  await jump(page).tap();
  await expect(page).toHaveURL(c.url);
  await atNewest(page, c.ids.at(-1)!);
  // And it is at its newest as before: what comes next shows at the bottom.
  await c.send(1);
  await c.close();
  await atNewest(page, c.ids.at(-1)!);
});

test('offline, a tap says it couldn\'t, with the messages kept; then online, it goes. Scrolled up, too', async ({ page }) => {
  const c = await channelOf(60);
  const offline = await missed(page, c);
  await c.close();
  offline(true);
  await jump(page).tap();
  await expect(jump(page)).toHaveText("Couldn't read the newest. Try again");
  expect(await list(page).getByTestId('message').count()).toBeGreaterThan(0);
  offline(false);
  await list(page).evaluate((el) => { el.scrollTop -= 1_500; });
  await jump(page).tap();
  await atNewest(page, c.ids.at(-1)!);
});

test('a message sent while reading older ones shows at the newest, and stays', async ({ page }) => {
  const c = await channelOf(60);
  await missed(page, c);
  await c.close();
  await page.getByTestId('composer').fill('Sent from the middle');
  await page.getByTestId('send').tap();
  const mine = list(page).getByTestId('message').filter({ hasText: 'Sent from the middle' });
  await expect(mine).toBeInViewport();
  await expect(mine).not.toContainText('Sending…');
  await expect(jump(page)).toHaveCount(0);
  await expect(mine).toBeInViewport();
  await expect(row(page, c.ids.at(-1)!)).toBeInViewport();
});
