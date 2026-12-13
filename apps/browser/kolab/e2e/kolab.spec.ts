// Kolab's web app (apps/web's design and screens, ported to SvelteKit) against a local Kolab
// (playwright.config.ts): Ann signs in through the stub identity, in hub.
import { expect, test, type Page } from '@playwright/test';

const PORT = Number(process.env.KONJIR_E2E_PORT ?? 7471);
const KOLAB = `http://kolab.konjir.localhost:${PORT}`;

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, at = '/') {
  await page.goto(`${KOLAB}${at}`);
  await expect(page.getByRole('heading', { name: 'Sign in to Kolab' })).toBeVisible();
  await page.getByTestId('sign-in-link').click();
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page.locator('nav.rail')).toBeVisible();
  await expect(page.getByTestId('who')).toHaveText(/^ann in hub/);
}

/** The page's own errors: none is expected anywhere (a 401 before signing in is the browser's, not the page's). */
function errors(page: Page) {
  const seen: string[] = [];
  page.on('pageerror', (e) => seen.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) seen.push(m.text()); });
  return seen;
}

test('signed out, the sign-in page; signed in, the bar, the rail and the inbox, and back at the address asked for', async ({ page }) => {
  const seen = errors(page);
  await signIn(page, '/people');
  await expect(page).toHaveURL(`${KOLAB}/people`);
  await expect(page).toHaveTitle('People · Hub · Kolab');
  await expect(page.locator('header .kj-product')).toHaveText('Kolab');
  await expect(page.getByRole('button', { name: /^Kolab: Hub/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'product' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('link', { name: 'Inbox' }).click();
  await expect(page).toHaveURL(`${KOLAB}/inbox`);
  expect(seen).toStrictEqual([]);
});

test('every place opens at its path, from the rail, with no error', async ({ page }) => {
  const seen = errors(page);
  await signIn(page);
  for (const [link, path] of [
    ['Work', '/work'], ['Questions', '/questions'], ['Reviews', '/reviews'], ['Rulings', '/rulings'], ['Case files', '/cases'],
    ['Lineage', '/lineage'], ['Activity', '/activity'], ['People', '/people'], ['Settings', '/settings'],
    ['Connect a harness', '/connect'], ['Your sessions', '/sessions'], ['All kolabs', '/kolabs'], ['New document', '/new'],
  ] as const) {
    // (New document's "+" is drawn before it, and read with its name.)
    await page.locator('nav.rail').getByRole('link', { name: new RegExp(`^\\+?\\s*${link}$`) }).click();
    await expect(page).toHaveURL(`${KOLAB}${path}`);
    await expect(page.locator('nav.rail a[aria-current="page"]')).toHaveText(link);
    await expect(page.locator('main [role="alert"]')).toHaveCount(0);
  }
  await page.goto(`${KOLAB}/nowhere`);
  await expect(page.getByRole('heading', { name: /There’s no page at/ })).toBeVisible();
  expect(seen).toStrictEqual([]);
});

test('a new document: made from its form, opened at its path, listed in the rail', async ({ page }) => {
  await signIn(page, '/new');
  await page.getByLabel('Title').fill('Checkout');
  await page.getByLabel('Name', { exact: true }).fill('checkout');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(`${KOLAB}/node/checkout`);
  await expect(page.locator('nav.rail').getByRole('link', { name: 'Checkout' })).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveTitle('Checkout · Hub · Kolab');
});

test('a requirement written in a draft and submitted for review: the document says what came of it', async ({ page }) => {
  const seen = errors(page);
  await signIn(page, '/node/checkout');
  await expect(page.getByText('No requirements yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Add a requirement' }).click();
  await page.locator('ol.els textarea').fill('A signed-in user can pay for their cart with a saved card.');
  await page.getByRole('button', { name: 'Keep in draft' }).click();
  await expect(page.getByRole('region', { name: 'Draft' })).toContainText('1 change to kj:checkout');
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByRole('region', { name: 'Draft' })).toHaveCount(0);
  await expect(page.locator('main .notice').first()).toBeVisible();
  await expect(page.locator('ol.els')).toContainText('A signed-in user can pay for their cart with a saved card.');
  expect(seen).toStrictEqual([]);
});

test('apps/web\'s addresses, in the fragment, open the same place at its path', async ({ page }) => {
  await signIn(page);
  await page.goto(`${KOLAB}/#/people`);
  await expect(page).toHaveURL(`${KOLAB}/people`);
  await page.goto(`${KOLAB}/k/hub/activity`);
  await expect(page).toHaveURL(`${KOLAB}/activity`);
  // Another kolab's address moves the session there; one the person can't reach is refused, and they stay.
  await page.goto(`${KOLAB}/k/ops/people`);
  await expect(page).toHaveURL(`${KOLAB}/people`);
  await expect(page.getByTestId('who')).toHaveText(/^ann in ops/);
  await page.goto(`${KOLAB}/k/lab/people`);
  await expect(page.getByRole('status').filter({ hasText: 'There’s no kolab lab you can reach' })).toBeVisible();
  await expect(page).toHaveURL(`${KOLAB}/people`);
  await expect(page.getByTestId('who')).toHaveText(/^ann in ops/);
});

test('the kolab picker moves the session to another kolab, after asking', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: /^Kolab: Hub/ }).click();
  page.once('dialog', (d) => void d.accept());
  await page.locator('#kolabMenu').getByRole('button', { name: /Ops/ }).click();
  await expect(page.getByRole('button', { name: /^Kolab: Ops/ })).toBeVisible();
  await expect(page.getByTestId('who')).toHaveText(/^ann in ops/);
});

test('the theme switch, kept across a reload; signing out ends the session', async ({ page }) => {
  await signIn(page);
  const predawn = page.getByRole('radio', { name: 'Predawn, the dark theme' });
  await predawn.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(predawn).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Kolab' })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
});
