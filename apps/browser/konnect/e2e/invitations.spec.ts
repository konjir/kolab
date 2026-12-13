/**
 * Invitations by GitHub account, end to end, against the local konnect of playwright.config.ts:
 * Ann owns hub; Fay owns den; GitHub's stand-in knows eve and gus, who have never signed in.
 * konnect's web sign-in offers the invitations waiting for the account, and chooses no team for
 * someone new who has one; in the app, each waiting invitation is a card at the top of Home.
 */
import { expect, test } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn, startSignInAs } from './hosts.ts';

/** den's seed (apps/server/scripts/konnect-local.ts): Fay's session there. */
const den = () => (seeded() as ReturnType<typeof seeded> & { den: { tokens: { fay: string } } }).den;
const as = async (token: string) => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(token)));

test('an owner invites someone who has never signed in; their first sign-in shows it, accepts it and opens the team, where they send; the owner sees them among the people and DMs', async ({ page, browser }) => {
  await signIn(page, '/hub/members');
  await page.getByTestId('invite').fill('eve');
  await page.getByTestId('send-invite').click();
  await expect(page.getByTestId('invitation-eve')).toContainText('invited by ann');
  await expect(page.getByTestId('member-eve')).toHaveCount(0);

  const context = await browser.newContext();
  const eve = await context.newPage();
  try {
    await startSignInAs(eve, 'eve');
    // The invitation, as what it is, and nothing chosen for her: no team of her own unless she chooses one.
    await expect(eve.getByText('Invitations for eve')).toBeVisible();
    await expect(eve.getByText('Anyone on konnect can invite any Stub account.')).toBeVisible();
    await expect(eve.getByRole('listitem').filter({ hasText: 'konnect hub' })).toContainText('From Stub user ann, with Read.');
    await expect(eve.locator('input[name="team"]:checked')).toHaveCount(0);
    await expect(eve.getByText('You are a member of no team yet, and no team is chosen for you.')).toBeVisible();
    await eve.getByRole('button', { name: 'Accept and sign in' }).click();
    await expect(eve).toHaveURL(`${KONNECT}/hub`);
    await expect(eve.getByTestId('shell')).toHaveAttribute('data-team', 'hub');
    await expect(eve.getByTestId('invitation-cards')).toHaveCount(0);

    // A member at Read: she messages the owner.
    await eve.getByTestId('sidebar').getByTestId('dm-row-ann').click();
    await expect(eve).toHaveURL(`${KONNECT}/hub/c/dm/ann`);
    const hello = `Hello Ann, from Eve, ${Date.now()}`;
    await eve.getByTestId('composer').fill(hello);
    await eve.getByTestId('send').click();
    const sent = eve.getByTestId('message-list').getByTestId('message').filter({ hasText: hello });
    await expect(sent).toBeVisible();
    await expect(sent).not.toContainText('Not sent');

    // The owner's screens: her People list and DMs show Eve, the invitation settled, as they happen (the team's live updates).
    await expect(page.getByTestId('member-list').getByTestId('member-eve')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('member-list').getByTestId('standing-eve')).toHaveText(/^Member/);
    await expect(page.getByTestId('invitation-eve')).toHaveCount(0);
    await expect(page.getByTestId('sidebar').getByTestId('dm-row-eve')).toHaveAttribute('aria-label', 'eve, 1 unread');
    // And after a reload.
    await page.reload();
    await expect(page.getByTestId('member-list').getByTestId('member-eve')).toBeVisible();
    await expect(page.getByTestId('sidebar').getByTestId('dm-row-eve')).toHaveAttribute('aria-label', 'eve, 1 unread');
    await page.getByTestId('sidebar').getByTestId('dm-row-eve').click();
    await expect(page.getByTestId('message-list').getByTestId('message').filter({ hasText: hello })).toBeVisible();
  } finally {
    await context.close();
    // Out of hub again, so the other tests see its people as seeded.
    const ann = await as(seeded().tokens.ann!);
    await ann.removeMember('eve').catch(() => undefined);
    for (const i of (await ann.invitations()).invitations) await ann.withdrawInvitation(i.id);
  }
});

test('someone whose first sign-in made a team of their own accepts an invitation later, from the card at the top of their Home', async ({ browser }) => {
  const context = await browser.newContext();
  const gus = await context.newPage();
  const fay = await as(den().tokens.fay);
  try {
    // No invitation yet: a team of his own is what the page offers.
    await startSignInAs(gus, 'gus');
    await expect(gus.locator('input[name="team"][value="@new"]')).toBeChecked();
    await expect(gus.getByText('Invitations for gus')).toHaveCount(0);
    // No name is suggested for it: Allow with it empty asks for one, and his login isn't filled in.
    await expect(gus.getByLabel(/^The new team's name/)).toHaveValue('');
    await gus.getByRole('button', { name: 'Allow' }).click();
    await expect(gus.getByText('Name your new team')).toBeVisible();
    await gus.getByLabel(/^The new team's name/).fill('gus-lab');
    await gus.getByRole('button', { name: 'Allow' }).click();
    await expect(gus).toHaveURL(`${KONNECT}/gus-lab`);
    await expect(gus.getByTestId('invitation-cards')).toHaveCount(0);

    // Fay invites him; the card shows on his Home (here, at a desk's width, the sidebar) once konnect is asked again.
    const { invited } = await fay.invite(['gus']);
    expect(invited.map((i) => i.account)).toStrictEqual(['gus']);
    await gus.reload();
    const card = gus.getByTestId('invitation-card-den');
    await expect(card).toContainText('fay invited you to den');
    await expect(card.getByRole('button')).toHaveText(['Decline', 'Accept']);
    await expect(card).toContainText('Accept joins den as a member');
    // A dot on the team's tile while it waits; in the team menu, the invitation comes first.
    await expect(gus.getByTestId('invitation-dot')).toBeVisible();
    await expect(gus.getByTestId('team-switcher')).toHaveAttribute('aria-label', /1 invitation waiting/);
    await gus.getByTestId('team-switcher').click();
    const sheet = gus.getByTestId('team-switcher-sheet');
    await expect(sheet.locator('.k-section-title')).toHaveText(['Invitations', 'gus-lab', 'Switch teams']);
    await expect(sheet.getByTestId('invitation-den')).toContainText('fay invited you to den');
    await sheet.getByTestId('team-menu-done').click();
    await card.getByTestId('invitation-accept-den').click();
    await expect(gus).toHaveURL(`${KONNECT}/den`);
    await expect(gus.getByTestId('shell')).toHaveAttribute('data-team', 'den');
    await expect(gus.getByTestId('invitation-cards')).toHaveCount(0);
    await expect(gus.getByTestId('invitation-dot')).toHaveCount(0);
    expect((await fay.members()).members.map((m) => m.actor)).toContain('gus');
    // Still his own team's too.
    await gus.goto(`${KONNECT}/gus-lab`);
    await expect(gus.getByTestId('shell')).toHaveAttribute('data-team', 'gus-lab');
  } finally {
    await context.close();
    await fay.removeMember('gus').catch(() => undefined);
    for (const i of (await fay.invitations()).invitations) await fay.withdrawInvitation(i.id);
  }
});
