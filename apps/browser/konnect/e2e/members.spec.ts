/**
 * The team's people (src/routes/[team=team]/members), against the local konnect of
 * playwright.config.ts: Ann owns hub, with Bo, Cy and Di and their agents; GitHub's stand-in finds
 * the accounts ann and eve; Fay owns den, which Ann isn't in.
 */
import { expect, test } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

/** den's seed (apps/server/scripts/konnect-local.ts): Fay's session there. */
const den = () => (seeded() as ReturnType<typeof seeded> & { den: { tokens: { fay: string } } }).den;
const fay = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(den().tokens.fay)));

test('the owner sees every member, owner or member, and their agents, invites someone by their GitHub username, sees it waiting, and withdraws it', async ({ page }) => {
  await signIn(page, '/hub');
  // From the team menu.
  await page.getByTestId('team-switcher').first().click();
  await page.getByTestId('team-members').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/members`);
  const list = page.getByTestId('member-list');
  await expect(list.getByTestId('standing-ann')).toHaveText(/^Owner/);
  await expect(list.getByTestId('standing-bo')).toHaveText(/^Member/);
  await expect(list.getByTestId('member-bo-builder')).toContainText('@bo/builder');
  await expect(list.getByTestId('member-ann-kj')).toContainText('Your agent');
  // The owner removes others, never herself; anyone removes an agent of their own, and only theirs.
  await expect(list.getByTestId('remove-bo')).toBeVisible();
  await expect(list.getByTestId('remove-ann')).toHaveCount(0);
  await expect(list.getByTestId('remove-ann-kj')).toBeVisible();
  await expect(list.getByTestId('remove-bo-builder')).toHaveCount(0);

  await expect(page.getByTestId('invitations')).toContainText('None waiting.');
  await page.getByTestId('invite').fill('@eve');
  await page.getByTestId('send-invite').click();
  await expect(page.getByTestId('members-said')).toContainText('Invited eve');
  await expect(page.getByTestId('invitation-eve')).toContainText('invited by ann');
  // A name with no account is refused as konnect says it, and nothing is invited.
  await page.getByTestId('invite').fill('nobody-here-at-all');
  await page.getByTestId('send-invite').click();
  await expect(page.getByTestId('members-problem')).toContainText('No GitHub account nobody-here-at-all');

  await page.getByTestId('withdraw-eve').click();
  await expect(page.getByTestId('ask')).toContainText('Withdraw eve\'s invitation?');
  await page.getByTestId('ask-yes').click();
  await expect(page.getByTestId('members-said')).toContainText('Withdrew eve\'s invitation.');
  await expect(page.getByTestId('invitation-eve')).toHaveCount(0);
  await expect(page.getByTestId('invitations')).toContainText('None waiting.');
});

test('People, Notifications and a person\'s page are under no tab: Back leads to the team\'s home on a phone, and at a desk the sidebar is it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signIn(page, '/hub');
  for (const [address, screen] of [['/hub/members', 'members'], ['/hub/notifications', 'notifications'], ['/hub/profile/bo', 'profile']] as const) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${KONNECT}${address}`);
    await expect(page.getByTestId(screen)).toBeVisible();
    await expect(page.getByTestId('sidebar').locator('.foot [aria-current="page"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(`${KONNECT}/hub`);
    await expect(page.getByTestId('tab-home')).toHaveAttribute('aria-current', 'page');
  }
});

test('an invitation to Ann waits in her team menu; she joins, sees the team\'s people as a member, and the owner removes her', async ({ page }) => {
  const owner = await fay();
  const { invited } = await owner.invite(['ann']);
  expect(invited.map((i) => i.account)).toStrictEqual(['ann']);
  try {
    await signIn(page, '/hub');
    await page.getByTestId('team-switcher').first().click();
    await expect(page.getByTestId('invitation-den')).toContainText('fay invited you to den');
    await page.getByTestId('accept-den').click();
    await expect(page).toHaveURL(`${KONNECT}/den`);

    // A member, not the owner: no inviting, no invitations, no removing anyone.
    await page.goto(`${KONNECT}/den/members`);
    await expect(page.getByTestId('members')).toContainText('fay owns den');
    await expect(page.getByTestId('member-list').getByTestId('standing-fay')).toHaveText(/^Owner/);
    await expect(page.getByTestId('member-list').getByTestId('standing-ann')).toHaveText(/^Member/);
    await expect(page.getByTestId('invite')).toHaveCount(0);
    await expect(page.getByTestId('invitations')).toHaveCount(0);
    await expect(page.getByTestId('remove-fay')).toHaveCount(0);
  } finally {
    // Out of den again, so the other tests see Ann's teams as seeded.
    await owner.removeMember('ann').catch(() => undefined);
    for (const i of (await owner.invitations()).invitations) await owner.withdrawInvitation(i.id);
  }
});
