import { expect, test, type Page } from '@playwright/test';
import { KOLAB, KONNECT, signIn } from './hosts.ts';

test.beforeEach(async ({ page }) => { await signIn(page); });

/** Fails the test on any console error: a refused script or style (the server's CSP) shows as one. */
function noConsoleErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return () => expect(errors).toStrictEqual([]);
}

test('konnect\'s /<team>/… addresses, links and goto, and a conversation opened at a message', async ({ page }) => {
  const clean = noConsoleErrors(page);
  await page.goto(`${KONNECT}/`);
  await expect(page.getByRole('heading', { name: 'Your teams' })).toBeVisible();
  await page.getByRole('link', { name: 'hub' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub`);
  await expect(page.getByTestId('team')).toHaveText('hub');
  for (const [tab, path] of [['DMs', '/hub/dms'], ['Activity', '/hub/activity'], ['You', '/hub/you'], ['Home', '/hub']] as const) {
    await page.getByRole('link', { name: tab, exact: true }).click();
    await expect(page).toHaveURL(`${KONNECT}${path}`);
    await expect(page.getByRole('link', { name: tab, exact: true })).toHaveAttribute('aria-current', 'page');
  }

  // A conversation opened at a message (one that isn't there: message-list.spec.ts opens real ones).
  await page.getByTestId('at-message').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=m42`);
  await expect(page.getByTestId('at')).toHaveText('m42');
  await expect(page.getByTestId('missing')).toBeVisible();
  await expect(page.getByTestId('loads')).toHaveText('1');

  // Kit 3: a link to the current URL reloads its data, rather than doing nothing.
  await page.getByTestId('self-link').click();
  await expect(page.getByTestId('loads')).toHaveText('2');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=m42`);

  // goto to another message of the same conversation: the query changes, the load runs again.
  await page.getByTestId('goto-m7').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=m7`);
  await expect(page.getByTestId('at')).toHaveText('m7');
  await expect(page.getByTestId('loads')).toHaveText('3');
  await page.goBack();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=m42`);
  await expect(page.getByTestId('at')).toHaveText('m42');
  await page.getByTestId('goto-newest').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
  await expect(page.locator('.marked')).toHaveCount(0);

  // Kit 3: goto rejects a URL outside the app, and one inside its origin that no route matches.
  await page.getByTestId('goto-external').click();
  await expect(page.getByTestId('refused')).toContainText(`goto refused ${KOLAB}/`);
  await page.getByTestId('goto-nonroute').click();
  await expect(page.getByTestId('refused')).toContainText('goto refused /hub/c/thread/general');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);

  // Search writes its query into the address with goto(…, { replace: true, reset: false }).
  await page.getByRole('link', { name: 'Search' }).click();
  await page.getByLabel('Search').fill('deploy plan');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/search?q=deploy+plan`);
  await expect(page.getByTestId('searched')).toHaveText('Results for “deploy plan”');
  clean();
});

test('every address opens directly: the server answers each with konnect\'s fallback page, which routes it', async ({ page }) => {
  const clean = noConsoleErrors(page);
  await page.goto(`${KONNECT}/hub/c/dm/bo?message=m3`);
  await expect(page.getByRole('heading', { name: 'bo', exact: true })).toBeVisible();
  await expect(page.getByTestId('missing')).toBeVisible();
  await page.goto(`${KONNECT}/ops/agent/bob-product`);
  await expect(page.getByRole('heading', { name: 'Agent bob-product' })).toBeVisible();
  await expect(page.getByTestId('team')).toHaveText('ops');
  clean();
  // No route: Kit's own 404, in the app.
  await page.goto(`${KONNECT}/hub/c/thread/general`);
  await expect(page.getByText('404')).toBeVisible();
});

test('Kit 3 detects a new deployment when the tab is focused', async ({ page }) => {
  await page.goto(`${KONNECT}/hub`);
  await expect(page.getByTestId('team')).toHaveText('hub');
  await expect(page.getByTestId('updated')).toHaveCount(0);
  // A new build is deployed: its version.json says so.
  let asked = 0;
  await page.route('**/_app/version.json', (route) => { asked++; return route.fulfill({ json: { version: 'a-newer-build' } }); });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('updated')).toBeVisible();
  expect(asked).toBeGreaterThan(0);
});
