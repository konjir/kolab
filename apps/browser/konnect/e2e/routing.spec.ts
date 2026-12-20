import { expect, test, type Page } from '@playwright/test';
import { KONNECT, signIn } from './hosts.ts';

test.beforeEach(async ({ page }) => { await signIn(page); });

/** Fails the test on any console error: a refused script or style (the server's CSP) shows as one. */
function noConsoleErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return () => expect(errors).toStrictEqual([]);
}

/** Follows a link to `href` put in the page, as a link of the app's own would be (Kit's router takes it). */
async function follow(page: Page, href: string) {
  await page.evaluate((h) => {
    for (const old of document.querySelectorAll('[data-testid="put-link"]')) old.remove();
    const a = Object.assign(document.createElement('a'), { href: h, textContent: 'a link' });
    a.dataset.testid = 'put-link';
    document.querySelector('[data-testid="shell"]')!.append(a);
  }, href);
  await page.getByTestId('put-link').click();
}

const loads = (page: Page) => page.locator('[data-loads]');

test('konnect\'s /<team>/… addresses, links and goto, and a conversation opened at a message', async ({ page }) => {
  const clean = noConsoleErrors(page);
  await page.getByTestId('teams').getByRole('link', { name: 'hub' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub`);
  await expect(page.getByTestId('team')).toHaveText('hub');

  // On a phone, the tabs along the bottom; at a desk, the sidebar's foot.
  await page.setViewportSize({ width: 390, height: 844 });
  // Three tabs: Home, Activity, Agents (docs/plans/konnect-control-board.md, step 8).
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-testid^="tab-"]')).toHaveCount(3);
  for (const [tab, path] of [['activity', '/hub/activity'], ['agents', '/hub/agents'], ['home', '/hub']] as const) {
    await page.getByTestId(`tab-${tab}`).click();
    await expect(page).toHaveURL(`${KONNECT}${path}`);
    await expect(page.getByTestId(`tab-${tab}`)).toHaveAttribute('aria-current', 'page');
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator('[data-testid^="side-"]')).toHaveCount(2);
  for (const [tab, path] of [['activity', '/hub/activity'], ['agents', '/hub/agents']] as const) {
    await page.getByTestId(`side-${tab}`).click();
    await expect(page).toHaveURL(`${KONNECT}${path}`);
    await expect(page.getByTestId(`side-${tab}`)).toHaveAttribute('aria-current', 'page');
  }

  // A conversation opened at a message (one that isn't there: message-list.spec.ts opens real ones).
  await follow(page, '/hub/c/channel/general?message=m42');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=m42`);
  await expect(loads(page)).toHaveAttribute('data-at', 'm42');
  await expect(page.getByTestId('missing')).toBeVisible();
  await expect(loads(page)).toHaveAttribute('data-loads', '1');

  // Kit 3: a link to the current URL reloads its data, rather than doing nothing.
  await follow(page, '/hub/c/channel/general?message=m42');
  await expect(loads(page)).toHaveAttribute('data-loads', '2');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=m42`);

  // To another message of the same conversation: the query changes, the load runs again.
  await follow(page, '/hub/c/channel/general?message=m7');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=m7`);
  await expect(loads(page)).toHaveAttribute('data-at', 'm7');
  await expect(loads(page)).toHaveAttribute('data-loads', '3');
  await page.goBack();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general?message=m42`);
  await expect(loads(page)).toHaveAttribute('data-at', 'm42');
  await follow(page, '/hub/c/channel/general');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
  await expect(page.locator('.marked')).toHaveCount(0);

  // Kit 3: goto rejects a URL outside the app, and one inside its origin that no route matches (konnect's checks, /dev).
  await page.goto(`${KONNECT}/dev`);
  for (const [address, refused] of [['https://example.com/', 'goto refused https://example.com/'], ['/hub/c/thread/general', 'goto refused /hub/c/thread/general']]) {
    await page.getByTestId('goto-address').fill(address);
    await page.getByTestId('goto').click();
    await expect(page.getByTestId('refused')).toContainText(refused);
    await expect(page).toHaveURL(`${KONNECT}/dev`);
  }

  // The finder's last row opens Search for what is typed; Search writes its query into the address with goto(…, { replace: true, reset: false }).
  await page.goto(`${KONNECT}/hub`);
  await page.getByTestId('finder-open').click();
  await page.getByTestId('finder-field').fill('release');
  await page.getByTestId('finder-search').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/search?q=release`);
  await page.getByTestId('search-field').fill('preview build');
  await page.getByTestId('search-field').press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/search?q=preview+build`);
  await expect(page.getByTestId('searched')).toHaveText('Results for “preview build”');
  clean();
});

test('every address opens directly: the server answers each with konnect\'s fallback page, which routes it', async ({ page }) => {
  const clean = noConsoleErrors(page);
  await page.goto(`${KONNECT}/hub/c/dm/bo?message=m3`);
  await expect(page.getByRole('heading', { name: 'bo', exact: true })).toBeVisible();
  await expect(page.getByTestId('missing')).toBeVisible();
  await page.goto(`${KONNECT}/ops/agent/bob-builder`);
  await expect(page.getByRole('heading', { name: 'Agent bob-builder', level: 2 })).toBeVisible();
  await expect(page.getByTestId('team')).toHaveText('ops');
  clean();
  // No route: Kit's own 404, in the app.
  await page.goto(`${KONNECT}/hub/c/thread/general`);
  await expect(page.getByText('404')).toBeVisible();
});

test('You and DMs were tabs: their addresses open Home, and nothing in the app links to them', async ({ page }) => {
  for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    for (const old of ['you', 'dms']) {
      await page.goto(`${KONNECT}/hub/${old}`);
      await expect(page).toHaveURL(`${KONNECT}/hub`);
      await expect(page.getByTestId('team')).toHaveText('hub');
    }
    // Home, its team menu, and each tab's screen: no link to either.
    await page.getByTestId('team-switcher').click();
    await expect(page.getByTestId('team-switcher-sheet')).toBeVisible();
    for (const path of ['/hub', '/hub/activity', '/hub/agents', '/hub/members', '/hub/notifications', '/hub/profile/bo', '/hub/agent/bo-builder']) {
      if (path !== '/hub') { await page.goto(`${KONNECT}${path}`); await expect(page.getByTestId('shell')).toBeVisible(); }
      await expect(page.locator('a[href$="/you"], a[href$="/dms"]')).toHaveCount(0);
    }
  }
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

test('a team\'s page with nobody signed in (the session gone) goes to sign in, and back to it after', async ({ page }) => {
  await page.context().clearCookies();
  await page.goto(`${KONNECT}/hub/activity`);
  await expect(page).toHaveURL(`${KONNECT}/sign-in?next=${encodeURIComponent('/hub/activity')}`);
  await expect(page.getByTestId('sign-in-button')).toHaveAttribute('href', /return=.*%2Fhub%2Factivity/);
});
