import { expect, test } from '@playwright/test';
import { KOLAB, KONNECT, signIn } from './hosts.ts';

test('one server: konnect at konnect.konjir.localhost, Kolab at kolab.konjir.localhost, each at its root, with links between them', async ({ page, request }) => {
  await signIn(page);
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(`${KONNECT}/hub`);
  await expect(page).toHaveTitle('hub · konnect');
  await expect(page.getByTestId('shell')).toHaveAttribute('data-team', 'hub');
  // You links to Kolab's own pages (people, invitations, access), at Kolab's root.
  await page.getByTestId('side-you').click();
  await page.getByTestId('to-kolab').click();
  await expect(page).toHaveURL(`${KOLAB}/`);
  await expect(page).toHaveTitle(/(^| · )Kolab$/);
  await expect(page.locator('header .kj-product')).toHaveText('Kolab');
  await expect(page.getByTestId('who')).toHaveText(/^ann in /);
  await page.getByRole('link', { name: 'People' }).first().click();
  await expect(page).toHaveURL(`${KOLAB}/people`);
  // An address of konnect's opens on konnect's host.
  await page.goto(`${KONNECT}/hub/c/channel/general?message=m42`);
  await expect(page.getByTestId('missing')).toBeVisible();

  // The theme switch, on You, kept across a reload.
  // Playwright's browser prefers light, so the page opens in Daybreak; the switch is a radio group.
  await page.goto(`${KONNECT}/hub/you`);
  const predawn = page.getByRole('radio', { name: 'Predawn, the dark theme' });
  await expect(page.getByRole('radio', { name: 'Daybreak, the light theme' })).toHaveAttribute('aria-checked', 'true');
  await predawn.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(predawn).toHaveAttribute('aria-checked', 'true');
  expect(errors).toStrictEqual([]);

  // Kolab's host keeps the server's routes; konnect's answers none of them.
  const health = await request.get(`${KOLAB}/healthz`);
  expect(health.ok()).toBe(true);
  // The server's own answer (a 404 or 401 here, with no identity provider set up), never Kolab's app.
  for (const path of ['/.well-known/oauth-protected-resource', '/api/me', '/oauth/authorize']) {
    const r = await request.get(`${KOLAB}${path}`, { headers: { accept: 'text/html,application/json' }, maxRedirects: 0 });
    expect([path, (await r.text()).includes('__sveltekit')]).toStrictEqual([path, false]);
  }
  const onKonnect = await request.get(`${KONNECT}/healthz`, { headers: { accept: 'application/json' } });
  expect(onKonnect.status()).toBe(404);
  const mcp = await request.post(`${KONNECT}/mcp`, { data: {} });
  expect(mcp.status()).toBe(404);
  // konnect's origin may call Kolab's /mcp across origins (its preflight).
  const pre = await request.fetch(`${KOLAB}/mcp`, { method: 'OPTIONS', headers: { origin: KONNECT, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
  expect([pre.status(), pre.headers()['access-control-allow-origin']]).toStrictEqual([204, KONNECT]);
});
