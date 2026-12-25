// Prototype item 6: konnect's manifest and service worker, through SvelteKit 3's own setup
// (src/service-worker, $app/manifest), served by konnect's server at its root.
import { expect, test } from '@playwright/test';
import { KONNECT, signIn } from './hosts.ts';

test('the manifest names konnect, standalone, at its whole origin, with icons that are served', async ({ request }) => {
  const res = await request.get(`${KONNECT}/manifest.webmanifest`);
  expect(res.status()).toBe(200);
  // Served uncached, as everything outside _app/immutable is.
  expect(res.headers()['cache-control']).toBe('no-cache');
  const m = await res.json();
  expect(m).toMatchObject({ name: 'konnect', short_name: 'konnect', start_url: '/', scope: '/', id: '/', display: 'standalone', theme_color: '#1b1f2c', background_color: '#1b1f2c' });
  for (const icon of m.icons as { src: string; type: string }[]) {
    const r = await request.get(`${KONNECT}${icon.src}`);
    expect([icon.src, r.status(), r.headers()['content-type']?.split(';')[0]]).toStrictEqual([icon.src, 200, icon.type]);
  }
  expect((m.icons as { sizes: string; purpose: string }[]).some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
  const sw = await request.get(`${KONNECT}/service-worker.js`);
  expect([sw.status(), sw.headers()['cache-control']]).toStrictEqual([200, 'no-cache']);
});

test('Chrome finds konnect installable: the manifest parses without errors, and a worker controls the page', async ({ page }) => {
  // Signed in: nobody signed in is sent to sign in, and hub shows only until konnect answers.
  await signIn(page, '/hub');
  await expect(page.getByTestId('team')).toHaveText('hub');
  // Kit registers the worker; it activates, and claims the page.
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)).toBe(`${KONNECT}/service-worker.js`);
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toBe(`${KONNECT}/service-worker.js`);
  const cdp = await page.context().newCDPSession(page);
  const manifest = await cdp.send('Page.getAppManifest');
  expect([manifest.url, manifest.errors]).toStrictEqual([`${KONNECT}/manifest.webmanifest`, []]);
  expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors).toStrictEqual([]);
});

test('konnect starts offline: a page opened with no network is the cached app shell, which routes it', async ({ page, context }) => {
  await page.goto(`${KONNECT}/hub`);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.goto(`${KONNECT}/ops/c/dm/bob?message=m3`);
  await expect(page.getByRole('heading', { name: 'bob', exact: true })).toBeVisible();
  await expect(page.getByTestId('team')).toHaveText('ops');
  await expect(page.getByTestId('signed-out')).toBeVisible();
  await context.setOffline(false);
});

test('on an iPhone in Safari, not on the Home Screen, the Notifications screen says to add konnect there first', async ({ browser }) => {
  const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  // Signed in: nobody signed in is sent to sign in, so the screen would show only until konnect answers.
  await signIn(page, '/hub/notifications');
  await expect(page.getByTestId('install-first')).toContainText('Add to Home Screen');
  await ctx.close();
});
