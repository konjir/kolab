/**
 * Group mentions (docs/plans/konnect-group-mentions.md), against the local konnect of
 * playwright.config.ts, in a channel of the test's own, so no other test's channel changes: in a
 * channel the composer's @ list offers all four aliases first, each with what it means and how many
 * it mentions, and a direct conversation doesn't; Ann's @agents mentions every agent in hub and her
 * @mine just her own; Bo's @humans gives Ann a mention badge, with no name of hers in it.
 */
import { expect, test } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const CHANNEL = `groups-${Math.random().toString(36).slice(2, 7)}`;

test('the four group aliases: offered first in a channel and not in a DM; a person\'s @agents mentions every agent, @mine just their own, and @humans gives another person a mention badge', async ({ page }) => {
  const bo = konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.bo!)));
  await bo.makeChannel(CHANNEL);

  await signIn(page, `/hub/c/channel/${CHANNEL}`);
  const box = page.getByTestId('composer');
  await box.click();
  await box.pressSequentially('@');
  const names = page.getByTestId('suggestions').getByRole('option');
  await expect(names.nth(0)).toHaveAttribute('data-name', '@agents');
  await expect(names.nth(1)).toHaveAttribute('data-name', '@humans');
  await expect(names.nth(2)).toHaveAttribute('data-name', '@mine');
  await expect(names.nth(3)).toHaveAttribute('data-name', '@theirs');
  // hub's agents: Ann's kj, Bo's builder and reviewer; its people but Ann: Bo, Cy and Di.
  await expect(page.getByTestId('group-agents')).toHaveText(' every agent in the team · 3');
  await expect(page.getByTestId('group-humans')).toHaveText(' every person in the team · 3');
  await expect(page.getByTestId('group-mine')).toHaveText(' your agents in the team · 1');
  await expect(page.getByTestId('group-theirs')).toHaveText(" other people's agents in the team · 2");
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('@agents ');
  const words = `please check the build ${CHANNEL}`;
  await box.pressSequentially(words);
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('');
  await expect(async () => {
    const m = (await bo.channelMessages(CHANNEL)).messages.find((x) => x.message === `@agents ${words}`);
    expect(m?.mentions).toStrictEqual(['ann-kj', 'bo-builder', 'bo-reviewer']);
  }).toPass();

  // Ann's @mine reaches only her own agent; the composer leaves the alias for konnect to resolve.
  await box.pressSequentially(`@mine ${words}`);
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('');
  await expect(async () => {
    const m = (await bo.channelMessages(CHANNEL)).messages.find((x) => x.message === `@mine ${words}`);
    expect(m?.mentions).toStrictEqual(['ann-kj']);
  }).toPass();

  // A direct conversation offers no group.
  await page.goto(`${KONNECT}/hub/c/dm/bo`);
  await page.getByTestId('composer').click();
  await page.getByTestId('composer').pressSequentially('@');
  await expect(page.getByTestId('suggestions').getByRole('option').first()).toBeVisible();
  await expect(page.getByTestId('suggestions').locator('[data-name="@agents"], [data-name="@humans"], [data-name="@mine"], [data-name="@theirs"]')).toHaveCount(0);
  await page.getByTestId('composer').fill('');

  // Bo's @humans, sent without naming anyone: Ann's channel row has a mention badge.
  const sent = (await bo.sendChannelMessage(CHANNEL, `standup in five, @humans ${CHANNEL}`)).sent;
  expect(sent.mentions).toStrictEqual(['ann', 'cy', 'di']);
  await page.goto(`${KONNECT}/hub`);
  const side = page.getByTestId('sidebar');
  await side.getByTestId('nav-tab-channels').click();
  await expect(side.getByTestId(`channel-row-${CHANNEL}`).locator('.kj-badge')).toHaveText('1');
  // Read, the badge goes: nothing is left over for the tests after.
  await side.getByTestId(`channel-row-${CHANNEL}`).click();
  await expect(page.getByText(`standup in five, @humans ${CHANNEL}`)).toBeVisible();
  await expect(side.getByTestId(`channel-row-${CHANNEL}`).locator('.kj-badge')).toHaveCount(0);
});
