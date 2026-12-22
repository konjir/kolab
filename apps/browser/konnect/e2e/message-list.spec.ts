/**
 * The message list (prototype items 4 and 5) against a local konnect seeded with SEEDED_MESSAGES
 * real messages in hub's #general (apps/server/scripts/konnect-local.ts), signed in as Ann with konnect's session cookie: read through TanStack Query and konnect-client, kept
 * in IndexedDB, anchored to the newest, opened at a message, paging both ways without a jump, and
 * a message another member sends arriving at the bottom over the live stream.
 */
import { expect, test, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, SEEDED_MESSAGES, seeded, signIn } from './hosts.ts';

const list = (page: Page) => page.getByTestId('message-list');
const row = (page: Page, id: string) => list(page).locator(`[data-id="${id}"]`);
const count = async (page: Page) => Number(await list(page).getAttribute('data-count'));

/** A row's box and the list's, in the viewport's pixels. */
async function boxes(page: Page, id: string) {
  return page.evaluate((id) => {
    const sc = document.querySelector('[data-testid="message-list"]')!.getBoundingClientRect();
    const r = document.querySelector(`[data-testid="message-list"] [data-id="${id}"]`)!.getBoundingClientRect();
    return { list: { top: sc.top, bottom: sc.bottom, centre: (sc.top + sc.bottom) / 2 }, row: { top: r.top, bottom: r.bottom, centre: (r.top + r.bottom) / 2 } };
  }, id);
}

/** The id of the row at the middle of the list. */
const middleRow = (page: Page) => page.evaluate(() => {
  const sc = document.querySelector('[data-testid="message-list"]')!.getBoundingClientRect();
  return document.elementFromPoint(sc.left + sc.width / 2, (sc.top + sc.bottom) / 2)!.closest('[data-id]')!.getAttribute('data-id')!;
});

/**
 * Watches row `id` every frame for `ms`, while a page arrives: its top in each frame, and the
 * list's count of messages before and after. A jump shows as a frame where the row moved.
 */
const watchRow = (page: Page, id: string, ms: number) => page.evaluate(([id, ms]) => new Promise<{ tops: number[]; before: number; after: number }>((done) => {
  const sc = document.querySelector<HTMLElement>('[data-testid="message-list"]')!;
  const before = Number(sc.dataset.count);
  const tops: number[] = [];
  const start = performance.now();
  const frame = () => {
    const el = sc.querySelector(`[data-id="${id}"]`);
    tops.push(el ? el.getBoundingClientRect().top : Number.NaN);
    if (performance.now() - start < (ms as number)) requestAnimationFrame(frame);
    else done({ tops, before, after: Number(sc.dataset.count) });
  };
  requestAnimationFrame(frame);
}), [id, ms] as const);

/** Holds each page of messages konnect answers for `ms`, so the test sees the list before and after it lands. */
async function slowPages(page: Page, ms: number) {
  await page.route(`${KONNECT}/mcp`, async (route) => {
    if (route.request().method() === 'POST' && route.request().postData()?.includes('konjir_list_channel_messages')) await new Promise((r) => setTimeout(r, ms));
    await route.continue();
  });
}

test.beforeEach(async ({ page }) => { await signIn(page); });

test('a conversation opens at its newest, the newest message at the bottom; the cache is kept in IndexedDB and shows without konnect', async ({ page }) => {
  const { ids } = seeded();
  expect(ids).toHaveLength(SEEDED_MESSAGES);
  await page.goto(`${KONNECT}/hub/c/channel/general`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  const newest = ids.at(-1)!;
  await expect(row(page, newest)).toBeVisible();
  // The last row (the seeded newest, or one the live test sent after it) sits at the bottom.
  const last = await list(page).locator(`[data-index="${await count(page) - 1}"]`).getAttribute('data-id');
  const b = await boxes(page, last!);
  expect(Math.abs(b.row.bottom - b.list.bottom)).toBeLessThanOrEqual(2);
  await expect(page.getByTestId('jump-newest')).toHaveCount(0);
  expect(await count(page)).toBe(50);
  // Only what is on screen, and a few either side, is in the DOM.
  expect(await list(page).locator('[data-testid="message"]').count()).toBeLessThan(40);

  // The cache reaches IndexedDB, as Ann's (written a second after a change).
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((done) => {
    const open = indexedDB.open('konnect');
    open.onsuccess = () => {
      const get = open.result.transaction('query-cache').objectStore('query-cache').get('konnect.query-cache.ann');
      get.onsuccess = () => done(JSON.stringify(get.result ?? '').includes('"general"'));
    };
    open.onerror = () => done(false);
  })), { timeout: 5_000 }).toBe(true);

  // With konnect unreachable, the same conversation still shows, from the cache.
  await page.route(`${KONNECT}/mcp`, (route) => route.abort());
  await page.reload();
  await expect(row(page, newest)).toBeVisible();
  await page.unroute(`${KONNECT}/mcp`);
});

/** The keys IndexedDB's cache holds, one per person. */
const cacheKeys = (page: Page) => page.evaluate(() => new Promise<string[]>((done) => {
  const open = indexedDB.open('konnect');
  open.onsuccess = () => {
    const all = open.result.transaction('query-cache').objectStore('query-cache').getAllKeys();
    all.onsuccess = () => done(all.result.map(String));
  };
  open.onerror = () => done([]);
}));

test('the cache is the signed-in person\'s, deleted when they sign out; the sign-in outlives the browser closing', async ({ page, context }) => {
  await page.goto(`${KONNECT}/hub/c/channel/general`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await expect.poll(() => cacheKeys(page), { timeout: 5_000 }).toStrictEqual(['konnect.query-cache.ann']);
  // Who that is, kept for showing their cache before konnect answers, the team last opened, for konnect's start, and the
  // conversations opened, for the finder's Recent: names, never a token.
  expect(await page.evaluate(() => ({ ...localStorage }))).toStrictEqual({ 'konnect.person': 'ann', 'konnect.team': 'hub', 'konnect.recent.hub': '["channel:general"]' });
  // The access token's cookie goes with the browser; the refresh token's lasts as long as the grant, 30 days.
  const cookies = Object.fromEntries((await context.cookies(KONNECT)).map((c) => [c.name, c.expires]));
  expect(cookies.konjir_session).toBe(-1);
  expect(cookies.konjir_refresh! - Date.now() / 1000).toBeGreaterThan(29.9 * 86_400);

  // Sign out is in the team menu.
  await page.getByTestId('team-switcher').click();
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
  await expect.poll(() => cacheKeys(page)).toStrictEqual([]);
  expect(await page.evaluate(() => ({ ...localStorage }))).toStrictEqual({});
  // Opened again, nothing of Ann's shows: the conversation says so, until the team's layout goes to sign in.
  await page.goto(`${KONNECT}/hub/c/channel/general`);
  await expect(page.getByTestId('signed-out').or(page.getByTestId('sign-in-button'))).toBeVisible();
  await expect(list(page)).toHaveCount(0);
});

test('opened at a message in the middle: centred and marked; older pages load above it with no visible jump', async ({ page }) => {
  const { ids } = seeded();
  const mid = ids[150]!;
  await slowPages(page, 0);
  await page.goto(`${KONNECT}/hub/c/channel/general?message=${mid}`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await expect(row(page, mid)).toHaveClass(/marked/);
  const b = await boxes(page, mid);
  expect(Math.abs(b.row.centre - b.list.centre)).toBeLessThanOrEqual(3);
  await expect(page.getByTestId('jump-newest')).toBeVisible();

  // Up, page by page: each older page lands above what is on screen, which stays put.
  await page.unroute(`${KONNECT}/mcp`);
  await slowPages(page, 700);
  await list(page).hover();
  for (let pages = 0; pages < 2; pages++) {
    const before = await count(page);
    // Scroll up until the list asks for the next older page.
    for (let i = 0; i < 80 && !(await page.getByText('Loading older messages…').isVisible()); i++) await page.mouse.wheel(0, -400);
    await expect(page.getByText('Loading older messages…')).toBeVisible();
    await page.waitForTimeout(250); // the wheel's scrolling over
    const anchor = await middleRow(page);
    const seen = await watchRow(page, anchor, 1_400);
    expect(seen.after).toBeGreaterThan(before);
    expect(seen.tops.some(Number.isNaN)).toBe(false);
    expect(Math.max(...seen.tops) - Math.min(...seen.tops)).toBeLessThanOrEqual(2);
  }
});

test('opened at a message, newer pages load below it with no visible jump, up to the newest; then Jump to the newest', async ({ page }) => {
  const { ids } = seeded();
  const mid = ids[150]!;
  await page.goto(`${KONNECT}/hub/c/channel/general?message=${mid}`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await slowPages(page, 700);
  await list(page).hover();
  let newerPages = 0;
  while (!(await row(page, ids.at(-1)!).isVisible())) {
    const before = await count(page);
    for (let i = 0; i < 80 && !(await page.getByText('Loading newer messages…').isVisible()) && !(await row(page, ids.at(-1)!).isVisible()); i++) await page.mouse.wheel(0, 400);
    if (await row(page, ids.at(-1)!).isVisible()) break;
    await page.waitForTimeout(250);
    const anchor = await middleRow(page);
    const seen = await watchRow(page, anchor, 1_400);
    expect(seen.after).toBeGreaterThan(before);
    expect(seen.tops.some(Number.isNaN)).toBe(false);
    expect(Math.max(...seen.tops) - Math.min(...seen.tops)).toBeLessThanOrEqual(2);
    newerPages++;
    expect(newerPages).toBeLessThan(10);
  }
  expect(newerPages).toBeGreaterThanOrEqual(2);

  // Back to the middle, then Jump to the newest: the conversation from its newest, at the bottom.
  await page.unroute(`${KONNECT}/mcp`);
  await page.goto(`${KONNECT}/hub/c/channel/general?message=${mid}`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await page.getByTestId('jump-newest').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
  await expect(row(page, ids.at(-1)!)).toBeVisible();
  await expect(page.getByTestId('jump-newest')).toHaveCount(0);
});

test('a message another member sends arrives at the bottom, over the live stream', async ({ page }) => {
  const { tokens } = seeded();
  await page.goto(`${KONNECT}/hub/c/channel/general`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
  const bo = await teamClient(MCP_FROM_NODE, fixedToken(tokens.bo!));
  const text = `Live from bo, ${Date.now()}: a message long enough to wrap onto a second line in the list, so its height is measured as it arrives rather than guessed.`;
  const { sent } = await konnectApi(bo).sendChannelMessage('general', text);
  await bo.close();
  await expect(row(page, sent.id)).toBeVisible({ timeout: 10_000 });
  await expect(row(page, sent.id)).toContainText(text);
  // It is the last row, and the list stays pinned to it.
  await expect.poll(async () => { const b = await boxes(page, sent.id); return Math.abs(b.row.bottom - b.list.bottom); }).toBeLessThanOrEqual(2);
});

test('a reply\'s quote goes to the message it answers, not loaded yet or already opened at; Back returns', async ({ page }) => {
  const { ids, tokens } = seeded();
  const original = ids[120]!;
  const bo = await teamClient(MCP_FROM_NODE, fixedToken(tokens.bo!));
  const { sent } = await konnectApi(bo).sendChannelMessage('general', `An answer to something old, ${Date.now()}`, { replyTo: original });
  await page.goto(`${KONNECT}/hub/c/channel/general`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await expect(row(page, original)).toHaveCount(0);
  await expect(row(page, sent.id).getByTestId('quote')).toHaveText('Replying to an earlier message');
  await row(page, sent.id).getByTestId('quote').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=${original}`);
  await expect(row(page, original)).toHaveClass(/marked/);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  const centred = async () => { const b = await boxes(page, original); return Math.abs(b.row.centre - b.list.centre); };
  await expect.poll(centred).toBeLessThanOrEqual(3);
  await page.goBack();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
  await expect(row(page, sent.id)).toBeVisible();

  // The same reply, scrolled up from the newest: Back returns to it, not to the newest.
  for (let i = 0; i < 15; i++) await konnectApi(bo).sendChannelMessage('general', Array.from({ length: 8 }, (_, n) => `After ${i}, line ${n}`).join('\n'));
  await page.goto(`${KONNECT}/hub/c/channel/general`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await list(page).hover();
  await expect(async () => { await page.mouse.wheel(0, -400); await expect(row(page, sent.id).getByTestId('quote')).toBeInViewport({ timeout: 200 }); }).toPass();
  await row(page, sent.id).getByTestId('quote').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=${original}`);
  await expect(row(page, original)).toHaveClass(/marked/);
  await expect.poll(centred).toBeLessThanOrEqual(3);
  await page.goBack();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=${sent.id}`);
  await expect(row(page, sent.id)).toBeInViewport();
  await expect(row(page, sent.id)).toHaveClass(/marked/);
  await expect.poll(async () => { const b = await boxes(page, sent.id); return Math.abs(b.row.centre - b.list.centre); }).toBeLessThanOrEqual(3);
  // Forward, then there and back again before the list has come to rest: still at the message.
  await page.goForward();
  await expect(row(page, original)).toBeInViewport();
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await page.evaluate(() => new Promise<void>((done) => {
    const at = () => document.querySelector<HTMLElement>('.conversation')!.dataset.at;
    const from = at();
    const frame = () => { if (at() === from) requestAnimationFrame(frame); else { history.forward(); done(); } };
    history.back();
    frame();
  }));
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=${original}`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await expect.poll(centred).toBeLessThanOrEqual(3);

  // Opened at the original in a short channel: the quote there scrolls back to it, the address as it was.
  const channel = `quotes-${Math.random().toString(36).slice(2, 7)}`;
  await konnectApi(bo).makeChannel(channel);
  const first = (await konnectApi(bo).sendChannelMessage(channel, 'The question')).sent.id;
  for (let i = 0; i < 12; i++) await konnectApi(bo).sendChannelMessage(channel, Array.from({ length: 8 }, (_, n) => `Between ${i}, line ${n}`).join('\n'));
  const reply = (await konnectApi(bo).sendChannelMessage(channel, 'The answer', { replyTo: first })).sent.id;
  await bo.close();
  await page.goto(`${KONNECT}/hub/c/channel/${channel}?message=${first}`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await list(page).hover();
  await expect(async () => { await page.mouse.wheel(0, 2000); await expect(row(page, reply)).toBeInViewport({ timeout: 200 }); }).toPass();
  await expect(row(page, reply).getByTestId('quote')).toHaveText('bo: The question');
  await row(page, reply).getByTestId('quote').click();
  await expect(row(page, first)).toBeInViewport();
  await expect(row(page, first).locator('.msg')).toBeFocused();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/${channel}?message=${first}`);
});

test('a quote clicked twice at once makes one history entry; a link or Back used right after it wins', async ({ page }) => {
  const cy = await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.cy!));
  const channel = `clicks-${Math.random().toString(36).slice(2, 7)}`;
  const send = async (text: string, replyTo?: string) => (await konnectApi(cy).sendChannelMessage(channel, text, { replyTo })).sent.id;
  await konnectApi(cy).makeChannel(channel);
  const original = await send('The question');
  const reply = await send('The answer', original);
  for (let i = 0; i < 10; i++) await send(Array.from({ length: 8 }, (_, n) => `After ${i}, line ${n}`).join('\n'));
  await cy.close();
  const here = `${KONNECT}/hub/c/channel/${channel}`;
  const quote = row(page, reply).getByTestId('quote');
  // Opened at its newest, from Home, and scrolled up to the reply.
  const scrolledUp = async () => {
    await page.goto(`${KONNECT}/hub`);
    await page.goto(here);
    await expect(list(page)).toHaveAttribute('data-placed', 'true');
    await list(page).hover();
    await expect(async () => { await page.mouse.wheel(0, -2000); await expect(quote).toBeInViewport({ timeout: 200 }); }).toPass();
    // The list knows it is scrolled up: its rows are drawn past both ends, so the quote shows a frame before.
    await expect(page.getByTestId('jump-newest')).toBeVisible();
  };

  await scrolledUp();
  const entries = await page.evaluate(() => history.length);
  await quote.evaluate((a: HTMLElement) => { a.click(); a.click(); });
  await expect(page).toHaveURL(`${here}?message=${original}`);
  await expect(row(page, original)).toHaveClass(/marked/);
  expect(await page.evaluate(() => history.length)).toBe(entries + 1);
  await page.goBack();
  await expect(page).toHaveURL(`${here}?message=${reply}`);

  await scrolledUp();
  const library = page.getByTestId('conversation-artifacts');
  const libraryUrl = new URL((await library.getAttribute('href'))!, KONNECT).href;
  await quote.evaluate((a: HTMLElement) => { a.click(); document.querySelector<HTMLElement>('[data-testid="conversation-artifacts"]')!.click(); });
  await expect(page).toHaveURL(libraryUrl);
  // Long enough for the quote's own navigation to have come after it.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(libraryUrl);

  await scrolledUp();
  await quote.evaluate((a: HTMLElement) => { a.click(); history.back(); });
  await expect(page).toHaveURL(`${KONNECT}/hub`);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(`${KONNECT}/hub`);
});

test('opened at a message among far taller ones, each time it is centred', async ({ page }) => {
  const di = await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.di!));
  const channel = `tall-${Math.random().toString(36).slice(2, 7)}`;
  await konnectApi(di).makeChannel(channel);
  const ids: string[] = [];
  for (let i = 0; i < 45; i++) ids.push((await konnectApi(di).sendChannelMessage(channel, Array.from({ length: [1, 30, 8, 60, 2][i % 5]! }, (_, n) => `Message ${i}, line ${n}`).join('\n'))).sent.id);
  await di.close();
  const here = `/hub/c/channel/${channel}`;
  await page.goto(KONNECT + here);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  // From one to the next within the app, as a link does: a page load would measure every row afresh.
  for (const i of [22, 5, 38, 10, 31, 16, 27, 8, 35, 20]) {
    const id = ids[i]!;
    await page.evaluate((href) => { const a = document.createElement('a'); a.href = href; document.querySelector('.conversation')!.append(a); a.click(); a.remove(); }, `${here}?message=${id}`);
    await expect(row(page, id)).toHaveClass(/marked/);
    await expect(list(page)).toHaveAttribute('data-placed', 'true');
    await expect.poll(async () => { const b = await boxes(page, id); return Math.abs(b.row.centre - b.list.centre); }, `message ${i}`).toBeLessThanOrEqual(3);
  }
});
