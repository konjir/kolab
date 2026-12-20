/**
 * Home's Chats, at a phone's width, lists everyone Ann can message in hub, people and agents,
 * whether or not they've talked yet, each person with their agents under them (src/lib/people.ts),
 * each conversation with its last message; and the composer sends. DMs was a tab of its own, and
 * its address still opens Home (docs/plans/konnect-control-board.md, step 8). Against the
 * local konnect of playwright.config.ts: hub has Ann, Bo, Cy and Di, Ann's agent ann-kj, and Bo's
 * bo-builder and bo-reviewer; Bo has sent Ann one DM, and nobody else has talked with her.
 */
import { expect, test, type Page } from '@playwright/test';
import { KONNECT, signIn } from './hosts.ts';

const PHONE = { width: 390, height: 844 };
test.beforeEach(async ({ page }) => { await page.setViewportSize(PHONE); await signIn(page); });

const directory = (page: Page) => page.getByTestId('home').getByTestId('directory');
/** The rows of a group, in order: their actors. */
const actors = (page: Page, owner: string) => directory(page).getByTestId(`dm-group-${owner}`).locator('[data-testid^="dm-row-"]')
  .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-testid')!.replace('dm-row-', '')));

test('Chats on a phone lists every member, people and agents, conversation or not, each person with their agents under them', async ({ page }) => {
  // The address DMs had opens Home.
  await page.goto(`${KONNECT}/hub/dms`);
  await expect(page).toHaveURL(`${KONNECT}/hub`);
  await expect(page.getByTestId('nav-tab-chats')).toHaveAttribute('aria-selected', 'true');
  // Everyone but Ann herself, and her own agent: six, though only Bo has written.
  await expect(directory(page).locator('[data-testid^="dm-row-"]')).toHaveCount(6);
  // Ann's own group first, with her agent under a caption; then Bo's, who wrote last, his agents under him; then the rest by name.
  await expect(directory(page).locator('[data-testid^="dm-group-"]')).toHaveText([/Your agents/, /bo/, /cy/, /di/]);
  expect(await directory(page).locator('[data-testid^="dm-group-"]').evaluateAll((gs) => gs.map((g) => g.getAttribute('data-owner')))).toStrictEqual(['ann', 'bo', 'cy', 'di']);
  // "Your agents" leads to Agents.
  await expect(directory(page).getByTestId('dm-group-ann').locator('.caption')).toHaveText('Your agents');
  await expect(directory(page).getByTestId('your-agents')).toHaveAttribute('href', '/hub/agents');
  await expect(directory(page).getByTestId('directory-caption')).toHaveText('Directory');
  expect(await actors(page, 'ann')).toStrictEqual(['ann-kj']);
  expect(await actors(page, 'bo')).toStrictEqual(['bo', 'bo-builder', 'bo-reviewer']);
  await expect(directory(page).getByTestId('dm-row-bo-builder')).toHaveAttribute('data-kind', 'agent');
  await expect(directory(page).getByTestId('dm-row-bo-builder')).toContainText('@bo/builder');
  await expect(directory(page).getByTestId('dm-row-bo')).toHaveAttribute('data-kind', 'person');

  // Bo's DM: its last message and when, unread; the others, nothing yet.
  await expect(directory(page).getByTestId('dm-row-bo')).toContainText('the preview build is green');
  await expect(directory(page).getByTestId('dm-row-bo').locator('.time')).toBeVisible();
  await expect(directory(page).getByTestId('dm-row-bo').locator('.kj-badge')).toBeVisible();
  await expect(directory(page).getByTestId('dm-row-cy')).toContainText('No messages yet');

  // Opened, Bo's DM is read: its badge goes.
  await directory(page).getByTestId('dm-row-bo').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/bo`);
  await expect(page.getByTestId('message-list')).toHaveAttribute('data-placed', 'true');
  await page.goto(`${KONNECT}/hub`);
  await expect(directory(page).getByTestId('dm-row-bo')).toContainText('the preview build is green');
  await expect(directory(page).getByTestId('dm-row-bo').locator('.kj-badge')).toHaveCount(0);

  // At a desk the sidebar groups the same way, compact: no last message in it.
  await page.setViewportSize({ width: 1280, height: 720 });
  const side = page.getByTestId('sidebar');
  await expect(side.getByTestId('dm-group-bo').locator('[data-testid^="dm-row-"]')).toHaveCount(3);
  await expect(side.getByTestId('dm-row-bo')).not.toContainText('the preview build is green');
  await expect(side.getByTestId('your-agents')).toHaveAttribute('href', '/hub/agents');
});

test('the composer sends: Enter in a channel, the button in a DM with someone not yet talked to, who then shows the message', async ({ page }) => {
  await page.goto(`${KONNECT}/hub/c/channel/general`);
  await expect(page.getByTestId('message-list')).toHaveAttribute('data-placed', 'true');
  const said = `From the composer, ${Date.now()}`;
  await page.getByTestId('composer').fill(said);
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('composer')).toHaveValue('');
  const sent = page.getByTestId('message-list').getByTestId('message').filter({ hasText: said });
  await expect(sent).toBeVisible();
  // konnect's answer replaces what was shown at once: no longer pending, and kept across a reload.
  await expect(sent).not.toHaveClass(/\bpending\b/);
  await expect(sent).not.toContainText('Not sent');
  await page.reload();
  await expect(page.getByTestId('message-list').getByTestId('message').filter({ hasText: said })).toBeVisible();

  // A DM with Cy, from Home's Chats, where she had no conversation.
  await page.goto(`${KONNECT}/hub`);
  await directory(page).getByTestId('dm-row-cy').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/cy`);
  const hello = `Hello Cy, ${Date.now()}`;
  await page.getByTestId('composer').fill(hello);
  await page.getByTestId('send').click();
  await expect(page.getByTestId('message-list').getByTestId('message').filter({ hasText: hello })).toBeVisible();
  await page.goto(`${KONNECT}/hub`);
  await expect(directory(page).getByTestId('dm-row-cy')).toContainText(hello);
});
