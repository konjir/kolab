/**
 * "Jump to the newest" on a phone (a touch screen, tapped): from a conversation opened at a message,
 * and from one at its newest that missed more than a page of messages while the phone was asleep.
 */
import { devices, expect, test, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, newAgent, seeded, signIn } from './hosts.ts';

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
  return { channel, api, url: `${KONNECT}/hub/c/channel/${channel}`, ids, send, close: () => bo.close() };
}
type Channel = Awaited<ReturnType<typeof channelOf>>;

/** The newest message at the bottom of the list, and nothing to jump to. */
async function atNewest(page: Page, id: string) {
  await expect(row(page, id)).toBeInViewport();
  await expect(jump(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate((id) => {
    const sc = document.querySelector('[data-testid="message-list"]')!.getBoundingClientRect();
    return Math.abs(document.querySelector(`[data-testid="message-list"] [data-id="${id}"]`)!.getBoundingClientRect().bottom - sc.bottom);
  }, id)).toBeLessThanOrEqual(2);
}

/** What reaches konnect: the reads of messages, those of an older page alone (held `older` ms), and the sends. */
interface Net { reads: 'ok' | 'cut' | 'hung'; sends: 'ok' | 'cut'; older: number }

/**
 * The conversation open at its newest, then 120 messages missed while asleep: it stops short of its
 * newest. Gives back the page's network, to change.
 */
async function missed(page: Page, c: Channel): Promise<Net> {
  const net: Net = { reads: 'ok', sends: 'ok', older: 0 };
  await page.goto(c.url);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await atNewest(page, c.ids.at(-1)!);
  // Its live stream open, and what that reads again read.
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
  await page.waitForTimeout(1_000);
  // Asleep: what the app asks konnect for waits until it wakes, all of them sent.
  let wake!: () => void;
  const awake = new Promise<void>((r) => { wake = r; });
  await page.route(`${KONNECT}/mcp`, async (route) => {
    await awake;
    const body = route.request().postData() ?? '';
    if (body.includes('konjir_send_channel_message') && net.sends === 'cut') return route.abort();
    if (body.includes('konjir_list_channel_messages')) {
      if (net.reads === 'cut') return route.abort();
      if (net.reads === 'hung') return;
      if (net.older && body.includes('"cursor"')) await new Promise((r) => setTimeout(r, net.older));
    }
    await route.continue().catch(() => undefined);
  });
  await c.send(120);
  wake();
  await expect(jump(page)).toContainText("You're reading older messages.", { timeout: 15_000 });
  return net;
}

const compose = async (page: Page, text: string) => {
  await page.getByTestId('composer').fill(text);
  await page.getByTestId('send').tap();
};
const saying = (page: Page, text: string) => list(page).getByTestId('message').filter({ hasText: text });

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

for (const how of ['tap', 'send'] as const) {
  test(`an older page still loading doesn't bring the old place back, after a ${how}`, async ({ page }) => {
    const c = await channelOf(130);
    const net = await missed(page, c);
    await c.close();
    net.older = 1_500;
    await list(page).evaluate((el) => { el.scrollTop = 0; });
    await expect(page.getByText('Loading older messages…')).toBeVisible();
    if (how === 'tap') await jump(page).tap(); else await compose(page, 'Sent meanwhile');
    await expect(row(page, c.ids.at(-1)!)).toBeInViewport();
    // Long enough for the older page to have come.
    await page.waitForTimeout(2_500);
    await expect(row(page, c.ids.at(-1)!)).toBeInViewport();
    await expect(jump(page)).toHaveCount(0);
    if (how === 'send') await expect(saying(page, 'Sent meanwhile')).toBeInViewport();
  });
}

test('offline, or with no answer at all, the button says it couldn\'t, with the messages kept, and tries again', async ({ page }) => {
  const c = await channelOf(60);
  const net = await missed(page, c);
  await c.close();
  net.reads = 'cut';
  await jump(page).tap();
  await expect(jump(page)).toHaveText("Couldn't read the newest. Try again");
  expect(await list(page).getByTestId('message').count()).toBeGreaterThan(0);
  net.reads = 'hung';
  await jump(page).tap();
  await expect(jump(page)).toHaveText('Going to the newest…');
  await expect(jump(page)).toHaveText("Couldn't read the newest. Try again", { timeout: 20_000 });
  net.reads = 'ok';
  await jump(page).tap();
  await atNewest(page, c.ids.at(-1)!);
});

test('a message sent while reading older ones shows at the newest, once, and stays', async ({ page }) => {
  const c = await channelOf(60);
  await missed(page, c);
  await c.close();
  await compose(page, 'Sent from the middle');
  const mine = saying(page, 'Sent from the middle');
  await expect(mine).toBeInViewport();
  await expect(mine).not.toContainText('Sending…');
  await expect(jump(page)).toHaveCount(0);
  await expect(mine).toBeInViewport();
  await expect(mine).toHaveCount(1);
  await expect(row(page, c.ids.at(-1)!)).toBeInViewport();
});

test('a message sent while the conversation can\'t be read stays, once, and after it can', async ({ page }) => {
  const c = await channelOf(60);
  const net = await missed(page, c);
  await c.close();
  net.reads = 'cut';
  await compose(page, 'Sent unread');
  const mine = saying(page, 'Sent unread');
  await expect(jump(page)).toHaveText("Couldn't read the newest. Try again");
  await list(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(mine).toBeInViewport();
  await expect(mine).not.toContainText('Sending…');
  net.reads = 'ok';
  await jump(page).tap();
  await expect(jump(page)).toHaveCount(0);
  await expect(mine).toBeInViewport();
  await expect(mine).toHaveCount(1);
});

test('a reply to an agent that failed, and is sent again from the newest, still mentions the agent', async ({ page, browser }) => {
  const c = await channelOf(59);
  const agent = await teamClient(MCP_FROM_NODE, fixedToken(await newAgent(browser, `jump${Math.random().toString(36).slice(2, 6)}`)));
  const asked = (await konnectApi(agent).sendChannelMessage(c.channel, 'Shall I go on?')).sent;
  await agent.close();
  c.ids.push(asked.id);
  const net = await missed(page, c);
  // The long press's sheet, by the system's context menu.
  await row(page, asked.id).locator('.msg').dispatchEvent('contextmenu');
  await page.getByTestId('sheet-reply').tap();
  net.sends = 'cut';
  await compose(page, 'Yes, go on');
  await expect(row(page, c.ids.at(-1)!)).toBeInViewport();
  await expect(row(page, asked.id)).toHaveCount(0);
  net.sends = 'ok';
  await page.getByTestId('retry').tap();
  await expect(page.getByTestId('retry')).toHaveCount(0);
  await expect.poll(async () => (await c.api.channelMessages(c.channel)).messages.find((x) => x.message === 'Yes, go on')?.mentions).toStrictEqual([asked.from]);
  await c.close();
});

test('paged through to its newest, then left at a message while more than a page came: one tap goes to the newest', async ({ page }) => {
  const c = await channelOf(60);
  await missed(page, c);
  await expect(async () => {
    await list(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(jump(page)).toHaveCount(0, { timeout: 300 });
  }).toPass();
  // To a message within the app, as a link does: a page load would lose what is held.
  await page.evaluate((href) => { const a = document.createElement('a'); a.href = href; document.querySelector('.conversation')!.append(a); a.click(); a.remove(); }, `${c.url}?message=${c.ids[5]!}`);
  await expect(row(page, c.ids[5]!)).toHaveClass(/marked/);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await c.send(120);
  await c.close();
  await page.waitForTimeout(1_000);
  await jump(page).tap();
  await expect(page).toHaveURL(c.url);
  await atNewest(page, c.ids.at(-1)!);
});
