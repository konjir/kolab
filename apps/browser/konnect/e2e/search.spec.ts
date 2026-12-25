/**
 * Search's results with their conversation on demand (src/routes/[team=team]/search,
 * docs/plans/konnect-streamline.md, part 4), against the local konnect of playwright.config.ts:
 *
 * - Show context on a result opens one row of Activity's grid under it: the result marked, the
 *   messages either side of it, read once, moving no read position; another result of that
 *   conversation in the strip marked faintly, its marker going to that result; a second result's
 *   context reading nothing; the keyboard on its cards; and Hide context.
 * - While its conversation is read, the match alone and "Reading…"; a conversation that can't be
 *   read any more (its channel deleted) says so in place.
 * - A result in one of Ann's agents' conversations isn't a link: the whole result shows its context,
 *   that conversation's messages, under "@agent and @member", with no Open, and Enter on a card goes
 *   nowhere.
 *
 * Each test's words are its own (RUN), so it finds only what it sent.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { konnectApi, type KonnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

/** Letters alone, so the search reads each word as one. */
const RUN = Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6).padEnd(6, 'q');
const as = async (who: 'ann' | 'bo' | 'cy' | 'di'): Promise<KonnectApi> => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens[who]!)));
const reviewer = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken((seeded() as ReturnType<typeof seeded> & { agents: Record<string, string> }).agents['bo-reviewer']!)));
const card = (r: Locator, id: string) => r.locator(`[data-card="${id}"]`);

/** Counts the app's calls of a tool from here on. */
function calls(page: Page, tool: string) {
  let n = 0;
  page.on('request', (req) => { if (req.method() === 'POST' && new URL(req.url()).pathname === '/mcp' && (req.postData() ?? '').includes(`"${tool}"`)) n++; });
  return () => n;
}

test('Show context opens the conversation around a result, read once, the result marked and another faintly; nothing is read by looking', async ({ page }) => {
  const word = `quokka${RUN}`;
  const channel = `search-${RUN}`;
  const [bo, cy, di, ann] = await Promise.all([as('bo'), as('cy'), as('di'), as('ann')]);
  await bo.makeChannel(channel);
  const ids: string[] = [];
  for (let i = 0; i < 20; i++) {
    const text = i === 8 || i === 10 ? `the ${word} report, part ${i}` : `${channel} message ${i}`;
    ids.push((await (i % 2 ? cy : di).sendChannelMessage(channel, text)).sent.id);
  }
  const [first, second] = [ids[8]!, ids[10]!];
  const unread = async () => (await ann.channels()).channels.find((c) => c.channel === channel);
  const before = await unread();

  await signIn(page, `/hub/search?q=${word}`);
  await expect(page.getByTestId(`group-#${channel}`)).toBeVisible();
  await expect(page.getByTestId(`result-${second}`)).toHaveAttribute('href', `/hub/c/channel/${channel}?message=${second}`);
  const reads = calls(page, 'konjir_list_channel_messages');

  // Show context on the older result: its row under it, the result marked, the messages either side.
  const toggle = page.getByTestId(`context-${first}`);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toHaveAttribute('aria-controls', `ctx-${first}`);
  const ctx = page.getByTestId(`context-row-${first}`);
  await expect(ctx).toHaveAttribute('data-state', 'ready');
  await expect(ctx).toHaveAttribute('id', `ctx-${first}`);
  await expect(ctx.getByTestId('row-scroller')).toHaveAttribute('data-placed', 'true');
  await expect(card(ctx, first)).toHaveClass(/mention/);
  // Placed at the match once its stretch is read: a third in from the right, the newer card peeking there.
  const strip = ctx.getByTestId('row-scroller');
  const leftIn = (id: string) => card(ctx, id).evaluate((c) => c.getBoundingClientRect().left - c.closest('[data-testid=row-scroller]')!.getBoundingClientRect().left);
  const width = await strip.evaluate((s) => s.clientWidth);
  await expect.poll(() => leftIn(first)).toBeGreaterThan(width / 5);
  expect(await leftIn(first)).toBeLessThan(width / 2);
  expect(await leftIn(ids[9]!)).toBeGreaterThan(await leftIn(first));
  await expect(card(ctx, ids[7]!)).toBeVisible();
  await expect(card(ctx, ids[9]!)).toBeAttached();
  await expect(ctx.getByRole('heading')).toHaveText(`#${channel}`);
  await expect(ctx.locator('.says')).toContainText('wrote this');
  // The other result in the strip, faintly; its marker goes to that result in the list.
  await expect(card(ctx, second)).toHaveClass(/faint/);
  // The excerpt, with its marks, stays above.
  await expect(page.getByTestId(`excerpt-${first}`).locator('mark')).toHaveText(word);
  // Read once, and nothing read by looking.
  expect(reads()).toBe(1);
  expect(await unread()).toMatchObject({ unread: before!.unread, mentions: before!.mentions });

  await card(ctx, second).getByTestId('to-row').click();
  await expect(page.getByTestId(`result-${second}`)).toBeFocused();

  // The newer result's context: the cards both reach are shared, nothing read again.
  await page.getByTestId(`context-${second}`).click();
  const ctx2 = page.getByTestId(`context-row-${second}`);
  await expect(ctx2).toHaveAttribute('data-state', 'ready');
  await expect(card(ctx2, second)).toHaveClass(/mention/);
  await expect(card(ctx2, first)).toHaveClass(/faint/);
  expect(reads()).toBe(1);

  // The keyboard on the first row's cards: ← older, → newer, Escape back to the match, Enter opens it there.
  await card(ctx, first).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(card(ctx, ids[7]!)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(card(ctx, ids[9]!)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card(ctx, first)).toBeFocused();

  // Hide context closes it; shown again, it reads nothing.
  await toggle.click();
  await expect(ctx).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(ctx).toHaveAttribute('data-state', 'ready');
  expect(reads()).toBe(1);

  await card(ctx, first).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/${channel}?message=${first}`);
});

test('a result far from its conversation\'s newest end: its context stays at the match, read once, and through a narrower window', async ({ page }) => {
  const word = `quoll${RUN}`;
  const channel = `search-far-${RUN}`;
  const [bo, cy] = await Promise.all([as('bo'), as('cy')]);
  await bo.makeChannel(channel);
  let hit = '';
  for (let i = 0; i < 70; i++) {
    const { id } = (await (i % 2 ? bo : cy).sendChannelMessage(channel, i === 8 ? `the ${word} here` : `${channel} ${i}`)).sent;
    if (i === 8) hit = id;
  }
  await signIn(page, `/hub/search?q=${word}`);
  const reads = calls(page, 'konjir_list_channel_messages');
  await page.getByTestId(`context-${hit}`).click();
  const ctx = page.getByTestId(`context-row-${hit}`);
  await expect(ctx).toHaveAttribute('data-state', 'ready');
  await page.waitForTimeout(1500);
  await expect(card(ctx, hit)).toBeInViewport({ ratio: 0.99 });
  expect(reads()).toBe(1);
  await page.setViewportSize({ width: 620, height: 720 });
  await page.waitForTimeout(500);
  await expect(card(ctx, hit)).toBeInViewport({ ratio: 0.9 });
});

test('a result in one of Ann\'s agents\' conversations is a link to that conversation, which she opens to read: under "@agent and @member", with its context and Open', async ({ page }) => {
  const word = `wombat${RUN}`;
  const rev = await reviewer();
  const ids: string[] = [];
  for (let i = 0; i < 7; i++) ids.push((await rev.sendMessage('ann-kj', i === 3 ? `the ${word} notes, as asked` : `reviewer to kj ${RUN} ${i}`)).sent.id);
  const hit = ids[3]!;
  const there = '/hub/agent/ann-kj/with/bo-reviewer';

  await signIn(page, `/hub/search?q=${word}`);
  const title = '@ann/kj and @bo/reviewer';
  await expect(page.getByTestId(`group-${title}`)).toBeVisible();
  const group = page.locator('section', { has: page.getByTestId(`group-${title}`) });
  await expect(group.getByRole('link', { name: `Open ${title}` })).toHaveAttribute('href', there);
  const result = page.getByTestId(`result-${hit}`);
  await expect(result).toHaveAttribute('href', `${there}?message=${hit}`);
  const reads = calls(page, 'konjir_list_agent_messages');

  // Its context is that conversation, as the agent has it, read once; Open goes to it at the match.
  await page.getByTestId(`context-${hit}`).click();
  const ctx = page.getByTestId(`context-row-${hit}`);
  await expect(ctx).toHaveAttribute('data-state', 'ready');
  await expect(ctx.getByRole('heading')).toHaveText(title);
  await expect(card(ctx, hit)).toHaveClass(/mention/);
  await expect(card(ctx, ids[2]!)).toBeAttached();
  await expect(card(ctx, ids[4]!)).toBeAttached();
  await expect(ctx.getByTestId('open')).toHaveAttribute('href', `${there}?message=${hit}`);
  expect(reads()).toBe(1);

  // Enter on a card opens the conversation there, for reading: no composer, and its words in view.
  await card(ctx, ids[4]!).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${KONNECT}${there}?message=${ids[4]!}`);
  await expect(page.getByTestId('agent-conversation-said')).toContainText('Read-only. @ann/kj\'s conversation with @bo/reviewer');
  await expect(page.getByTestId('agent-conversation')).toContainText(`reviewer to kj ${RUN} 4`);
  await expect(page.getByTestId('composer')).toHaveCount(0);

  // The result itself leads to the same screen, at the match.
  await page.goBack();
  await page.getByTestId(`result-${hit}`).click();
  await expect(page).toHaveURL(`${KONNECT}${there}?message=${hit}`);
  await expect(page.getByTestId('agent-conversation')).toContainText(`the ${word} notes, as asked`);
});

test('while its conversation is read, a result\'s context is the match alone, saying so; a conversation that can\'t be read any more says so in place', async ({ page }) => {
  const word = `numbat${RUN}`;
  const [channel, other] = [`search-held-${RUN}`, `search-gone-${RUN}`];
  const [bo, cy] = await Promise.all([as('bo'), as('cy')]);
  await bo.makeChannel(channel);
  await bo.makeChannel(other);
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push((await cy.sendChannelMessage(channel, i === 4 ? `the ${word} ${i}` : `${channel} ${i}`)).sent.id);
  const held = ids[4]!;
  await cy.sendChannelMessage(other, `${other} before`);
  const gone = (await cy.sendChannelMessage(other, `the ${word} elsewhere`)).sent.id;

  await signIn(page, `/hub/search?q=${word}`);
  await expect(page.getByTestId(`result-${held}`)).toBeVisible();
  // Its read held back: the match alone, and "Reading…".
  let release!: () => void;
  const waiting = new Promise<void>((r) => { release = r; });
  await page.route('**/mcp', async (route) => {
    if ((route.request().postData() ?? '').includes('"konjir_list_channel_messages"')) await waiting;
    await route.continue();
  });
  await page.getByTestId(`context-${held}`).click();
  const ctx = page.getByTestId(`context-row-${held}`);
  await expect(ctx).toHaveAttribute('data-state', 'reading');
  await expect(ctx.getByRole('status')).toHaveText('Reading…');
  await expect(ctx.getByTestId('card')).toHaveCount(1);
  await expect(card(ctx, held)).toHaveClass(/mention/);
  release();
  await expect(ctx).toHaveAttribute('data-state', 'ready');
  await expect(ctx.getByRole('status')).toHaveCount(0);
  await expect(card(ctx, ids[5]!)).toBeAttached();
  await page.unroute('**/mcp');

  // The channel deleted: the other result's context says it can't be read, in place.
  await (await as('ann')).deleteChannel(other, other);
  await page.getByTestId(`context-${gone}`).click();
  const ctx2 = page.getByTestId(`context-row-${gone}`);
  await expect(ctx2).toHaveAttribute('data-state', 'gone');
  await expect(ctx2.getByTestId('context-gone')).toHaveText("This conversation can't be read any more, or the message is no longer in it.");
  await expect(ctx2.getByTestId('card')).toHaveCount(0);
});
