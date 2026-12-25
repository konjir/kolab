import { expect, test, type Page } from '@playwright/test';

const PAGES = ['/', '/konnect/', '/konnect/guide/', '/privacy/'];

/** Every console error and page error, a CSP refusal included, while `run` runs. */
async function errorsDuring(page: Page, run: () => Promise<void>) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await run();
  return errors;
}

test('every page loads under the site\'s CSP with no error, its styles applied and no font loaded', async ({ page }) => {
  const errors = await errorsDuring(page, async () => {
    for (const path of PAGES) {
      const r = await page.goto(path);
      expect([path, r?.status()]).toStrictEqual([path, 200]);
      await page.evaluate(() => document.fonts.ready);
      // The page's text is the device's own sans, and code its monospace: no face is served, and none is asked for that someone would have had to install.
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('.kj')!).fontFamily)).toMatch(/^system-ui, /);
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('h1')!).fontFamily)).toMatch(/^system-ui, /);
      expect(await page.evaluate(() => [...document.querySelectorAll('code, pre')].map((e) => getComputedStyle(e).fontFamily).filter((f) => !f.startsWith('ui-monospace')))).toStrictEqual([]);
      expect(await page.evaluate(() => document.fonts.size)).toBe(0);
      expect(await page.locator('main').count()).toBe(1);
    }
  });
  expect(errors).toStrictEqual([]);
});

test('an address with no page answers 404 with the 404 page', async ({ page }) => {
  const r = await page.goto('/no/such/page/');
  expect(r?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('There’s nothing at this address.');
  await expect(page.locator('link[rel="stylesheet"]').first()).toHaveAttribute('href', /^\/_app\//);
});

test.describe('the theme switch, with no hydration', () => {
  test.use({ colorScheme: 'dark' });

  test('follows the system, then the choice, kept across pages and reloads', async ({ page }) => {
    await page.goto('/konnect/');
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    const daybreak = page.getByRole('radio', { name: 'Daybreak, the light theme' });
    const predawn = page.getByRole('radio', { name: 'Predawn, the dark theme' });
    await expect(predawn).toHaveAttribute('aria-checked', 'true');
    const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await daybreak.click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(daybreak).toHaveAttribute('aria-checked', 'true');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(dark);
    await page.goto('/privacy/');
    await expect(html).toHaveAttribute('data-theme', 'light');
    // An arrow key swaps, and focus follows the checked radio.
    await page.getByRole('radio', { name: 'Daybreak, the light theme' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('radio', { name: 'Predawn, the dark theme' })).toBeFocused();
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
  });
});

test.describe('the menu on a narrow screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('opens from its button and closes on Escape and on a click outside', async ({ page }) => {
    await page.goto('/konnect/guide/');
    const menu = page.locator('details[data-menu]');
    const link = page.locator('.menu-links').getByRole('link', { name: 'Overview' });
    await expect(link).toBeHidden();
    await page.locator('details[data-menu] > summary').click();
    await expect(link).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).not.toHaveAttribute('open');
    await page.locator('details[data-menu] > summary').click();
    await page.mouse.click(10, 780);
    await expect(menu).not.toHaveAttribute('open');
  });
});

test('on a wide screen the menu\'s links sit in the header\'s row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/konnect/');
  await expect(page.locator('details[data-menu]')).toHaveAttribute('open');
  await expect(page.locator('.menu-links').getByRole('link', { name: 'Guide' })).toBeVisible();
});

test('no page loads a script besides the header\'s', async ({ page }) => {
  for (const path of PAGES) {
    await page.goto(path);
    const scripts = await page.locator('script').evaluateAll((s) => s.map((e) => (e as HTMLScriptElement).src.replace(/^.*\/_app\/immutable\/assets\//, '').replace(/\.[\w-]+\.js$/, '')));
    expect([path, scripts]).toStrictEqual([path, ['header']]);
  }
});

test('the org page presents Konjir and konnect, and leads to konnect\'s page and its app', async ({ page }) => {
  await page.goto('/');
  const main = page.locator('main');
  await expect(main.getByRole('heading', { level: 2 })).toHaveText(['konnect']);
  await expect(main.getByRole('link', { name: 'konnect’s page →' })).toHaveAttribute('href', '/konnect/');
  await expect(main.getByRole('link', { name: 'Open konnect →' })).toHaveAttribute('href', 'https://konnect.konjir.com/');
  await expect(page.locator('[aria-label="Products"]').getByRole('link')).toHaveText(['konnect']);
  await expect(main.locator('article')).toHaveCount(1);
});
