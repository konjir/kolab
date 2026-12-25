/**
 * Activity's grid (src/routes/[team=team]/activity, docs/plans/konnect-activity-grid.md), against the
 * local konnect of playwright.config.ts: Bo, Cy and Di address Ann in channels of the tests' own, so
 * no other test's channel changes. A row for each mention, newest first, a channel mentioned twice
 * twice; each row a strip of its conversation, newest on the right, opened at its mention with a newer
 * card peeking; more loads at either end; the keyboard on both axes; Back to mention and Open; live
 * messages and mentions; answering a message from its card; a phone's page scrolling both ways; and
 * nothing read by looking.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { konnectApi, type KonnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, newAgent, seeded, signIn } from './hosts.ts';

const as = async (who: 'ann' | 'bo' | 'cy' | 'di'): Promise<KonnectApi> => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens[who]!)));
const row = (page: Page, id: string) => page.locator(`[data-testid="activity-row"][data-row-id="${id}"]`);
const strip = (r: Locator) => r.getByTestId('row-scroller');
const card = (r: Locator, id: string) => r.locator(`[data-card="${id}"]`);
/** Where a card's left edge is, in its row's own coordinates (0 at the row's left). */
const leftIn = (r: Locator, id: string) => card(r, id).evaluate((c) => c.getBoundingClientRect().left - c.closest('[data-testid=row-scroller]')!.getBoundingClientRect().left);
const scrollLeft = (r: Locator) => strip(r).evaluate((s) => s.scrollLeft);

/** A channel of `n` messages from Cy and Di in turn, with Bo's mention of Ann at `at` (counted from the oldest): the mention's id and every id, oldest first. */
async function channelWith(name: string, n: number, at: number) {
  const [bo, cy, di] = await Promise.all([as('bo'), as('cy'), as('di')]);
  await bo.makeChannel(name);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    ids.push(i === at
      ? (await bo.sendChannelMessage(name, `@ann look at ${name} ${i}`, { mentions: ['ann'] })).sent.id
      : (await (i % 2 ? cy : di).sendChannelMessage(name, `${name} message ${i}`)).sent.id);
  }
  return { mention: ids[at]!, ids };
}

test('a row for each mention, newest first, a channel twice; each opens at its mention with a newer card peeking; Back to mention and Open; nothing is read by looking', async ({ page }) => {
  const ann = await as('ann');
  const { mention: early, ids } = await channelWith('grid-e2e', 20, 8);
  const bo = await as('bo');
  const late = (await bo.sendChannelMessage('grid-e2e', '@ann and once more', { mentions: ['ann'] })).sent.id;
  const unread = async () => (await ann.channels()).channels.find((c) => c.channel === 'grid-e2e');
  const before = await unread();
  expect(before).toMatchObject({ unread: 21, mentions: 2 });

  await signIn(page, '/hub/activity');
  const grid = page.getByTestId('activity-grid');
  await expect(row(page, late)).toBeVisible();
  // Newest first: the later mention's row above the earlier one's, both #grid-e2e.
  const order = await grid.locator('[data-testid="activity-row"]').evaluateAll((rows) => rows.map((r) => [(r as HTMLElement).dataset.rowId, r.getBoundingClientRect().top] as const).toSorted((a, b) => a[1] - b[1]).map((x) => x[0]));
  expect(order.indexOf(late)).toBeLessThan(order.indexOf(early));
  await expect(row(page, late).getByRole('heading')).toHaveText('#grid-e2e');
  await expect(row(page, early).getByRole('heading')).toHaveText('#grid-e2e');

  // The earlier row: its mention a third in from the right, marked, the newer card peeking there.
  const r = row(page, early);
  await expect(strip(r)).toHaveAttribute('data-placed', 'true');
  await expect(card(r, early)).toHaveClass(/mention/);
  const width = await strip(r).evaluate((s) => s.clientWidth);
  const at = await leftIn(r, early);
  expect(at).toBeGreaterThan(width / 4);
  expect(at).toBeLessThan(width / 2);
  const newer = await leftIn(r, ids[9]!);
  expect(newer).toBeGreaterThan(at);
  expect(newer).toBeLessThan(width);
  await expect(r.getByTestId('back-to-mention')).toHaveCount(0);

  // Scrolled away: Back to mention, which comes back to it.
  await strip(r).evaluate((s) => { s.scrollLeft -= 900; });
  await expect(r.getByTestId('back-to-mention')).toBeVisible();
  await r.getByTestId('back-to-mention').click();
  await expect.poll(() => leftIn(r, early)).toBeCloseTo(at, -1);
  await expect(r.getByTestId('back-to-mention')).toHaveCount(0);

  // Nothing read by looking: the channel's unread and mentions as they were.
  expect(await unread()).toMatchObject({ unread: before!.unread, mentions: before!.mentions });

  // Open: the conversation at the mention.
  await r.getByTestId('open').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/grid-e2e?message=${early}`);
});

test('scrolling a row left loads older cards and right newer ones, from its conversation, and coming back keeps where it was', async ({ page }) => {
  const { mention, ids } = await channelWith('pages-e2e', 70, 35);
  await signIn(page, '/hub/activity');
  const r = row(page, mention);
  await expect(strip(r)).toHaveAttribute('data-placed', 'true');
  // Its window: six either side.
  await expect(r.locator('[data-card]')).toHaveCount(13);
  // To the left, older: the oldest comes in a page later.
  await expect(async () => {
    await strip(r).evaluate((s) => { s.scrollLeft = 0; });
    await expect(card(r, ids[0]!)).toBeAttached({ timeout: 500 });
  }).toPass();
  // To the right, newer: the newest, likewise.
  await expect(async () => {
    await strip(r).evaluate((s) => { s.scrollLeft = s.scrollWidth; });
    await expect(card(r, ids[69]!)).toBeAttached({ timeout: 500 });
  }).toPass();
  // Newest on the right, in order.
  const shown = await r.locator('[data-card]').evaluateAll((cs) => cs.map((c) => (c as HTMLElement).dataset.card));
  expect(shown).toStrictEqual(ids);

  // Scrolled somewhere, away to a conversation and back: where it was.
  await strip(r).evaluate((s) => { s.scrollLeft = 2000; });
  await page.waitForTimeout(200);
  const was = await scrollLeft(r);
  await r.getByTestId('open').click();
  await expect(page).toHaveURL(new RegExp(`/hub/c/channel/pages-e2e\\?message=${mention}$`));
  await page.goBack();
  await expect(strip(row(page, mention))).toHaveAttribute('data-placed', 'true');
  expect(Math.abs(await scrollLeft(row(page, mention)) - was)).toBeLessThan(20);
});

test('the keyboard: one Tab stop, ← and → between cards, ↑ ↓ J K between rows, Home, End, Escape, and Enter opens at the card', async ({ page }) => {
  const { mention: first } = await channelWith('keys-a-e2e', 12, 5);
  const { mention: second, ids } = await channelWith('keys-b-e2e', 12, 5);
  await signIn(page, '/hub/activity');
  const top = row(page, second);
  await expect(strip(top)).toHaveAttribute('data-placed', 'true');
  // The first row's mention takes Tab.
  await card(top, second).focus();
  await expect(card(top, second)).toBeFocused();
  await expect(page.locator('[data-card][tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(card(top, ids[6]!)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(card(top, ids[4]!)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(card(top, ids[0]!)).toBeFocused();
  await page.keyboard.press('End');
  await expect(card(top, ids[11]!)).toBeFocused();
  await expect(top.getByTestId('back-to-mention')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card(top, second)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row(page, first).locator('[data-card]:focus')).toHaveCount(1);
  await page.keyboard.press('k');
  await expect(top.locator('[data-card]:focus')).toHaveCount(1);
  await page.keyboard.press('j');
  await expect(row(page, first).locator('[data-card]:focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(card(row(page, first), first)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/keys-a-e2e?message=${first}`);
});

test('live: a new message comes in at the right of its row without moving a scrolled one, and a new mention waits behind a pill while scrolled down', async ({ page }) => {
  const { mention, ids } = await channelWith('live-e2e', 8, 6);
  // Ann follows it: a message there tells her sessions, as a mention does.
  await (await as('ann')).follow('live-e2e');
  // Rows above it, so it can be scrolled away from the top.
  const { mention: lower } = await channelWith('live-low-e2e', 4, 1);
  await signIn(page, '/hub/activity');
  const r = row(page, mention);
  await expect(strip(r)).toHaveAttribute('data-placed', 'true');
  await expect(r.locator('[data-card]')).toHaveCount(8);
  // Scrolled to its oldest, away from its newest: a new message doesn't move what is seen.
  await strip(r).evaluate((s) => { s.scrollLeft = 0; });
  await page.waitForTimeout(200);
  const seen = await leftIn(r, ids[0]!);
  const cy = await as('cy');
  const fresh = (await cy.sendChannelMessage('live-e2e', 'a live one')).sent.id;
  await expect(card(r, fresh)).toBeAttached();
  await page.waitForTimeout(300);
  expect(Math.abs(await leftIn(r, ids[0]!) - seen)).toBeLessThan(2);
  // At its newest end, the next one comes in at the right, and the row goes along to show it.
  await strip(r).evaluate((s) => { s.scrollLeft = s.scrollWidth; });
  await page.waitForTimeout(200);
  const next = (await cy.sendChannelMessage('live-e2e', 'and another')).sent.id;
  await expect(card(r, next)).toBeInViewport({ ratio: 0.99 });
  expect(await leftIn(r, next)).toBeGreaterThan(await leftIn(r, fresh));

  // Scrolled down: a new mention waits behind the pill, and the view doesn't jump.
  const grid = page.getByTestId('activity-grid');
  await expect(row(page, lower)).toBeAttached();
  await grid.evaluate((g) => { g.scrollTop = 300; });
  await page.waitForTimeout(200);
  const top = await grid.evaluate((g) => g.scrollTop);
  const di = await as('di');
  const newest = (await di.sendChannelMessage('live-low-e2e', '@ann a new one', { mentions: ['ann'] })).sent.id;
  await expect(page.getByTestId('new-mentions')).toHaveText('1 new mention ↑');
  expect(await grid.evaluate((g) => g.scrollTop)).toBe(top);
  await page.getByTestId('new-mentions').click();
  await expect(row(page, newest)).toBeVisible();
  await expect(page.getByTestId('new-mentions')).toHaveCount(0);
});

test('a row at its newest end stays there: through live messages past its window, a burst, and a narrower window; scrolled back, it is left alone', async ({ page }) => {
  // Twelve after the mention: past its window's six, a live message is read as a page of its own.
  const { mention, ids } = await channelWith('follow-e2e', 16, 3);
  await (await as('ann')).follow('follow-e2e');
  await page.setViewportSize({ width: 1400, height: 820 });
  await signIn(page, '/hub/activity');
  const r = row(page, mention);
  await expect(strip(r)).toHaveAttribute('data-placed', 'true');
  await expect(async () => {
    await strip(r).evaluate((s) => { s.scrollLeft = s.scrollWidth; });
    await expect(card(r, ids[15]!)).toBeInViewport({ ratio: 0.99, timeout: 500 });
  }).toPass();
  const toEnd = () => strip(r).evaluate((s) => Math.round(s.scrollWidth - s.clientWidth - s.scrollLeft));
  await expect.poll(toEnd).toBeLessThan(3);
  await page.waitForTimeout(200);

  const cy = await as('cy');
  for (const n of [1, 2, 3]) {
    const id = (await cy.sendChannelMessage('follow-e2e', `live ${n}`)).sent.id;
    await expect(card(r, id)).toBeInViewport({ ratio: 0.99 });
    await expect.poll(toEnd).toBeLessThan(3);
  }
  let last = '';
  for (let n = 0; n < 9; n++) last = (await cy.sendChannelMessage('follow-e2e', `burst ${n}`)).sent.id;
  await expect(card(r, last)).toBeInViewport({ ratio: 0.99, timeout: 10_000 });
  await expect.poll(toEnd).toBeLessThan(3);

  for (const width of [1100, 390, 1400]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(card(r, last)).toBeInViewport({ ratio: 0.99 });
    await expect.poll(toEnd).toBeLessThan(3);
  }

  // Scrolled back slowly, a pixel a frame, it is let go too.
  // (Snapping off meanwhile: it takes each step set by a script back to the end, as it doesn't a finger's.)
  await strip(r).evaluate(async (s) => {
    s.style.scrollSnapType = 'none';
    for (let i = 0; i < 120; i++) { s.scrollLeft -= 1; await new Promise((f) => requestAnimationFrame(f)); }
  });
  expect(await toEnd()).toBeGreaterThan(100);
  const slow = await scrollLeft(r);
  await cy.sendChannelMessage('follow-e2e', 'while scrolled back a little');
  await page.waitForTimeout(1000);
  expect(Math.abs(await scrollLeft(r) - slow)).toBeLessThan(3);
  await strip(r).evaluate((s) => { s.style.scrollSnapType = ''; });

  // Scrolled back by the person: the next one doesn't pull the row to it.
  const box = (await strip(r).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(-1500, 0);
  await expect.poll(toEnd).toBeGreaterThan(1000);
  await page.waitForTimeout(400);
  const was = await scrollLeft(r);
  await cy.sendChannelMessage('follow-e2e', 'one more');
  await page.waitForTimeout(1000);
  expect(Math.abs(await scrollLeft(r) - was)).toBeLessThan(3);
});

test('Home keeps the card it focuses in view while older pages come in before it', async ({ page }) => {
  const { mention } = await channelWith('home-e2e', 60, 50);
  await signIn(page, '/hub/activity');
  const r = row(page, mention);
  await expect(strip(r)).toHaveAttribute('data-placed', 'true');
  await card(r, mention).focus();
  const before = await r.locator('[data-card]').count();
  await page.keyboard.press('Home');
  await expect.poll(() => r.locator('[data-card]').count()).toBeGreaterThan(before);
  await page.waitForTimeout(800);
  await expect(r.locator('[data-card]:focus')).toBeInViewport({ ratio: 0.99 });
});

test('a phone-sized page scrolls on both axes: down through the rows, and sideways along each', async ({ page }) => {
  const { mention } = await channelWith('phone-e2e', 16, 8);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/hub/activity');
  const r = row(page, mention);
  await expect(strip(r)).toHaveAttribute('data-placed', 'true');
  // A card is most of the screen's width, with its neighbours peeking in.
  const w = await card(r, mention).evaluate((c) => c.getBoundingClientRect().width);
  expect(w).toBeGreaterThan(390 * 0.7);
  expect(w).toBeLessThan(390 * 0.9);
  // Sideways, by a swipe's worth of wheel with Shift.
  const box = (await strip(r).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const x0 = await scrollLeft(r);
  await page.mouse.wheel(400, 0);
  await expect.poll(() => scrollLeft(r)).toBeGreaterThan(x0);
  // Down, through the rows.
  const grid = page.getByTestId('activity-grid');
  await page.mouse.wheel(0, 600);
  await expect.poll(() => grid.evaluate((g) => g.scrollTop)).toBeGreaterThan(0);
  // Its tab bar, with Activity current.
  await expect(page.getByTestId('tab-activity')).toHaveAttribute('aria-current', 'page');
});

test('Activity\'s header has no switch, and /<team>/mentions, an address someone kept, opens Activity', async ({ page }) => {
  await signIn(page, '/hub/mentions');
  await expect(page).toHaveURL(`${KONNECT}/hub/activity`);
  await expect(page.getByTestId('activity-grid')).toBeVisible();
  await expect(page.getByTestId('activity').locator('header nav')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'List' })).toHaveCount(0);
});

test('Reply on a card answers it from the grid: the composer under it says what and where, and the answer comes in at the row\'s newest end', async ({ page }) => {
  const { mention, ids } = await channelWith('reply-e2e', 10, 6);
  await signIn(page, '/hub/activity');
  const r = row(page, mention);
  await expect(strip(r)).toHaveAttribute('data-placed', 'true');
  await expect(page.getByTestId('activity-reply')).toHaveCount(0);
  await card(r, mention).getByTestId('card-reply').click();
  const dock = page.getByTestId('activity-reply');
  await expect(dock.getByTestId('replying')).toContainText('Replying to bo in #reply-e2e: @ann look at reply-e2e 6');
  await expect(dock.getByTestId('composer')).toBeFocused();
  await expect(card(r, mention)).toHaveClass(/answering/);
  await page.keyboard.type('on it');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('replied')).toContainText('Replied in #reply-e2e');
  await expect(dock).toHaveCount(0);
  // konnect has it, once, as an answer to that message; and its card is in the row, with the focus.
  const listed = (await (await as('bo')).channelMessages('reply-e2e')).messages.filter((m) => m.from === 'ann');
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({ message: 'on it', reply_to: mention });
  await expect(card(r, listed[0]!.id)).toBeFocused();
  await expect(card(r, listed[0]!.id)).toBeInViewport({ ratio: 0.99 });
  await expect(card(r, listed[0]!.id).getByTestId('quote')).toContainText('bo: @ann look at');

  // By the keyboard, another card of the row: R answers it; Escape with words written goes back to the card and keeps them.
  await card(r, ids[7]!).focus();
  await page.keyboard.press('r');
  await expect(dock.getByTestId('composer')).toBeFocused();
  await expect(dock.getByTestId('composer')).toHaveValue('');
  await page.keyboard.type('and this');
  await page.keyboard.press('Escape');
  await expect(card(r, ids[7]!)).toBeFocused();
  await expect(dock.getByTestId('composer')).toHaveValue('and this');
  // R again, or its Reply: back to those words.
  await page.keyboard.press('r');
  await expect(dock.getByTestId('composer')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card(r, ids[7]!)).toBeFocused();
  await card(r, ids[7]!).getByTestId('card-reply').click();
  await expect(dock.getByTestId('composer')).toBeFocused();
  await expect(dock.getByTestId('composer')).toHaveValue('and this');
  // Away to the conversation and back: it is there still.
  await r.getByTestId('open').click();
  await expect(page).toHaveURL(/reply-e2e\?message=/);
  await page.goBack();
  await expect(dock.getByTestId('composer')).toHaveValue('and this');
  await dock.getByRole('button', { name: "Don't reply" }).click();
  await expect(dock).toHaveCount(0);
});

test('a direct message is answered from its row; words written for one conversation aren\'t offered to another; and a reply that fails comes back to be sent again', async ({ page }) => {
  const { mention } = await channelWith('reply-two-e2e', 3, 1);
  const dm = (await (await as('di')).sendMessage('ann', 'lunch?')).sent.id;
  await signIn(page, '/hub/activity');
  const dock = page.getByTestId('activity-reply');
  await row(page, mention).locator(`[data-card="${mention}"]`).getByTestId('card-reply').click();
  await dock.getByTestId('composer').fill('for the channel');
  await card(row(page, dm), dm).getByTestId('card-reply').click();
  await expect(dock.getByTestId('replying')).toContainText('Replying to di: lunch?');
  await expect(dock.getByTestId('composer')).toHaveValue('');
  await dock.getByTestId('composer').fill('at one');

  // konnect out of reach: it says so, the words back in the composer.
  let fail!: () => void;
  let held = new Promise<void>((r) => { fail = r; });
  await page.route('**/mcp', async (route) => {
    if (!route.request().postData()?.includes('konjir_send_message')) return route.continue();
    await held;
    await route.abort();
  });
  await dock.getByTestId('send').click();
  fail();
  await expect(dock.getByTestId('reply-failed')).toBeVisible({ timeout: 30_000 });
  await expect(dock.getByTestId('composer')).toHaveValue('at one');
  await expect(dock.getByTestId('composer')).toBeFocused();
  // Again, the person at a card by the time it fails: left there.
  held = new Promise<void>((r) => { fail = r; });
  await dock.getByTestId('send').click();
  await expect(dock.getByTestId('composer')).toHaveCount(0);
  await card(row(page, dm), dm).focus();
  fail();
  await expect(dock.getByTestId('reply-failed')).toBeVisible({ timeout: 30_000 });
  await expect(card(row(page, dm), dm)).toBeFocused();
  await page.unroute('**/mcp');
  await dock.getByTestId('send').click();
  await expect(page.getByTestId('replied')).toContainText('Replied to di');
  const got = (await (await as('di')).directMessages('ann')).messages.filter((m) => m.reply_to === dm);
  expect(got.map((m) => m.message)).toStrictEqual(['at one']);
  await expect(card(row(page, dm), got[0]!.id)).toBeVisible();
});

test('a reply left open keeps to itself while the person is elsewhere in the grid; and Escape goes back to its card though it was scrolled away', async ({ page }) => {
  // Rows below it, enough to scroll it away.
  for (let i = 0; i < 10; i++) await channelWith(`reply-below-${i}-e2e`, 1, 0);
  const { mention } = await channelWith('reply-away-e2e', 3, 1);
  // Di isn't among the members as first read: a message of theirs has them read again, changed.
  let hidden = true;
  let reads = 0;
  await page.route('**/mcp', async (route) => {
    if (!route.request().postData()?.includes('konjir_list_members')) return route.continue();
    const res = await route.fetch();
    const body = await res.text();
    if (!hidden) reads++;
    await route.fulfill({ response: res, body: hidden ? body.replaceAll(/(\\?"actor\\?":\s*\\?")di(\\?")/g, '$1someone$2') : body });
  });
  await signIn(page, '/hub/activity');
  const dock = page.getByTestId('activity-reply');
  await card(row(page, mention), mention).getByTestId('card-reply').click();
  await page.keyboard.type('a draft');
  await page.keyboard.press('Escape');
  await expect(card(row(page, mention), mention)).toBeFocused();
  hidden = false;
  await (await as('di')).sendMessage('ann', 'hello from di');
  await expect.poll(() => reads).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await expect(card(row(page, mention), mention)).toBeFocused();
  await expect(dock.getByTestId('composer')).toHaveValue('a draft');

  // Its row let go: Escape scrolls back to it.
  await dock.getByTestId('composer').focus();
  await page.getByTestId('activity-grid').evaluate((g) => { g.scrollTop = g.scrollHeight; });
  await expect(row(page, mention)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card(row(page, mention), mention)).toBeFocused();
});

test('a reply to an agent in a channel mentions it, and says it will', async ({ page, browser }) => {
  const label = `reply${Math.random().toString(36).slice(2, 6)}`;
  const agent = konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(await newAgent(browser, label))));
  const bo = await as('bo');
  await bo.makeChannel('reply-agent-e2e');
  const asked = (await agent.sendChannelMessage('reply-agent-e2e', '@ann shall I ship it?', { mentions: ['ann'] })).sent;
  await signIn(page, '/hub/activity');
  await card(row(page, asked.id), asked.id).getByTestId('card-reply').click();
  const dock = page.getByTestId('activity-reply');
  await expect(dock.getByTestId('replying')).toContainText(`Replying to and mentioning @ann/${label} in #reply-agent-e2e`);
  await dock.getByTestId('composer').fill('yes');
  await dock.getByTestId('send').click();
  await expect(page.getByTestId('replied')).toBeVisible();
  const got = (await bo.channelMessages('reply-agent-e2e')).messages.find((m) => m.reply_to === asked.id);
  expect(got).toMatchObject({ message: 'yes', mentions: [asked.from] });
  // The agent was this test's own: left, it would stay on Ann's board for every test after.
  await (await as('ann')).removeAgent(asked.from);
});

test('on a phone, the reply\'s composer is over the tab bar with its card brought above it, and the toast of one sent is clear of the next', async ({ page }) => {
  const { mention: lower } = await channelWith('reply-phone-low-e2e', 6, 3);
  const { mention: upper } = await channelWith('reply-phone-e2e', 6, 3);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/hub/activity');
  const dock = page.getByTestId('activity-reply');
  const low = card(row(page, lower), lower);
  await expect(strip(row(page, lower))).toHaveAttribute('data-placed', 'true');
  const box = async (l: Locator) => (await l.boundingBox())!;
  // The second row's card reaches down to where the composer will be.
  const tabs = await box(page.locator('nav.tabbar'));
  const was = await box(low);
  expect(was.y + was.height).toBeGreaterThan(tabs.y - 60);
  await low.getByTestId('card-reply').click();
  await expect(dock.getByTestId('composer')).toBeFocused();
  await expect.poll(async () => { const [c, d] = [await box(low), await box(dock)]; return d.y - (c.y + c.height); }).toBeGreaterThanOrEqual(0);
  const d = await box(dock);
  expect(d.y + d.height).toBeLessThanOrEqual(tabs.y + 1);

  await dock.getByTestId('composer').fill('one');
  await dock.getByTestId('send').click();
  await expect(page.getByTestId('replied')).toBeVisible();
  await page.getByTestId('activity-grid').evaluate((g) => { g.scrollTop = 0; });
  await card(row(page, upper), upper).getByTestId('card-reply').click();
  await expect(dock.getByTestId('composer')).toBeFocused();
  await expect.poll(async () => { const [t, n] = [await box(page.getByTestId('replied')), await box(dock)]; return n.y - (t.y + t.height); }).toBeGreaterThanOrEqual(0);
});
