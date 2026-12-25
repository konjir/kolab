/**
 * A message's replies (src/lib/Replies.svelte), against the local konnect of playwright.config.ts:
 *
 * - A message with replies has Replies under it in its conversation, another doesn't; nothing of
 *   them is read until it is opened, then once, oldest first, marking nothing; one that comes while
 *   it is open shows; a reply's own replies are a level down, with Back; Show context; Escape
 *   closes, the focus back where it was; Open goes to the reply in its conversation.
 * - Open on the reply the conversation is at already goes back to it.
 * - Replies the person cleared from a DM, and those in one of their agents' conversations.
 * - A reply that comes live gives the message it answers its button.
 * - More than a page is read a page at a time; what can't be read says so, and is tried again.
 * - Activity's cards have it too, and on a phone it is a sheet.
 */
import { expect, test, type Page } from '@playwright/test';
import { konnectApi, type KonnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, newAgent, seeded, signIn } from './hosts.ts';

const RUN = Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6).padEnd(6, 'q');
const as = async (who: 'ann' | 'bo' | 'cy' | 'di'): Promise<KonnectApi> => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens[who]!)));
const row = (page: Page, id: string) => page.getByTestId('message-list').locator(`[data-id="${id}"]`);
const dialog = (page: Page) => page.getByTestId('replies');
const line = (page: Page, id: string) => dialog(page).locator(`[data-testid="reply-line"][data-id="${id}"]`);
const lines = (page: Page) => dialog(page).getByTestId('reply-line').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.id));
function calls(page: Page, tool: string) {
  let n = 0;
  page.on('request', (req) => { if (req.method() === 'POST' && new URL(req.url()).pathname === '/mcp' && (req.postData() ?? '').includes(`"${tool}"`)) n++; });
  return () => n;
}

test('Replies under a message shows what answers it, read when asked for: live, a level down and back, in context, and opened in its conversation', async ({ page }) => {
  const channel = `replies-${RUN}`;
  const [bo, cy, ann] = await Promise.all([as('bo'), as('cy'), as('ann')]);
  await bo.makeChannel(channel);
  const say = async (who: KonnectApi, text: string, replyTo?: string) => (await who.sendChannelMessage(channel, text, { replyTo })).sent.id;
  const asked = await say(bo, 'Shall we ship it?');
  const other = await say(cy, 'Lunch?');
  const yes = await say(cy, 'Yes, ship it', asked);
  const no = await say(bo, 'Not yet', asked);
  const why = await say(cy, 'Why not?', no);
  const unread = async () => (await ann.channels()).channels.find((c) => c.channel === channel)?.unread;
  const reads = calls(page, 'konjir_list_replies');
  await signIn(page, `/hub/c/channel/${channel}`);
  await expect(row(page, asked).getByTestId('replies-open')).toBeVisible();
  await expect(row(page, no).getByTestId('replies-open')).toBeVisible();
  for (const id of [other, yes, why]) await expect(row(page, id).getByTestId('replies-open')).toHaveCount(0);
  expect(reads()).toBe(0);
  await expect.poll(unread).toBe(0);

  await row(page, asked).getByTestId('replies-open').click();
  await expect(dialog(page).getByTestId('replies-count')).toHaveText('2 replies');
  await expect(dialog(page).getByTestId('replies-of')).toContainText('Shall we ship it?');
  expect(await lines(page)).toStrictEqual([yes, no]);
  expect(reads()).toBe(1);

  // One that comes while it is open.
  const late = await say(cy, 'Main is green', asked);
  await expect(line(page, late)).toBeVisible();
  await expect(dialog(page).getByTestId('replies-count')).toHaveText('3 replies');

  // A level down, and back.
  await expect(line(page, yes).getByTestId('reply-line-replies')).toHaveCount(0);
  await line(page, no).getByTestId('reply-line-replies').click();
  await expect(dialog(page).getByTestId('replies-of')).toContainText('Not yet');
  await expect(dialog(page).getByTestId('replies-count')).toHaveText('1 reply');
  expect(await lines(page)).toStrictEqual([why]);
  await expect(dialog(page).getByRole('heading', { name: 'Replies' })).toBeFocused();
  await dialog(page).getByTestId('replies-back').click();
  await expect(dialog(page).getByTestId('replies-of')).toContainText('Shall we ship it?');
  await expect(dialog(page).getByTestId('replies-back')).toHaveCount(0);

  // The conversation around one, by the keyboard: its card has the focus, and Escape from it closes the whole.
  await line(page, no).getByTestId('reply-line-context').press('Enter');
  const ctx = dialog(page).getByTestId(`context-row-${no}`);
  await expect(ctx.locator(`[data-card="${no}"]`)).toBeFocused();
  await expect(ctx.locator(`[data-card="${why}"]`)).toBeAttached();
  await page.keyboard.press('ArrowRight');
  await expect(ctx.locator(`[data-card="${why}"]`)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ctx.locator(`[data-card="${no}"]`)).toBeFocused();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, asked).getByTestId('replies-open')).toBeFocused();

  await row(page, asked).getByTestId('replies-open').click();
  await line(page, yes).getByTestId('reply-line-open').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/${channel}?message=${yes}`);
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, yes)).toHaveClass(/marked/);

  // In its own context, the message asked about has Replies too: they are these, not a level down.
  await row(page, asked).getByTestId('replies-open').click();
  await line(page, yes).getByTestId('reply-line-context').click();
  await dialog(page).getByTestId(`context-row-${yes}`).locator(`[data-card="${asked}"]`).getByTestId('card-replies').click();
  await expect(dialog(page).getByTestId('replies-back')).toHaveCount(0);
  await expect(dialog(page).getByTestId('replies-of')).toContainText('Shall we ship it?');
});

test('Open on the reply the conversation is opened at already goes back to it, though it was scrolled away', async ({ page }) => {
  const channel = `replies-far-${RUN}`;
  const bo = await as('bo');
  await bo.makeChannel(channel);
  const asked = (await bo.sendChannelMessage(channel, 'Who is on call?')).sent.id;
  for (let i = 0; i < 40; i++) await bo.sendChannelMessage(channel, `${channel} ${i}`);
  const said = (await bo.sendChannelMessage(channel, 'I am', { replyTo: asked })).sent.id;
  await signIn(page, `/hub/c/channel/${channel}?message=${said}`);
  const list = page.getByTestId('message-list');
  await expect(row(page, said)).toBeInViewport();
  // Placed first: until then, the list puts itself back at the message.
  await expect(list).toHaveAttribute('data-placed', 'true');
  await list.evaluate((l) => { l.scrollTop = 0; });
  await expect(row(page, asked)).toBeInViewport();
  await expect(row(page, said)).not.toBeInViewport();
  await row(page, asked).getByTestId('replies-open').click();
  await line(page, said).getByTestId('reply-line-open').click();
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, said)).toBeInViewport();
  await expect(row(page, said).locator('.msg')).toBeFocused();

  // With the Pins panel open beside it, which the reply's address closes; and opening that again moves nothing.
  await page.goto(`${KONNECT}/hub/c/channel/${channel}?message=${said}&pins=%23${channel}`);
  await expect(row(page, said)).toBeInViewport();
  await expect(list).toHaveAttribute('data-placed', 'true');
  await list.evaluate((l) => { l.scrollTop = 0; });
  await expect(row(page, asked)).toBeInViewport();
  await page.evaluate(() => { const a = document.createElement('a'); a.href = location.href; a.id = 'same'; a.textContent = 'same'; document.querySelector('[data-testid="conversation"]')!.append(a); });
  await page.locator('#same').click();
  await page.waitForTimeout(500);
  expect(await list.evaluate((l) => l.scrollTop)).toBe(0);
  await row(page, asked).getByTestId('replies-open').click();
  await line(page, said).getByTestId('reply-line-open').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/${channel}?message=${said}`);
  await expect(row(page, said)).toBeInViewport();
  await expect(row(page, said).locator('.msg')).toBeFocused();
});

test('replies the person cleared show with the earlier messages, without a context; and those in their agent\'s conversation, from Search, live', async ({ page, browser }) => {
  const label = `rep${RUN}`;
  const agent = konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(await newAgent(browser, label))));
  const [ann, bo] = await Promise.all([as('ann'), as('bo')]);
  const asked = (await ann.sendMessage(`ann-${label}`, 'Is it built?')).sent.id;
  const old = (await agent.sendMessage('ann', 'Not yet', { replyTo: asked })).sent.id;
  await ann.clearConversation(`ann-${label}`, false);
  const since = (await agent.sendMessage('ann', 'Built now', { replyTo: asked })).sent.id;
  await signIn(page, `/hub/c/dm/ann-${label}`);
  await expect(row(page, since)).toBeVisible();
  await page.getByTestId('show-earlier').click();
  await row(page, asked).getByTestId('replies-open').click();
  await expect(dialog(page).getByTestId('replies-count')).toHaveText('2 replies');
  await expect(line(page, old).getByTestId('reply-line-context')).toHaveCount(0);
  await line(page, since).getByTestId('reply-line-context').click();
  await expect(dialog(page).getByTestId(`context-row-${since}`)).toHaveAttribute('data-state', 'ready');

  const word = `wombat${RUN}`;
  const task = (await bo.sendMessage(`ann-${label}`, `Run the ${word} job`)).sent.id;
  const done = (await agent.sendMessage('bo', 'Done', { replyTo: task })).sent.id;
  await page.goto(`${KONNECT}/hub/search?q=${word}`);
  await page.getByTestId(`context-${task}`).click();
  await page.getByTestId(`context-row-${task}`).locator(`[data-card="${task}"]`).getByTestId('card-replies').click();
  await expect(line(page, done)).toContainText('Done');
  // A reply in her agent's conversation opens it as she reads it, its owner: on the agent's own screen of it.
  await expect(line(page, done).getByTestId('reply-line-open')).toHaveAttribute('href', `/hub/agent/ann-${label}/with/bo?message=${done}`);
  const more = (await agent.sendMessage('bo', 'And tidied up', { replyTo: task })).sent.id;
  await expect(line(page, more)).toBeVisible();
  // There, read-only, the message has its Replies too, and a reply's Open goes back to the message in the list.
  await line(page, done).getByTestId('reply-line-open').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agent/ann-${label}/with/bo?message=${done}`);
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByTestId('agent-conversation-said')).toBeVisible();
  await row(page, task).getByTestId('replies-open').click();
  await expect(dialog(page).getByTestId('replies-count')).toHaveText('2 replies');
  await expect(line(page, more)).toContainText('And tidied up');
  await dialog(page).getByTestId('replies-close').click();
});

test('a reply that comes live gives its message the button, in a DM; its replies that can\'t be read say so, and are tried again', async ({ page }) => {
  const bo = await as('bo');
  const asked = (await bo.sendMessage('ann', `Lunch today? ${RUN}`)).sent.id;
  await signIn(page, '/hub/c/dm/bo');
  await expect(row(page, asked)).toBeVisible();
  await expect(row(page, asked).getByTestId('replies-open')).toHaveCount(0);
  const said = (await bo.sendMessage('ann', 'I mean at noon', { replyTo: asked })).sent.id;
  await expect(row(page, asked).getByTestId('replies-open')).toBeVisible();

  await page.route('**/mcp', (route) => (route.request().postData()?.includes('"konjir_list_replies"') ? route.abort() : route.continue()));
  await row(page, asked).getByTestId('replies-open').click();
  await expect(dialog(page).getByTestId('replies-problem')).toBeVisible({ timeout: 30_000 });
  await page.unroute('**/mcp');
  await dialog(page).getByTestId('replies-retry').click();
  await expect(line(page, said)).toContainText('I mean at noon');
  await dialog(page).getByTestId('replies-close').click();
  await expect(dialog(page)).toBeHidden();
});

test('more than a page of replies is read a page at a time, from an Activity card, a sheet on a phone', async ({ page }) => {
  const channel = `replies-many-${RUN}`;
  const [bo, cy] = await Promise.all([as('bo'), as('cy')]);
  await bo.makeChannel(channel);
  const asked = (await bo.sendChannelMessage(channel, '@ann how many?', { mentions: ['ann'] })).sent.id;
  const ids: string[] = [];
  for (let i = 0; i < 52; i++) ids.push((await (i % 2 ? cy : bo).sendChannelMessage(channel, `answer ${i}`, { replyTo: asked })).sent.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/hub/activity');
  const card = page.getByTestId('activity-row').filter({ has: page.locator(`[data-card="${asked}"]`) }).first().locator(`[data-card="${asked}"]`);
  await card.getByTestId('card-replies').click();
  await expect(dialog(page).getByTestId('replies-count')).toHaveText('50+ replies');
  // Once it has come up: the width of the screen, at its foot.
  await expect.poll(async () => { const b = (await dialog(page).boundingBox())!; return [b.x, b.width, b.y + b.height].map(Math.round); }).toStrictEqual([0, 390, 844]);
  await dialog(page).getByTestId('replies-more').click();
  await expect(dialog(page).getByTestId('replies-count')).toHaveText('52 replies');
  expect(await lines(page)).toStrictEqual(ids);
  await expect(dialog(page).getByTestId('replies-more')).toHaveCount(0);
});
