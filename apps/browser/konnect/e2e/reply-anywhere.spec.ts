/**
 * A message is answered wherever it is shown, not in its conversation and Activity's grid alone,
 * against the local konnect of playwright.config.ts:
 *
 * - Search: Reply beside a result, and on a card of its context (R too), answers it from the
 *   composer docked at the screen's foot; what is sent comes into the context open there. In a list
 *   longer than the screen, what is answered is scrolled clear of the dock, and the list stays put.
 * - A message's replies: Reply on the message, and on a reply, answers it from the dialog's own
 *   dock, which says what became of it; an answer to the message comes in at the list's end and in
 *   the conversation behind; Escape goes back to what is answered; closing the dialog puts the reply
 *   away, its words kept.
 * - The Pins panel: Reply on a pin answers it in its conversation's composer, beside the panel on a
 *   desk; from the channel's details the conversation opens first; a phone's sheet closes for it.
 * - The list past the reply cap: Reply beside a message answers it from there, mentioning the agent
 *   that sent it.
 *
 * Each test's channel and words are its own (RUN).
 */
import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import { call, konnectApi, type KonnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

/** Letters alone, so a search reads each word as one. */
const RUN = Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6).padEnd(6, 'q');
const client = async (token: string) => teamClient(MCP_FROM_NODE, fixedToken(token));
const as = async (who: 'ann' | 'bo' | 'cy' | 'di'): Promise<KonnectApi> => konnectApi(await client(seeded().tokens[who]!));
const reviewer = async () => konnectApi(await client((seeded() as ReturnType<typeof seeded> & { agents: Record<string, string> }).agents['bo-reviewer']!));
const card = (r: Locator, id: string) => r.locator(`[data-card="${id}"]`);
const row = (page: Page, id: string) => page.getByTestId('message-list').locator(`[data-id="${id}"]`);
/** What Ann has said in a channel, oldest first. */
const annSaid = async (channel: string) => (await (await as('bo')).channelMessages(channel)).messages.filter((m) => m.from === 'ann').sort((a, b) => (a.id < b.id ? -1 : 1));

test('Search: Reply beside a result, and on a card of its context, answers it from the screen\'s foot', async ({ page }) => {
  const channel = `anywhere-s-${RUN}`;
  const word = `zest${RUN}`;
  const [bo, cy] = await Promise.all([as('bo'), as('cy')]);
  await bo.makeChannel(channel);
  const say = async (who: KonnectApi, text: string) => (await who.sendChannelMessage(channel, text)).sent.id;
  const before = await say(bo, 'Lunch first');
  const hit = await say(bo, `${word} is ready to ship`);
  const after = await say(cy, 'Good');

  await signIn(page, `/hub/search?q=${word}`);
  await expect(page.getByTestId(`result-${hit}`)).toBeVisible();
  const dock = page.getByTestId('reply-dock');
  await expect(dock).toHaveCount(0);
  await page.getByTestId(`reply-${hit}`).click();
  await expect(dock.getByTestId('replying')).toContainText(`Replying to bo in #${channel}: ${word} is ready to ship`);
  await expect(dock.getByTestId('composer')).toBeFocused();
  // At the screen's foot, as a conversation's composer is.
  const [foot, screen] = await Promise.all([dock.boundingBox(), page.getByTestId('search').boundingBox()]);
  expect(Math.abs(foot!.y + foot!.height - (screen!.y + screen!.height))).toBeLessThan(2);
  await page.keyboard.type('ship it');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('replied')).toContainText(`Replied in #${channel}`);
  await expect(dock).toHaveCount(0);
  // The focus, which went with the composer, is back on what was answered.
  await expect(page.getByTestId(`reply-${hit}`)).toBeFocused();
  const [first] = await annSaid(channel);
  expect(first).toMatchObject({ message: 'ship it', reply_to: hit });

  // A card of its context: Reply answers that card, and what is sent comes in at the context's newest end.
  await page.getByTestId(`context-${hit}`).click();
  const ctx = page.getByTestId(`context-row-${hit}`);
  await expect(ctx.getByTestId('row-scroller')).toHaveAttribute('data-placed', 'true');
  await card(ctx, before).getByTestId('card-reply').click();
  await expect(dock.getByTestId('replying')).toContainText(`Replying to bo in #${channel}: Lunch first`);
  await expect(card(ctx, before)).toHaveClass(/answering/);
  await page.keyboard.type('after you');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('replied')).toContainText(`Replied in #${channel}`);
  const second = (await annSaid(channel))[1]!;
  expect(second).toMatchObject({ message: 'after you', reply_to: before });
  await expect(card(ctx, second.id)).toHaveCount(1);
  await expect(card(ctx, before)).toBeFocused();

  // R on a card focused answers it; Escape, with nothing written, goes back to the card and closes the reply.
  await card(ctx, after).focus();
  await page.keyboard.press('r');
  await expect(dock.getByTestId('replying')).toContainText(`Replying to cy in #${channel}: Good`);
  await expect(dock.getByTestId('composer')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card(ctx, after)).toBeFocused();
  await expect(dock).toHaveCount(0);
});

test('Search, in a list longer than the screen: what is answered is scrolled clear of the dock once, and the list stays put while the reply is written', async ({ page }) => {
  const channel = `anywhere-l-${RUN}`;
  const word = `kelp${RUN}`;
  const bo = await as('bo');
  await bo.makeChannel(channel);
  const ids: string[] = [];
  for (let i = 0; i < 24; i++) ids.push((await bo.sendChannelMessage(channel, `${word} number ${i}`)).sent.id);
  await signIn(page, `/hub/search?q=${word}`);
  const screen = page.getByTestId('search');
  await expect(page.getByTestId(`result-${ids.at(-1)!}`)).toBeAttached();
  // Newest first: one a screen or so down, at the foot of what is seen, where the dock will be.
  const hit = ids.at(-12)!;
  await expect(page.getByTestId(`result-${ids.at(-18)!}`)).toBeAttached();
  const line = page.getByTestId(`result-${hit}`);
  await line.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await page.getByTestId(`reply-${hit}`).click();
  const dock = page.getByTestId('reply-dock');
  await expect(dock.getByTestId('composer')).toBeFocused();
  const clearOf = async () => {
    const [l, d] = await Promise.all([line.boundingBox(), dock.boundingBox()]);
    return l!.y + l!.height <= d!.y + 1;
  };
  await expect.poll(clearOf).toBe(true);
  const at = await screen.evaluate((el) => el.scrollTop);
  // Writing moves nothing: the composer is in the screen's foot, and no key scrolls the list to "show" it.
  await page.keyboard.type('one two three four five');
  expect(await screen.evaluate((el) => el.scrollTop)).toBe(at);
  expect(await clearOf()).toBe(true);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('and a second line');
  expect(await screen.evaluate((el) => el.scrollTop)).toBe(at);
  await dock.getByRole('button', { name: "Don't reply" }).click();
  await expect(dock).toHaveCount(0);
});

test('a message\'s replies: Reply on the message and on a reply answers it from the dialog, where the answer shows', async ({ page }) => {
  const channel = `anywhere-r-${RUN}`;
  const [bo, cy] = await Promise.all([as('bo'), as('cy')]);
  await bo.makeChannel(channel);
  const say = async (who: KonnectApi, text: string, replyTo?: string) => (await who.sendChannelMessage(channel, text, { replyTo })).sent.id;
  const asked = await say(bo, 'Shall we ship it?');
  const yes = await say(cy, 'Yes, ship it', asked);
  const dialog = page.getByTestId('replies');
  const line = (id: string) => dialog.locator(`[data-testid="reply-line"][data-id="${id}"]`);
  const dock = dialog.getByTestId('reply-dock');

  await signIn(page, `/hub/c/channel/${channel}`);
  await row(page, asked).getByTestId('replies-open').click();
  await expect(dialog.getByTestId('replies-count')).toHaveText('1 reply');
  await expect(dock).toHaveCount(0);

  // The message itself: the answer comes in at the list's end, and the dialog says it was sent, a toast being under it.
  await dialog.getByTestId('replies-of-reply').click();
  await expect(dock.getByTestId('replying')).toContainText(`Replying to bo in #${channel}: Shall we ship it?`);
  await expect(dock.getByTestId('composer')).toBeFocused();
  await page.keyboard.type('Shipping now');
  await page.keyboard.press('Enter');
  await expect(dialog.getByTestId('replied')).toContainText(`Replied in #${channel}`);
  await expect(dock).toHaveCount(0);
  await expect(dialog.getByTestId('replies-count')).toHaveText('2 replies');
  // The focus, which went with the composer, is back on what was answered, inside the dialog.
  await expect(dialog.getByTestId('replies-of-reply')).toBeFocused();
  const [mine] = await annSaid(channel);
  expect(mine).toMatchObject({ message: 'Shipping now', reply_to: asked });
  await expect(line(mine!.id)).toBeInViewport();
  // The conversation behind the dialog has it too.
  await expect(row(page, mine!.id)).toHaveCount(1);

  // A reply: Escape with words written goes back to its Reply and keeps them; sent, the reply has replies of its own.
  await expect(line(yes).getByTestId('reply-line-replies')).toHaveCount(0);
  await line(yes).getByTestId('reply-line-reply').click();
  await expect(dock.getByTestId('replying')).toContainText(`Replying to cy in #${channel}: Yes, ship it`);
  await page.keyboard.type('Why so sure?');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(line(yes).getByTestId('reply-line-reply')).toBeFocused();
  await expect(dock.getByTestId('composer')).toHaveValue('Why so sure?');
  await line(yes).getByTestId('reply-line-reply').click();
  await expect(dock.getByTestId('composer')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByTestId('replied')).toContainText(`Replied in #${channel}`);
  await expect(line(yes).getByTestId('reply-line-replies')).toBeVisible();
  expect((await annSaid(channel))[1]).toMatchObject({ message: 'Why so sure?', reply_to: yes });

  // Closed with a reply open, the dialog comes back with none; its words are the conversation's still.
  await dialog.getByTestId('replies-of-reply').click();
  await page.keyboard.type('One more thing');
  await dialog.getByTestId('replies-close').click();
  await expect(dialog).toBeHidden();
  await row(page, asked).getByTestId('replies-open').click();
  await expect(dialog.getByTestId('replies-count')).toHaveText('2 replies');
  await expect(dock).toHaveCount(0);
  await line(yes).getByTestId('reply-line-reply').click();
  await expect(dock.getByTestId('composer')).toHaveValue('One more thing');
});

test('the Pins panel: Reply on a pin answers it in its conversation\'s composer, and a phone\'s sheet closes for it', async ({ page, browser }) => {
  const channel = `anywhere-p-${RUN}`;
  const bo = await as('bo');
  await bo.makeChannel(channel);
  const pinned = (await bo.sendChannelMessage(channel, 'Deploy with make ship')).sent.id;
  await bo.sendChannelMessage(channel, 'Anything else?');
  await call(await client(seeded().tokens.bo!), 'konjir_pin_message', { message: pinned });
  const at = `/hub/c/channel/${channel}?pins=${encodeURIComponent(`#${channel}`)}`;

  await signIn(page, at);
  const panel = page.getByTestId('pins-panel');
  await expect(panel.getByTestId('pin')).toHaveCount(1);
  await expect(page.getByTestId('replying')).toHaveCount(0);
  await panel.getByTestId('pin-reply').click();
  await expect(page.getByTestId('replying')).toContainText('Replying to bo: Deploy with make ship');
  await expect(page.getByTestId('conversation').getByTestId('composer')).toBeFocused();
  // On a desk the panel stays beside the conversation.
  await expect(panel).toBeVisible();
  await page.keyboard.type('Done');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await annSaid(channel))[0]).toMatchObject({ message: 'Done', reply_to: pinned });

  // From the channel's details, which lists its pins too, the conversation opens first, the panel beside it, and answers there.
  await page.goto(`${KONNECT}/hub/details/${channel}?pins=${encodeURIComponent(`#${channel}`)}`);
  await panel.getByTestId('pin-reply').click();
  await expect(page).toHaveURL(`${KONNECT}${at}`);
  await expect(page.getByTestId('replying')).toContainText('Replying to bo: Deploy with make ship');
  await expect(page.getByTestId('conversation').getByTestId('composer')).toBeFocused();
  await expect(panel).toBeVisible();

  // A phone: the panel is a sheet over the composer, so it closes, and the composer has the message.
  const phone = await browser.newContext({ ...devices['Pixel 7'], storageState: await page.context().storageState() });
  try {
    const small = await phone.newPage();
    await small.goto(`${KONNECT}${at}`);
    const sheet = small.getByTestId('pins-panel');
    await expect(sheet.getByTestId('pin')).toHaveCount(1);
    await sheet.getByTestId('pin-reply').click();
    await expect(sheet).toBeHidden();
    await expect(small).toHaveURL(`${KONNECT}/hub/c/channel/${channel}`);
    await expect(small.getByTestId('replying')).toContainText('Replying to bo: Deploy with make ship');
  } finally { await phone.close(); }
});

test('the list past the reply cap: Reply beside a message answers it from there, mentioning the agent that sent it', async ({ page }) => {
  const channel = `anywhere-c-${RUN}`;
  const [ann, bo, agent] = await Promise.all([as('ann'), as('bo'), reviewer()]);
  const owner = await client(seeded().tokens.ann!);
  const { agent_reply_cap: was } = await ann.channels() as unknown as { agent_reply_cap: number };
  await bo.makeChannel(channel);
  await ann.follow(channel);
  // A message is judged against the cap as it is now: of two an agent sends with a cap of one, the second is past it.
  await call(owner, 'konjir_set_agent_reply_cap', { agent_reply_cap: 1 });
  try {
    await agent.sendChannelMessage(channel, 'Reviewing the first part');
    const capped = (await agent.sendChannelMessage(channel, 'Reviewing the second part')).sent.id;
    await signIn(page, '/hub/activity/capped');
    await expect(page.getByTestId(`capped-${capped}`)).toBeVisible();
    await page.getByTestId(`capped-reply-${capped}`).click();
    const dock = page.getByTestId('reply-dock');
    await expect(dock.getByTestId('replying')).toContainText('Replying to and mentioning');
    await expect(dock.getByTestId('replying')).toContainText(`in #${channel}: Reviewing the second part`);
    await expect(dock.getByTestId('composer')).toBeFocused();
    // Escape with words written goes back to its Reply and keeps them.
    await page.keyboard.type('Go');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(`capped-reply-${capped}`)).toBeFocused();
    await page.getByTestId(`capped-reply-${capped}`).click();
    await expect(dock.getByTestId('composer')).toHaveValue('Go');
    await page.keyboard.type(' on');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('replied')).toContainText(`Replied in #${channel}`);
    await expect(page.getByTestId(`capped-reply-${capped}`)).toBeFocused();
    const [mine] = await annSaid(channel);
    expect(mine).toMatchObject({ message: 'Go on', reply_to: capped });
    expect(mine!.mentions.join(' ')).toMatch(/reviewer/);
  } finally {
    await call(owner, 'konjir_set_agent_reply_cap', { agent_reply_cap: was ?? 100 });
  }
});
