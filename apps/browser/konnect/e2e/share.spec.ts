/**
 * A message's Share (src/lib/MessageList.svelte, share.ts), against the local konnect of
 * playwright.config.ts, signed in as Ann: it copies the message's own address, which opens the
 * conversation at that message, and on a phone it is in the long-press sheet, where it hands the
 * link to the system's share sheet if the browser has one. A DM's link names who shared it, so it
 * leads whoever opens it to the conversation as they have it: the other side to theirs, an agent's
 * owner to the agent's, and anyone else is told it isn't theirs to read.
 */
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const RUN = Math.random().toString(36).slice(2, 7);
/** The tests' own channel. */
const CHANNEL = `share-${RUN}`;
const ROOM = `/hub/c/channel/${CHANNEL}`;
const as = async (who: string) => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens[who]!)));
const reviewer = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken((seeded() as ReturnType<typeof seeded> & { agents: Record<string, string> }).agents['bo-reviewer']!)));

const row = (page: Page, id: string) => page.getByTestId('message-list').locator(`[data-id="${id}"]`);
const said = (page: Page) => page.getByTestId('copied');
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
/** The conversation is open at the message `id`: placed, the message marked, and none said to be missing. */
async function openedAt(page: Page, id: string) {
  await expect(page.getByTestId('message-list')).toHaveAttribute('data-placed', 'true');
  await expect(row(page, id)).toHaveClass(/\bmarked\b/);
  await expect(row(page, id)).toBeInViewport();
  await expect(page.getByTestId('missing')).toHaveCount(0);
}

let ann: BrowserContext;
let phone: BrowserContext | undefined;
/** Two of Bo's messages in the tests' channel. */
let first: string;
let second: string;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const bo = await as('bo');
  await bo.makeChannel(CHANNEL);
  first = (await bo.sendChannelMessage(CHANNEL, `The plan is in the doc ${RUN}`)).sent.id;
  second = (await bo.sendChannelMessage(CHANNEL, `And the dates are final ${RUN}`)).sent.id;
  // One sign-in for them all: the server takes only so many a minute, across the whole suite.
  ann = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ann.newPage();
  await signIn(page, ROOM);
  await page.close();
});
test.afterAll(async () => { await ann.close(); await phone?.close(); });
const opened: Page[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((p) => p.close())); });
async function open(path: string, context = ann, before?: (page: Page) => Promise<unknown>) {
  const page = await context.newPage();
  opened.push(page);
  await before?.(page);
  await page.goto(`${KONNECT}${path}`);
  await expect(page.getByTestId('shell')).toBeVisible();
  return page;
}

test('Share on a message copies its link, which opens the conversation at that message, whatever was open when it was shared', async () => {
  // Opened at one message, with the Pins panel beside it: the link is to the message shared, and to nothing else.
  const page = await open(`${ROOM}?message=${first}&pins=${encodeURIComponent(`#${CHANNEL}`)}`);
  await openedAt(page, first);
  await row(page, second).locator('.msg').hover();
  const share = row(page, second).getByTestId('share');
  await expect(share).toHaveAccessibleName('Share');
  await share.click();
  await expect(said(page)).toHaveText('Link copied');
  const link = `${KONNECT}${ROOM}?message=${second}`;
  expect(await clipboard(page)).toBe(link);

  await page.goto(link);
  await expect(page).toHaveURL(link);
  await openedAt(page, second);
  await expect(row(page, first)).not.toHaveClass(/\bmarked\b/);

  // By the keyboard too: the row's actions are reached with Tab from the row.
  await row(page, first).locator('.msg').focus();
  await row(page, first).getByTestId('share').focus();
  await page.keyboard.press('Enter');
  await expect(said(page)).toHaveText('Link copied');
  expect(await clipboard(page)).toBe(`${KONNECT}${ROOM}?message=${first}`);
});

test('a DM\'s link names who shared it: it opens their own conversation there, and the other side\'s as they have it', async () => {
  const id = (await (await as('bo')).sendMessage('ann', `Can you read the plan? ${RUN}`)).sent.id;
  const page = await open('/hub/c/dm/bo');
  await row(page, id).locator('.msg').hover();
  await row(page, id).getByTestId('share').click();
  await expect(said(page)).toHaveText('Link copied');
  const link = `${KONNECT}/hub/c/dm/bo?message=${id}&and=ann`;
  expect(await clipboard(page)).toBe(link);

  // Her own link is her conversation with Bo, at the message.
  await page.goto(link);
  await openedAt(page, id);
  await expect(page).toHaveURL(link);

  // The link Bo would share of the same message, from his conversation with her, leads her to hers with him.
  await page.goto(`${KONNECT}/hub/c/dm/ann?message=${id}&and=bo`);
  await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/bo?message=${id}`);
  await openedAt(page, id);
  await expect(page.getByTestId('conversation-title')).toHaveText('bo');
});

test('a link to a message in a conversation that isn\'t hers says so, and shows her own with that member', async () => {
  const theirs = (await (await as('bo')).sendMessage('cy', `Between us two ${RUN}`)).sent.id;
  const link = `${KONNECT}/hub/c/dm/bo?message=${theirs}&and=cy`;
  const page = await open(link.slice(KONNECT.length));
  await expect(page.getByTestId('missing')).toHaveText('This link says its message is in cy\'s conversation with bo, which isn\'t yours to read: here is your own with bo.');
  await expect(page).toHaveURL(link);
  await expect(page.getByTestId('message-list')).toHaveAttribute('data-placed', 'true');
  await expect(page.getByTestId('conversation')).not.toContainText(`Between us two ${RUN}`);

  // One that names nobody in the team, or only the member it is with, says just that the message isn't here.
  for (const and of [`nobody-${RUN}`, 'bo']) {
    await page.goto(`${KONNECT}/hub/c/dm/bo?message=${theirs}&and=${and}`);
    await expect(page.getByTestId('missing')).toHaveText('The message this link is to isn\'t in this conversation: here is its newest.');
  }
});

test('a link to a message of her agent\'s conversation leads her to it under the agent, whichever side shared it; Share there gives that address', async () => {
  const id = (await (await reviewer()).sendMessage('ann-kj', `The review is done ${RUN}`)).sent.id;
  const there = `${KONNECT}/hub/agent/ann-kj/with/bo-reviewer?message=${id}`;
  // As the other side's DM would name it, and as her agent's own would.
  for (const link of [`/hub/c/dm/ann-kj?message=${id}&and=bo-reviewer`, `/hub/c/dm/bo-reviewer?message=${id}&and=ann-kj`]) {
    const page = await open(link);
    await expect(page).toHaveURL(there);
    await expect(page.getByTestId('agent-conversation-said')).toBeVisible();
    await openedAt(page, id);
    await page.close();
  }
  // As the other agent's owner reads it, under their agent: hers is the other side.
  const page = await open(`/hub/agent/bo-reviewer/with/ann-kj?message=${id}`);
  await expect(page).toHaveURL(there);
  await openedAt(page, id);
  await expect(page.getByTestId('agent-conversation-not-yours')).toHaveCount(0);

  await row(page, id).locator('.msg').hover();
  await row(page, id).getByTestId('share').click();
  await expect(said(page)).toHaveText('Link copied');
  expect(await clipboard(page)).toBe(there);
});

test('on a phone, Share is in the long-press sheet: the system\'s share sheet where the browser has one, given the link alone; else the link is copied', async ({ browser }) => {
  phone = await browser.newContext({ ...devices['Pixel 7'], storageState: await ann.storageState(), permissions: ['clipboard-read', 'clipboard-write'] });
  const link = `${KONNECT}${ROOM}?message=${first}`;

  // A browser with a share sheet: it is given the link, and nothing is said to be copied.
  const withSheet = await open(ROOM, phone, (page) => page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'share', { configurable: true, writable: true, value: async (data: ShareData) => { (window as unknown as { shared: ShareData[] }).shared = [...((window as unknown as { shared?: ShareData[] }).shared ?? []), data]; } });
  }));
  await row(withSheet, first).locator('.msg').dispatchEvent('contextmenu');
  const sheet = withSheet.getByTestId('message-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('sheet-share')).toHaveText('Share…');
  await sheet.getByTestId('sheet-share').tap();
  await expect(sheet).toBeHidden();
  await expect.poll(() => withSheet.evaluate(() => (window as unknown as { shared?: ShareData[] }).shared)).toStrictEqual([{ url: link }]);
  await expect(said(withSheet)).toHaveCount(0);
  await withSheet.close();

  // One without: the sheet says what it does instead, and does it.
  const without = await open(ROOM, phone, (page) => page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'share', { configurable: true, writable: true, value: undefined });
  }));
  await row(without, first).locator('.msg').dispatchEvent('contextmenu');
  await expect(without.getByTestId('sheet-share')).toHaveText('Copy link');
  await without.getByTestId('sheet-share').tap();
  await expect(said(without)).toHaveText('Link copied');
  expect(await clipboard(without)).toBe(link);
});
