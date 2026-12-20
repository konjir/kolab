import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Browser, type Page } from '@playwright/test';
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

/**
 * A new agent of Ann's in hub, `ann-<label>`, signed in the way a client on her machine signs one
 * in: it registers, with a listener on this machine for its answer; Ann allows it on konnect's
 * consent page as a new agent of hers, in a browser of its own; and its code is exchanged for the
 * agent's own token (it lasts 15 minutes), with which a test says its state and what it runs with.
 * The seed signs none of her agents in, and a test that removes one removes its own.
 */
export async function newAgent(browser: Browser, label: string): Promise<string> {
  let answered!: (code: string) => void;
  const answer = new Promise<string>((resolve) => { answered = resolve; });
  const listener = createServer((req, res) => { res.end('Signed in.'); answered(new URL(req.url!, KONNECT).searchParams.get('code') ?? ''); });
  await new Promise<void>((resolve) => { listener.listen(0, '127.0.0.1', resolve); });
  const redirect = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/callback`;
  const context = await browser.newContext();
  try {
    const { client_id: client } = await (await fetch(`${KONNECT}/oauth/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'konnect e2e', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' }),
    })).json() as { client_id: string };
    const verifier = randomBytes(32).toString('base64url');
    const page = await context.newPage();
    // `kolab:hub` only preselects the team on the page, where `team:hub` alone asks for Ann's own sign-in, never an agent's; the agent is new, so the page asks its name.
    const asking = `${KONNECT}/oauth/authorize?${new URLSearchParams({
      response_type: 'code', client_id: client, redirect_uri: redirect, state: 'e2e', code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), resource: `${KONNECT}/mcp`, scope: 'konjir kolab:hub',
    })}`;
    const name = page.locator('input[name=agent_label]');
    const limited = page.getByText('Too many sign-ins just now');
    for (let tries = 0; ; tries++) {
      await page.goto(asking);
      await expect(name.or(limited)).toBeVisible({ timeout: 15_000 });
      if (await name.isVisible()) break;
      if (tries >= 6) throw new Error('the server still refuses sign-ins after waiting more than a minute');
      test.info().setTimeout(test.info().timeout + 15_000);
      await page.waitForTimeout(12_000);
    }
    await name.fill(label);
    await page.locator('input[name=as][value=new-agent]').check();
    await page.getByRole('button', { name: 'Allow' }).click();
    const code = await answer;
    const tokens = await (await fetch(`${KONNECT}/oauth/token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client, redirect_uri: redirect, code_verifier: verifier, resource: `${KONNECT}/mcp` }).toString(),
    })).json() as { access_token?: string; error_description?: string };
    if (!tokens.access_token) throw new Error(`the agent ${label} wasn't signed in: ${tokens.error_description ?? 'no token'}`);
    return tokens.access_token;
  } finally {
    await context.close();
    listener.closeAllConnections();
    listener.close();
  }
}

/** The session cookie's token, as a test's own Node process calls /mcp with it (the browser's script never sees it). */
export const sessionToken = async (page: Page) =>
  decodeURIComponent((await page.context().cookies(KONNECT)).find((c) => c.name === 'konjir_session')!.value);

/** The sign-in konnect (playwright.config.ts): short-lived tokens, and the stub signing in someone new. */
const SIGNIN_PORT = Number(process.env.KONJIR_E2E_SIGNIN_PORT ?? PORT + 1);
export const SIGNIN_KONNECT = `http://localhost:${SIGNIN_PORT}`;
