/**
 * Home's two tabs, Chats and Channels (src/lib/Home.svelte, NavTabs.svelte), at a desk's width,
 * where Home is the sidebar, against the local konnect of playwright.config.ts: Bo writes to Ann and
 * mentions her in a channel of his own, so no other test's channel changes. Chats is shown first; the
 * arrow keys move between the tabs; the hidden tab has a dot while something in it is unread; the
 * choice is kept for the team; and opening a conversation from elsewhere shows the tab that holds it.
 */
import { expect, test } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const CHANNEL = 'navtabs-e2e';

test('Chats and Channels: arrow keys, a dot on the hidden tab, the choice kept, and the tab of what is open', async ({ page }) => {
  const bo = konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.bo!)));
  await bo.makeChannel(CHANNEL);
  await bo.sendChannelMessage(CHANNEL, `@ann have a look, ${Date.now()}`, { mentions: ['ann'] });
  await bo.sendMessage('ann', `the tabs, ${Date.now()}`);

  await signIn(page, '/hub');
  const side = page.getByTestId('sidebar');
  const chats = side.getByTestId('nav-tab-chats');
  const channels = side.getByTestId('nav-tab-channels');

  // Chats first: everyone Ann can message; the channels hidden, with a dot for the mention among them.
  await expect(side.getByRole('tablist', { name: 'Conversations' })).toBeVisible();
  await expect(chats).toHaveAttribute('aria-selected', 'true');
  await expect(channels).toHaveAttribute('aria-selected', 'false');
  await expect(side.getByRole('tabpanel', { name: 'Chats' }).getByTestId('dm-row-bo')).toBeVisible();
  await expect(side.getByTestId(`channel-row-${CHANNEL}`)).toHaveCount(0);
  await expect(channels).toHaveAttribute('data-unread', 'alert');
  await expect(chats).not.toHaveAttribute('data-unread');

  // One Tab stop; the arrow keys move between the tabs and choose them.
  await chats.focus();
  await page.keyboard.press('ArrowRight');
  await expect(channels).toBeFocused();
  await expect(channels).toHaveAttribute('aria-selected', 'true');
  await expect(channels).toHaveAttribute('tabindex', '0');
  await expect(chats).toHaveAttribute('tabindex', '-1');
  await expect(side.getByRole('tabpanel', { name: 'Channels' }).getByTestId(`channel-row-${CHANNEL}`)).toBeVisible();
  await expect(side.getByTestId('browse-channels')).toBeVisible();
  await expect(side.getByTestId('dm-row-bo')).toHaveCount(0);
  // Now Bo's direct message, unread, is what is hidden.
  await expect(chats).toHaveAttribute('data-unread', 'alert');
  await page.keyboard.press('ArrowLeft');
  await expect(chats).toBeFocused();
  await expect(chats).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(channels).toHaveAttribute('aria-selected', 'true');

  // Kept for hub, across a reload.
  await page.reload();
  await expect(channels).toHaveAttribute('aria-selected', 'true');
  await expect(side.getByTestId(`channel-row-${CHANNEL}`)).toBeVisible();

  // Opening Bo's DM from Chats, then a channel from the finder: the sidebar shows the tab that holds it.
  await chats.click();
  await side.getByTestId('dm-row-bo').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/bo`);
  await expect(chats).toHaveAttribute('aria-selected', 'true');
  await expect(chats).not.toHaveAttribute('data-unread');
  await side.getByTestId('finder-open').click();
  await page.getByTestId('finder-field').fill('general');
  await page.getByTestId('finder-field').press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
  await expect(channels).toHaveAttribute('aria-selected', 'true');
  await expect(side.getByTestId('channel-row-general')).toHaveAttribute('aria-current', 'page');

  // Choosing Chats while the channel stays open is left alone; going to it by its address shows Channels again.
  await chats.click();
  await expect(chats).toHaveAttribute('aria-selected', 'true');
  await expect(side.getByTestId('dm-row-bo')).toBeVisible();
  await page.goto(`${KONNECT}/hub/c/channel/${CHANNEL}`);
  await expect(channels).toHaveAttribute('aria-selected', 'true');
  await expect(side.getByTestId(`channel-row-${CHANNEL}`)).toHaveAttribute('aria-current', 'page');
});
