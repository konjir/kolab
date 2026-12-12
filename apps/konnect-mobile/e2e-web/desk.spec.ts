// konnect in a browser at a desk's width (docs/plans/konnect-web.md, phase 6): Home's list is a
// sidebar beside whatever is open, the tab bar gives way to it, and the keyboard sends. Runs after
// app.spec.ts, which leaves the browser signed out; this file signs in for itself.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { KOLAB } from '../playwright.config';

let context: BrowserContext;
let page: Page;
const said: string[] = [];
test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') said.push(m.text()); });
  page.on('pageerror', (e) => said.push(String(e)));
});
test.afterAll(async () => { await context.close(); });
test.describe.configure({ mode: 'serial' });

test('signed out, there is no sidebar; signed in at a desk\'s width, Home\'s list sits beside an empty pane, and no tab bar', async () => {
  await page.goto('/');
  await expect(page.getByTestId('sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('side')).toHaveCount(0);
  await page.getByTestId('sign-in-github').click();
  await page.waitForURL(`${KOLAB}/**`);
  for (let i = 0; i < 4 && page.url().startsWith(KOLAB); i++) {
    const before = page.url();
    await page.locator('button[name="decision"][value="allow"], button[type="submit"]').first().click();
    await page.waitForURL((u) => u.toString() !== before);
  }
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await expect(page.getByTestId('nothing-open')).toBeVisible();
  await expect(page.getByTestId('home')).toHaveCount(0); // the list once, not twice
  await expect(page.getByTestId('tab-dms')).toBeHidden();
});

test('a conversation opens beside the list, marked in it, and the next one takes its place', async () => {
  const side = page.getByTestId('sidebar');
  await side.getByRole('button', { name: /^#general/ }).click();
  await expect(page).toHaveURL(/\/hub\/c\/channel\/general$/);
  await expect(page.getByTestId('composer')).toBeVisible();
  await expect(side).toBeVisible();
  await expect(side.getByRole('button', { name: /^#general/ })).toHaveAttribute('aria-current', 'page');
  // Another, from the list: it replaces the one open, so Back leaves the pane empty again.
  const other = side.locator('[data-testid^="dm-row-"]').first();
  await other.click();
  await expect(page).toHaveURL(/\/c\/dm\//);
  await expect(other).toHaveAttribute('aria-current', 'page');
  await expect(side.getByRole('button', { name: /^#general/ })).not.toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page.getByTestId('nothing-open')).toBeVisible();
  // A new message, from the list, is a sheet over the conversation: closing it comes back to it.
  await side.getByRole('button', { name: /^#general/ }).click();
  await page.getByTestId('new-message').click();
  await expect(page).toHaveURL(/\/hub\/new$/);
  await page.goBack();
  await expect(page.getByTestId('composer')).toBeVisible();
  await expect(page).toHaveURL(/\/c\/channel\/general$/);
  // And the pane takes the room beside the sidebar: no column cap of the phone's.
  const pane = await page.getByTestId('composer').evaluate((el) => el.getBoundingClientRect().right);
  expect(pane).toBeGreaterThan(1100);
  await page.goBack();
  await expect(page.getByTestId('nothing-open')).toBeVisible();
});

test('Enter sends, Shift+Enter breaks the line, and Enter takes a name that is offered', async () => {
  await page.getByTestId('sidebar').getByRole('button', { name: /^#general/ }).click();
  const composer = page.getByTestId('composer');
  const stamp = Date.now();
  await composer.click();
  await page.keyboard.type(`one ${stamp}`);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('two');
  await expect(composer).toHaveValue(`one ${stamp}\ntwo`);
  await page.keyboard.press('Enter');
  await expect(composer).toHaveValue('');
  await expect(page.getByText(`one ${stamp}`)).toBeVisible();
  // A name offered: Enter takes it and sends nothing; Escape puts the offer away.
  await page.keyboard.type('@b');
  await expect(page.getByTestId('suggestions')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(composer).toHaveValue(/^@bo\S* $/);
  await expect(page.getByTestId('suggestions')).toHaveCount(0);
  await page.keyboard.type('#g');
  await expect(page.getByTestId('suggestions')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('suggestions')).toHaveCount(0);
  // Put away until the text changes, and no longer: the same text again offers them again.
  await page.keyboard.type('e');
  await page.keyboard.press('Backspace');
  await expect(page.getByTestId('suggestions')).toBeVisible();
  await composer.fill('');
});

test('the sidebar\'s foot leads to the other tabs, and a narrow window is the phone\'s layout again', async () => {
  await page.getByTestId('side-you').click();
  await expect(page.getByTestId('account')).toBeVisible();
  await expect(page.getByTestId('side-you')).toHaveAttribute('aria-current', 'page');
  await page.setViewportSize({ width: 820, height: 800 });
  await expect(page.getByTestId('side')).toHaveCount(0);
  await expect(page.getByTestId('tab-home')).toBeVisible();
  await page.getByTestId('tab-home').click();
  await expect(page.getByTestId('home')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await expect(page.getByTestId('nothing-open')).toBeVisible();
});

test('You leads to instructions, which a reload keeps, and to a profile, made, changed and put back', async () => {
  await page.getByTestId('side-you').click();
  await page.getByTestId('instructions').click();
  await expect(page).toHaveURL(/\/hub\/instructions$/);
  await expect(page.getByTestId('sidebar')).toBeVisible(); // beside the list still
  await page.getByTestId('instructions-text').fill('Ask before you push.');
  await page.getByTestId('instructions-save').click();
  await expect(page.getByTestId('instructions-save')).toHaveText('Saved');
  await expect(page.getByTestId('version-1')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('instructions-text')).toHaveValue('Ask before you push.');
  // A note of the person's own memory.
  await page.getByTestId('new-note').fill('deploy');
  await page.getByTestId('new-note-add').click();
  await page.getByTestId('note-summary').fill('How we deploy');
  await page.getByTestId('note-text').fill('From CI.');
  await page.getByTestId('note-save').click();
  await expect(page.getByTestId('note-save')).toHaveText('Saved');
  // A profile: made by name, its level set, then the version before put back.
  await page.goto('/hub/agent-profiles');
  await page.getByTestId('new-profile').fill('reviewer');
  await page.getByTestId('new-profile-create').click();
  await expect(page).toHaveURL(/\/hub\/agent-profile\/reviewer$/);
  await page.getByTestId('profile-purpose').fill('Reviews pull requests');
  await page.getByTestId('level-edits').click();
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  await page.getByTestId('version-2').click();
  await expect(page.getByTestId('config-version').getByText('Reviews pull requests')).toBeVisible();
  await page.getByTestId('undo').click();
  await page.getByTestId('dialog-choice-0').click();
  await expect(page.getByText('Version 1 of profile reviewer is back, as version 3.')).toBeVisible();
  await page.goto('/hub/agent-profile/reviewer');
  await expect(page.getByTestId('profile-purpose')).toHaveValue('');
  // A schedule: made in its form, written by the profile's Save, and there after a reload.
  await page.getByTestId('schedule-add').click();
  await page.getByTestId('schedule-name').fill('morning-ci');
  await page.getByTestId('schedule-time').fill('09:00');
  await page.getByTestId('schedule-tz').fill('America/New_York');
  await page.getByTestId('schedule-words').fill('Look at last night\'s CI runs.');
  await page.getByTestId('schedule-done').click();
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  await page.reload();
  await expect(page.getByText('Every weekday at 09:00, New York time')).toBeVisible();
  await expect(page.getByText(/Next: .+ Hasn't run yet\./)).toBeVisible();
  await page.getByTestId('profile-remove').click();
  await page.getByTestId('dialog-choice-0').click();
  await expect(page.getByText(/You have no profile reviewer now/)).toBeVisible();
  await page.goto('/');
  await expect(page.getByTestId('nothing-open')).toBeVisible();
});

test('the wheel scrolls a conversation the way it turns: up for what was said before, down for the newest', async () => {
  const side = page.getByTestId('sidebar');
  await side.getByRole('button', { name: /^#general/ }).click();
  await expect(page.getByTestId('composer')).toBeVisible();
  // Enough to scroll: each sent from here, the last one the newest, which the list stays at.
  for (let i = 1; i <= 40; i++) {
    await page.getByTestId('composer').fill(`wheel ${i}`);
    await page.keyboard.press('Enter');
  }
  const newest = page.getByText('wheel 40', { exact: true });
  await expect(newest).toBeInViewport();
  const box = (await page.getByTestId('messages').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Up, towards what was said before: the newest leaves the screen.
  await page.mouse.wheel(0, -600);
  await expect(newest).not.toBeInViewport();
  // And down again, to the newest.
  await page.mouse.wheel(0, 2000);
  await expect(newest).toBeInViewport();
});

test('signing out takes the sidebar away, and nothing the page did was refused', async () => {
  await page.getByTestId('side-you').click();
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('side')).toHaveCount(0);
  expect(said.filter((s) => !s.includes('expo-notifications'))).toEqual([]);
});
