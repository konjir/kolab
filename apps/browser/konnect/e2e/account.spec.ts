/**
 * New team and Delete account, konnect's own app's two tools that had no screen
 * (konjir_make_team, konjir_delete_my_account), against the local konnect of playwright.config.ts
 * (apps/server/scripts/konnect-local.ts): Jo, a Konjir admin, makes teams; Ida makes none, and
 * owns nook with Cy in it; Uma is alone in her own team; Ann is a Konjir admin too, whose account
 * konnect won't delete.
 */
import { expect, test, type Page, type Route } from '@playwright/test';
import { KONNECT, signIn, signInAtStub, startSignInAs } from './hosts.ts';

/** Signs `page` in as the seeded person `login`, into their own team, and waits for its home. */
async function signInAs(page: Page, login: string, team: string) {
  await startSignInAs(page, login);
  const choice = page.locator(`input[name="team"][value="${team}"]`);
  if (await choice.count()) await choice.check();
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page).toHaveURL(`${KONNECT}/${team}`);
  await expect(page.getByTestId('team')).toHaveText(team);
}

const openMenu = async (page: Page) => {
  await page.getByTestId('team-switcher').click();
  await expect(page.getByTestId('team-switcher-sheet')).toBeVisible();
};

test('someone who may make teams makes one from the team menu: its name is made valid as it is typed, it opens, and the menu lists it; a name that is taken is refused plainly, with the free name konnect suggests offered, and one of konnect\'s own addresses before it is asked', async ({ page }) => {
  await signInAs(page, 'jo', 'jos');
  await openMenu(page);
  await page.getByTestId('new-team').click();
  const sheet = page.getByTestId('new-team-sheet');
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId('team-switcher-sheet')).toBeHidden();
  const name = page.getByTestId('new-team-name');
  const create = page.getByTestId('new-team-create');
  await expect(name).toBeFocused();
  await expect(create).toBeDisabled();
  // Closed by Escape, the focus goes back to what opened the menu, not nowhere; and opened again it is as before.
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('team-switcher')).toBeFocused();
  await openMenu(page);
  await page.getByTestId('new-team').click();
  await expect(name).toBeFocused();

  // Closed while konnect is asked, the team is made all the same: its answer opens nothing, and a toast says it is there.
  let answer!: () => void;
  const held = new Promise<void>((resolve) => { answer = resolve; });
  const hold = async (route: Route) => {
    if (route.request().headers()['mcp-name'] === 'konjir_make_team') await held;
    await route.fallback();
  };
  await page.route(`${KONNECT}/mcp`, hold);
  await name.fill('side-team');
  await create.click();
  await expect(create).toHaveText('Creating…');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toBeHidden();
  // Opened again before the answer, the sheet is a new one: empty, and its own to use.
  await openMenu(page);
  await page.getByTestId('new-team').click();
  await expect(name).toHaveValue('');
  await expect(create).toHaveText('Create team');
  answer();
  const late = page.getByTestId('toast-team-made');
  await expect(late).toContainText('side-team is your new team.');
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(`${KONNECT}/jos`);
  await page.unroute(`${KONNECT}/mcp`, hold);
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await late.getByTestId('toast-action').click();
  await expect(page).toHaveURL(`${KONNECT}/side-team`);
  await page.goto(`${KONNECT}/jos`);
  await openMenu(page);
  await page.getByTestId('new-team').click();

  // One of konnect's own addresses could never be opened as a team's.
  await name.fill('sign-in');
  await expect(page.getByTestId('new-team-check')).toContainText("one of konnect's own addresses");
  await expect(create).toBeDisabled();
  // Taken, by a team of hers: konnect says so, and names a free one.
  await name.fill('jos');
  await create.click();
  await expect(page.getByTestId('new-team-problem')).toContainText('jos is taken, by a team you are already in: no two teams here share a name.');
  await expect(page.getByTestId('new-team-problem')).not.toContainText('TenancyError');
  await expect(sheet).toBeVisible();
  // The free name konnect suggests is offered, and taken with a click.
  await page.getByTestId('new-team-suggested').click();
  await expect(name).toHaveValue('jos-jo');
  await expect(page.getByTestId('new-team-problem')).toHaveCount(0);

  await name.fill('Design Team');
  await expect(name).toHaveValue('design-team');
  await expect(page.getByTestId('new-team-problem')).toHaveCount(0);
  await expect(page.getByTestId('new-team-check')).toContainText('It will be design-team');
  await create.click();
  await expect(page).toHaveURL(`${KONNECT}/design-team`);
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('team')).toHaveText('design-team');
  // The toast leads to inviting people, which is hers to do: she owns it.
  await page.getByTestId('toast-team-made').getByRole('button', { name: 'Invite people' }).click();
  await expect(page).toHaveURL(`${KONNECT}/design-team/members`);
  await expect(page.getByText('You own design-team')).toBeVisible();
  await page.goto(`${KONNECT}/design-team`);
  await openMenu(page);
  await expect(page.getByTestId('team-design-team')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('team-jos')).toBeVisible();
});

test('a person deletes their account from the team menu: refused while a team of theirs has someone else in it, which the screen lists and leads to; with them removed, typing their name deletes it, with no calling it back, nobody is signed in, and the account can\'t sign in again', async ({ page }) => {
  await signInAs(page, 'ida', 'nook');
  await openMenu(page);
  // She is no Konjir admin: no New team is offered.
  await expect(page.getByTestId('team-nook')).toBeVisible();
  await expect(page.getByTestId('new-team')).toHaveCount(0);
  await page.getByTestId('delete-account-link').click();
  await expect(page).toHaveURL(`${KONNECT}/delete-account`);
  const screen = page.getByTestId('delete-account');
  await expect(screen).toContainText('This deletes your konnect account, ida, for good.');
  await expect(screen).toContainText("You leave every team you're in: nook.");
  const typed = page.getByTestId('delete-account-name');
  const confirm = page.getByTestId('delete-account-confirm');
  await expect(confirm).toBeDisabled();
  await typed.fill('id');
  await expect(confirm).toBeDisabled();
  await typed.fill('ida');
  await confirm.click();

  // Cy is in nook: nothing is deleted, and the screen says what to do, in its own words.
  const blockers = page.getByTestId('delete-account-blockers');
  await expect(blockers).toContainText('nook is your team, and other people are in it. Remove them first, or archive the team from a terminal: konnect team archive nook');
  await expect(blockers).not.toContainText('konjir_');
  await expect(blockers).toContainText('Nothing was deleted.');
  await blockers.getByRole('link', { name: 'People in nook' }).click();
  await expect(page).toHaveURL(`${KONNECT}/nook/members`);
  await page.getByTestId('remove-cy').click();
  await page.getByTestId('ask-yes').click();
  await expect(page.getByTestId('remove-cy')).toHaveCount(0);

  await openMenu(page);
  await page.getByTestId('delete-account-link').click();
  await page.getByTestId('delete-account-name').fill('ida');
  // Once konnect is asked there is no calling it back: its answer is held here, and meanwhile
  // Cancel is off; she leaves by the bar's Back all the same, and is brought back to read what happened.
  let answer!: () => void;
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(`${KONNECT}/mcp`, async (route) => {
    if (route.request().headers()['mcp-name'] === 'konjir_delete_my_account') await held;
    await route.fallback();
  });
  await page.getByTestId('delete-account-confirm').click();
  await expect(page.getByTestId('delete-account-confirm')).toHaveText('Deleting…');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await page.getByTestId('delete-account').getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/nook/members`);
  answer();
  const gone = page.getByTestId('account-deleted');
  await expect(gone).toContainText('Your account, ida, is deleted.');
  await expect(page).toHaveURL(`${KONNECT}/delete-account`);
  await expect(gone.getByRole('heading')).toBeFocused();
  await expect(page.getByTestId('account-deleted-summary')).toHaveText('1 team only you were in was erased.');
  await expect(gone).toContainText('shown as from a deleted account');
  // What this browser kept of her went as on signing out: who was last here.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('konnect.person'))).toBeNull();
  await page.getByTestId('account-deleted-done').click();
  await expect(page.getByTestId('sign-in-screen')).toBeVisible();
  // Nobody is signed in here, and no session's end was announced on the way: konnect ending hers was the deletion.
  await expect(page.getByTestId('ended')).toHaveCount(0);
  await page.goto(`${KONNECT}/nook`);
  await expect(page.getByTestId('team')).toHaveCount(0);
  // The account is gone: the same stub account is nobody konnect knows, and konnect here is by invitation.
  await signInAtStub(page, 'ida');
  await expect(page.getByText('konnect here is by invitation, and no invitation waits for @ida')).toBeVisible();
});

test('a refusal that names nothing to deal with is shown as konnect says it, and the person stays signed in; signed out, the screen asks for a sign-in', async ({ page, browser }) => {
  await signIn(page);
  await page.goto(`${KONNECT}/delete-account`);
  await page.getByTestId('delete-account-name').fill('ann');
  // A request that never reaches konnect: the screen says it may or may not have gone through, and she is signed in still.
  let cut = 0;
  const lose = async (route: Route) => (route.request().headers()['mcp-name'] === 'konjir_delete_my_account' && !cut++ ? route.abort() : route.fallback());
  await page.route(`${KONNECT}/mcp`, lose);
  await page.getByTestId('delete-account-confirm').click();
  await expect(page.getByTestId('delete-account-problem')).toContainText('so this may or may not have gone through. If konnect asks you to sign in again, your account was deleted.');
  await expect(page.getByTestId('delete-account-unsure')).toHaveCount(0);
  await expect(page.getByTestId('delete-account-name')).toHaveValue('ann');
  await page.getByTestId('delete-account-confirm').click();
  await expect(page.getByTestId('delete-account-problem')).toHaveText('You are a Konjir admin: another admin must revoke that first, so Konjir is never left without the admins it needs.');
  await expect(page.getByTestId('delete-account-blockers')).toHaveCount(0);
  await page.goto(`${KONNECT}/dev`);
  await expect(page.getByTestId('who')).toHaveText('ann in hub');

  const context = await browser.newContext();
  try {
    const out = await context.newPage();
    await out.goto(`${KONNECT}/delete-account`);
    await expect(out.getByTestId('delete-account-signed-out')).toBeVisible();
    await expect(out.getByTestId('delete-account-name')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('a deletion whose answer is lost: konnect is asked who is signed in, and when it is nobody, the screen says the account was most likely deleted', async ({ page }) => {
  await signInAs(page, 'uma', 'umas');
  await page.goto(`${KONNECT}/delete-account`);
  await page.getByTestId('delete-account-name').fill('uma');
  // konnect deletes the account, and its answer never arrives.
  let lost = 0;
  await page.route(`${KONNECT}/mcp`, async (route) => {
    if (route.request().headers()['mcp-name'] !== 'konjir_delete_my_account' || lost++) return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await page.getByTestId('delete-account-confirm').click();
  // konnect is asked at once who is signed in: nobody, which is what the deletion did, and the screen
  // says so rather than asking her to sign in to delete her account, or announcing a session's end.
  await expect(page.getByTestId('delete-account-unsure')).toContainText('your account was most likely deleted');
  await expect(page.getByTestId('account-deleted')).toHaveCount(0);
  await expect(page.getByTestId('delete-account-name')).toHaveCount(0);
  await expect(page.getByTestId('ended')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('konnect.person'))).toBeNull();
  // And it was: the same stub account is nobody konnect knows.
  await signInAtStub(page, 'uma');
  await expect(page.getByText('konnect here is by invitation, and no invitation waits for @uma')).toBeVisible();
});
