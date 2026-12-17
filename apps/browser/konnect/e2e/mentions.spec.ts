/**
 * Mentions (src/routes/[team=team]/mentions), against the local konnect of playwright.config.ts:
 * Ann is in ops, Ed's team. Ed mentions Ann in a channel of its own, so no other test's channel
 * changes, and sends her direct messages between them, each an implied mention; the list, Activity's
 * list view, holds them all, newest first, a page at a time, virtualized, and a row opens its
 * conversation at the message.
 */
import { expect, test } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const ed = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken((seeded() as ReturnType<typeof seeded> & { ops: { tokens: { ed: string } } }).ops.tokens.ed)));

test('every mention of you and direct message to you, read or not, newest first, paged as you scroll and virtualized; a row opens its conversation at it', async ({ page }) => {
  const api = await ed();
  await api.makeChannel('mentions-e2e');
  const sent: string[] = [];
  for (let i = 1; i <= 70; i++) {
    sent.push(i % 10 === 5
      ? (await api.sendMessage('ann', `direct ${i}`)).sent.id
      : (await api.sendChannelMessage('mentions-e2e', `@ann mention ${i}`, { mentions: ['ann'] })).sent.id);
  }

  await signIn(page, '/ops/activity');
  await page.getByTestId('view-list').click();
  await expect(page).toHaveURL(`${KONNECT}/ops/mentions`);
  const list = page.getByTestId('mentions-list');
  await expect(page.getByTestId(`mention-${sent[69]}`)).toContainText('mention 70');
  await expect(page.getByTestId(`mention-${sent[69]}`)).toContainText('in #mentions-e2e');
  // A direct message, in its place among them: the newest first, each above the one sent before it.
  await expect(page.getByTestId(`mention-${sent[64]}`)).toContainText('direct 65');
  await expect(page.getByTestId(`mention-${sent[64]}`)).toContainText('to you');
  const order = await page.locator('[data-index]').evaluateAll((rows) => rows.toSorted((a, b) => Number((a as HTMLElement).dataset.index) - Number((b as HTMLElement).dataset.index))
    .map((r) => r.querySelector('[data-testid^=mention-]')!.getAttribute('data-testid')!.slice('mention-'.length)));
  expect(order).toStrictEqual(sent.toReversed().slice(0, order.length));
  await page.getByTestId(`mention-${sent[64]}`).click();
  await expect(page).toHaveURL(`${KONNECT}/ops/c/dm/ed?message=${sent[64]}`);
  await page.goBack();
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
