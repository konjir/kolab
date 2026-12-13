import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import type { Seeded } from '@konjir/kolab-client/testing';

/**
 * The Kolab the tests run against (playwright.config.ts: apps/server/scripts/konnect-local.ts):
 * konnect and Kolab as one site, under konjir.localhost. Not konnect.localhost and kolab.localhost:
 * `localhost` is a public suffix to browsers, so those two are two sites, and Kolab's SameSite
 * session cookie never reaches konnect's calls.
 */
const PORT = Number(process.env.KONJIR_E2E_PORT ?? 7461);
export const KONNECT = `http://konnect.konjir.localhost:${PORT}`;
export const KOLAB = `http://kolab.konjir.localhost:${PORT}`;
/** Kolab's /mcp as the tests' own Node process reaches it (Node may not resolve *.localhost). */
export const MCP_FROM_NODE = `http://127.0.0.1:${PORT}/mcp`;
/** How many messages the Kolab is seeded with in hub's #general. */
export const SEEDED_MESSAGES = 300;

/** What the Kolab was seeded with: hub's people's hand-issued tokens, for the tests' own calls, and #general's ids. */
export const seeded = (): Seeded => JSON.parse(readFileSync(process.env.KONJIR_E2E_SEED_FILE!, 'utf8')) as Seeded;

/**
 * Signs `page` in as Ann, the way a person signs in to konnect: Kolab's own sign-in, through the
 * stub identity in place of GitHub, which sets Kolab's session cookie and comes back to `next`:
 * by default konnect's checks (`/dev`), which say who is signed in.
 */
export async function signIn(page: Page, next = '/dev') {
  await page.goto(`${KONNECT}/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByTestId('sign-in-with-kolab').click();
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page).toHaveURL(`${KONNECT}${next}`);
  if (next === '/dev') await expect(page.getByTestId('who')).toHaveText('ann in hub');
  else await expect(page.getByTestId('shell')).toBeVisible();
}

/** The session cookie's token, as a test's own Node process calls /mcp with it (the browser's script never sees it). */
export const sessionToken = async (page: Page) =>
  decodeURIComponent((await page.context().cookies(KOLAB)).find((c) => c.name === 'konjir_session')!.value);

/** The sign-in Kolab (playwright.config.ts): short-lived tokens, and the stub signing in someone new. */
const SIGNIN_PORT = Number(process.env.KONJIR_E2E_SIGNIN_PORT ?? PORT + 1);
export const SIGNIN_KONNECT = `http://konnect.konjir.localhost:${SIGNIN_PORT}`;
export const SIGNIN_KOLAB = `http://kolab.konjir.localhost:${SIGNIN_PORT}`;
