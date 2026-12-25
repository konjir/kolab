/**
 * Adding and deleting channels, and clearing a conversation with an agent
 * (docs/plans/konnect-channel-and-chat-removal.md), against the local server
 * (apps/server/scripts/konnect-local.ts: hub is Ann's, with Bo, and Ann's agent ann-kj). New
 * channel from Home's +, its name checked as it is typed; Create #name from the composer's picker;
 * Delete channel… with konnect's counts and the typed name, a second window's sidebar losing the
 * channel live and its open conversation saying so, Undo, and Deleted channels' Restore and Delete
 * now; and a conversation with Ann's agent cleared from its row, from its header and from the
 * agent's page, with Show earlier messages.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const as = async (who: string) => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens[who]!)));
/** This run's mark, in the names the tests make, so a test run again finds its own. */
const RUN = Math.random().toString(36).slice(2, 7);
const DESK = { width: 1280, height: 820 };

let ann: BrowserContext;
test.beforeAll(async ({ browser }) => {
  // After the suite's other files, a sign-in can wait on the server's letting go of their streams: more time than a test's.
  test.setTimeout(120_000);
  await (await as('bo')).makeChannel(`room-${RUN}`);
  ann = await browser.newContext();
  const first = await ann.newPage();
  await signIn(first, '/hub');
  // Closed, so its live stream leaves room for the tests' pages (a browser holds six connections to a host).
  await first.close();
});
test.afterAll(async () => { await ann.close(); });
const opened: Page[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((p) => p.close())); });
async function open(path: string, size = DESK) {
  const page = await ann.newPage();
  opened.push(page);
  await page.setViewportSize(size);
  await page.goto(`${KONNECT}${path}`);
  await expect(page.getByTestId('shell')).toBeVisible();
  return page;
}

test('New channel from the + on Channels: the name made valid as it is typed, a clash said before Create, and Create opens it', async () => {
  const page = await open('/hub');
  const side = page.getByTestId('sidebar');
  await side.getByTestId('nav-tab-channels').click();
  await side.getByTestId('new-channel-open-sheet').click();
  const sheet = page.getByTestId('new-channel-sheet');
  await expect(sheet).toBeVisible();
  const field = sheet.getByTestId('new-channel-name');
  await field.fill('General');
  await expect(sheet.getByTestId('new-channel-check')).toContainText('#general already exists');
  await expect(sheet.getByTestId('new-channel-open')).toBeVisible();
  await expect(sheet.getByTestId('new-channel-create')).toBeDisabled();
  await field.fill(`Launch Plans ${RUN}!`);
  await expect(sheet.getByTestId('new-channel-check')).toContainText(`It will be #launch-plans-${RUN}`);
  await sheet.getByTestId('new-channel-create').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/launch-plans-${RUN}`);
  await expect(side.getByTestId(`channel-row-launch-plans-${RUN}`)).toBeVisible();
});

test('Create #name, the picker\'s last row when no channel is called that, makes the channel and puts #name in the message', async () => {
  const page = await open(`/hub/c/channel/room-${RUN}`);
  const field = page.getByTestId('composer');
  await field.click();
  await field.pressSequentially(`see #ideas-${RUN}`);
  const create = page.getByTestId('item-create-channel');
  await expect(create).toContainText(`Create #ideas-${RUN}`);
  await create.click();
  await expect(field).toHaveValue(`see #ideas-${RUN} `);
  expect((await (await as('bo')).channels()).channels.map((c) => c.channel)).toContain(`ideas-${RUN}`);
});

test('Delete channel… says what will go, wants the name typed, takes it from a second window live, and Undo and Deleted channels bring it back', async () => {
  const name = `old-${RUN}`;
  const bo = await as('bo');
  await bo.makeChannel(name);
  await bo.sendChannelMessage(name, 'the old plan');
  await bo.sendChannelMessage(name, 'and its notes');
  await (await as('ann')).follow(name);

  // A second window, in the channel.
  const other = await open(`/hub/c/channel/${name}`);
  await expect(other.getByTestId('message').filter({ hasText: 'the old plan' })).toBeVisible();
  await expect(other.getByTestId('sidebar').getByTestId(`channel-row-${name}`)).toBeVisible();

  const page = await open(`/hub/details/${name}`);
  await page.getByTestId('delete-channel').click();
  const dialog = page.getByTestId('delete-channel-dialog');
  await expect(dialog.getByTestId('delete-channel-counts')).toContainText('2 messages will be deleted for everyone. A team owner can restore it until');
  await expect(dialog.getByTestId('delete-channel-confirm')).toBeDisabled();
  await dialog.getByTestId('delete-channel-name').fill('old');
  await expect(dialog.getByTestId('delete-channel-confirm')).toBeDisabled();
  await dialog.getByTestId('delete-channel-name').fill(name);
  await dialog.getByTestId('delete-channel-confirm').click();
  await expect(page).toHaveURL(`${KONNECT}/hub`);
  await expect(page.getByTestId('toast-deleted')).toContainText(`Deleted #${name}.`);

  // Gone from the other window at once: its sidebar, and the conversation it had open.
  await expect(other.getByTestId('sidebar').getByTestId(`channel-row-${name}`)).toHaveCount(0);
  await expect(other.getByTestId('channel-deleted')).toContainText(`#${name} was deleted`);
  await expect(other.getByTestId('composer')).toHaveCount(0);

  // Undo restores it, whole.
  await page.getByTestId('toast-action').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/${name}`);
  await expect(page.getByTestId('message').filter({ hasText: 'and its notes' })).toBeVisible();
  await expect(other.getByTestId('sidebar').getByTestId(`channel-row-${name}`)).toBeVisible();

  // Deleted again, then restored from Deleted channels, in the team menu; and deleted for good.
  await (await as('ann')).deleteChannel(name, name);
  await page.getByTestId('team-switcher').first().click();
  await page.getByTestId('deleted-channels-link').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/deleted-channels`);
  const row = page.getByTestId(`deleted-channel-${name}`);
  await expect(row).toContainText('2 messages · deleted by you · purged');
  await row.getByTestId(`restore-${name}`).click();
  await expect(page.getByTestId('deleted-channels-said')).toContainText(`Restored #${name}.`);
  await expect(row).toHaveCount(0);
  await (await as('ann')).deleteChannel(name, name);
  await page.reload();
  await page.getByTestId(`purge-${name}`).click();
  await page.getByTestId('ask-yes').click();
  await expect(page.getByTestId('deleted-channels-said')).toContainText(`Deleted #${name} for good.`);
  await expect(page.getByTestId(`deleted-channel-${name}`)).toHaveCount(0);
  // Its name is free again.
  expect(await (await as('bo')).checkChannelName(name)).toStrictEqual({ channel: name, free: true });
});

test('a conversation with Ann\'s agent, cleared from its row in Chats, from its header and from the agent\'s page: it starts empty for her, and Show earlier messages greys what was before', async () => {
  const k = await as('ann');
  await k.sendMessage('ann-kj', `first ask ${RUN}`);
  await k.sendMessage('ann-kj', `second ask ${RUN}`);
  const page = await open('/hub');
  const side = page.getByTestId('sidebar');
  await side.getByTestId('nav-tab-chats').click();
  // The row is drawn from the team's members before her conversations are read, and only a row with
  // a conversation offers this: asked again until it does.
  const dialog = page.getByTestId('clear-conversation-dialog').first();
  await expect(async () => {
    await side.getByTestId('dm-row-ann-kj').click({ button: 'right' });
    await expect(dialog).toContainText('Clear your conversation with', { timeout: 1_000 });
  }).toPass();
  await expect(dialog.getByTestId('clear-agent-too')).toBeChecked();
  await dialog.getByTestId('clear-conversation-confirm').click();
  await expect(page.getByTestId('toast-cleared')).toBeVisible();
  expect((await k.directMessages('ann-kj')).messages).toStrictEqual([]);

  await page.goto(`${KONNECT}/hub/c/dm/ann-kj`);
  await expect(page.getByTestId('cleared-note')).toContainText('You cleared this conversation on');
  await expect(page.getByTestId('message')).toHaveCount(0);
  await page.getByTestId('show-earlier').click();
  const earlier = page.getByTestId('message').filter({ hasText: `ask ${RUN}` });
  await expect(earlier).toHaveCount(2);
  await expect(earlier.first()).toHaveClass(/cleared/);
  // A cleared message, shown again, has no link to share: its link would open the conversation without it.
  await earlier.first().locator('.msg').hover();
  await expect(earlier.first().getByTestId('reply')).toBeVisible();
  await expect(earlier.first().getByTestId('share')).toHaveCount(0);

  // Sent with them shown, a message is there once they are hidden, too; and sent then, once they are
  // shown: with no live stream, whose signal would have each read again whatever sending did.
  const quiet = await ann.newPage();
  await quiet.route(`${KONNECT}/mcp`, (route) => (route.request().postData()?.includes('subscriptions/listen') ? route.abort() : route.continue()));
  await quiet.goto(`${KONNECT}/hub/c/dm/ann-kj`);
  const messages = quiet.getByTestId('message');
  const before = messages.filter({ hasText: `ask ${RUN}` });
  const show = async () => { await quiet.getByTestId('show-earlier').click(); await expect(before).toHaveCount(2); };
  const hide = async () => { await quiet.getByTestId('hide-earlier').click(); await expect(before).toHaveCount(0); };
  const send = async (text: string) => {
    await quiet.getByTestId('composer').fill(`${text} ${RUN}`);
    await quiet.getByTestId('send').click();
    await expect(messages.filter({ hasText: text })).toHaveCount(1);
    // Long enough for what sending reads to be read.
    await quiet.waitForTimeout(1_000);
    await expect(messages.filter({ hasText: text })).not.toContainText('Sending…');
  };
  // Each way read once, so neither is read again for being new.
  await show();
  await hide();
  await show();
  await send('while shown');
  await hide();
  await expect(messages.filter({ hasText: 'while shown' })).toHaveCount(1);
  await send('while hidden');
  await show();
  await expect(messages.filter({ hasText: 'while hidden' })).toHaveCount(1);
  await quiet.close();

  // The header's menu offers the same, from the conversation.
  await k.sendMessage('ann-kj', `third ask ${RUN}`);
  await page.getByTestId('conversation-menu-open').click();
  await page.getByTestId('clear-conversation').click();
  await page.getByTestId('clear-conversation-dialog').last().getByTestId('clear-conversation-confirm').click();
  await expect(page.getByTestId('cleared-note')).toContainText('Show earlier messages');
  await expect(page.getByTestId('message')).toHaveCount(0);

  // And the agent's own page, among what she does with it, while there is a conversation to clear.
  await k.sendMessage('ann-kj', `fourth ask ${RUN}`);
  await page.goto(`${KONNECT}/hub/agent/ann-kj`);
  await page.getByTestId('agent-actions').getByTestId('clear-conversation').click();
  const fromPage = page.getByTestId('clear-conversation-dialog').last();
  await expect(fromPage).toContainText('Clear your conversation with @ann/kj?');
  await expect(fromPage.getByTestId('clear-agent-too')).toBeChecked();
  await fromPage.getByTestId('clear-conversation-confirm').click();
  await expect(page.getByTestId('toast-cleared').last()).toBeVisible();
  expect((await k.directMessages('ann-kj')).messages).toStrictEqual([]);
});
