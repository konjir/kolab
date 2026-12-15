/**
 * Mentions (src/routes/[team=team]/mentions), against the local konnect of playwright.config.ts:
 * Ann is in ops, Ed's team. Ed mentions Ann in a channel of its own, so no other test's channel
 * changes; the list, from Activity, holds them all, newest first, a page at a time, virtualized,
 * and a row opens its channel at the message.
 */
import { expect, test } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const ed = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken((seeded() as ReturnType<typeof seeded> & { ops: { tokens: { ed: string } } }).ops.tokens.ed)));

test('every mention of you, read or not, newest first, paged as you scroll and virtualized; a row opens the channel at it', async ({ page }) => {
  const api = await ed();
  await api.makeChannel('mentions-e2e');
  const sent: string[] = [];
  for (let i = 1; i <= 70; i++) sent.push((await api.sendChannelMessage('mentions-e2e', `@ann mention ${i}`, { mentions: ['ann'] })).sent.id);

  await signIn(page, '/ops/activity');
  await page.getByTestId('all-mentions').click();
  await expect(page).toHaveURL(`${KONNECT}/ops/mentions`);
  const list = page.getByTestId('mentions-list');
  await expect(page.getByTestId(`mention-${sent[69]}`)).toContainText('mention 70');
  await expect(page.getByTestId(`mention-${sent[69]}`)).toContainText('in #mentions-e2e');
  // Scrolled to its end: the second page is read, and only the rows near the screen are in the page.
  await expect(async () => {
    await list.evaluate((s) => { s.scrollTop = s.scrollHeight; });
    await expect(list).toHaveAttribute('data-count', '70', { timeout: 500 });
  }).toPass();
  expect(await list.locator('[data-index]').count()).toBeLessThan(70);
  // The oldest, at the end once the last page is in.
  await expect(async () => {
    await list.evaluate((s) => { s.scrollTop = s.scrollHeight; });
    await expect(page.getByTestId(`mention-${sent[0]}`)).toBeVisible({ timeout: 500 });
  }).toPass();
  await page.getByTestId(`mention-${sent[0]}`).click();
  await expect(page).toHaveURL(`${KONNECT}/ops/c/channel/mentions-e2e?message=${sent[0]}`);
});
