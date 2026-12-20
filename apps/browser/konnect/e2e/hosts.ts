import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Seeded } from '@konjir/konnect-client/testing';

/**
 * The server the tests run against (playwright.config.ts: apps/server/scripts/konnect-local.ts):
 * konnect's app and the server on one origin.
 */
const PORT = Number(process.env.KONJIR_E2E_PORT ?? 7461);
/** The app, and the server on the same origin. */
export const KONNECT = `http://localhost:${PORT}`;
/** The server's /mcp as the tests' own Node process reaches it. */
export const MCP_FROM_NODE = `http://127.0.0.1:${PORT}/mcp`;
/** How many messages the server is seeded with in hub's #general. */
export const SEEDED_MESSAGES = 300;

/** What the server was seeded with: hub's people's hand-issued tokens, for the tests' own calls, and #general's ids. */
export const seeded = (): Seeded => JSON.parse(readFileSync(process.env.KONJIR_E2E_SEED_FILE!, 'utf8')) as Seeded;

/**
 * Signs `page` in as Ann, the way a person signs in to konnect: konnect's own sign-in, through the
 * stub identity in place of GitHub, which sets konnect's session cookie and comes back to `next`:
 * by default konnect's checks (`/dev`), which say who is signed in.
 */
export async function signIn(page: Page, next = '/dev') {
  // The server takes only so many sign-ins a minute from one address, across the whole suite: past
  // them it says so, and this waits for room and starts again, given the time that takes.
  const allow = page.getByRole('button', { name: 'Allow' });
  const limited = page.getByText('Too many sign-ins just now');
  for (let tries = 0; ; tries++) {
    await page.goto(`${KONNECT}/sign-in?next=${encodeURIComponent(next)}`);
    await page.getByTestId('sign-in-button').click();
    await expect(allow.or(limited)).toBeVisible({ timeout: 15_000 });
    if (await allow.isVisible()) break;
    if (tries >= 6) throw new Error('the server still refuses sign-ins after waiting more than a minute');
    test.info().setTimeout(test.info().timeout + 15_000);
    await page.waitForTimeout(12_000);
  }
  await allow.click();
  await expect(page).toHaveURL(`${KONNECT}${next}`);
  if (next === '/dev') await expect(page.getByTestId('who')).toHaveText('ann in hub');
  else await expect(page.getByTestId('shell')).toBeVisible();
}

/**
 * Starts `page`'s sign-in as the stub account `login` (`stub-<login>`) instead of Ann: the local
 * server's next sign-in is that account's, once (konnect-local.ts's `.next` file). It stops on
 * konnect's consent page, for the test to choose there.
 */
export async function startSignInAs(page: Page, login: string, next = '/') {
  await signInAtStub(page, login, next);
  await expect(page.getByRole('heading', { name: 'Sign in to konnect' })).toBeVisible();
  await expect(page.getByText(`Signed in with Stub as ${login}`)).toBeVisible();
}

/** GitHub's stand-in signs `login` in: the page konnect answers with, whatever it is. */
export async function signInAtStub(page: Page, login: string, next = '/') {
  writeFileSync(`${process.env.KONJIR_E2E_SEED_FILE!}.next`, JSON.stringify({ subject: `stub-${login}`, login }), { mode: 0o600 });
  await page.goto(`${KONNECT}/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByTestId('sign-in-button').click();
}

/** The session cookie's token, as a test's own Node process calls /mcp with it (the browser's script never sees it). */
export const sessionToken = async (page: Page) =>
  decodeURIComponent((await page.context().cookies(KONNECT)).find((c) => c.name === 'konjir_session')!.value);

/** The sign-in konnect (playwright.config.ts): short-lived tokens, and the stub signing in someone new. */
const SIGNIN_PORT = Number(process.env.KONJIR_E2E_SIGNIN_PORT ?? PORT + 1);
export const SIGNIN_KONNECT = `http://localhost:${SIGNIN_PORT}`;
