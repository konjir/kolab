/**
 * One sign-in across a person's teams (Lee, 2026-12-12), against the local konnect of
 * playwright.config.ts: Ann owns hub and is in ops (Ed's); lab is Cy's. konnect names the team on
 * each call to konnect's /mcp (the konjir-team header) with the one session cookie, and konnect works
 * there through a team session of its own.
 */
import { expect, test, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, sessionToken, signIn } from './hosts.ts';

const list = (page: Page) => page.getByTestId('message-list');
const row = (page: Page, id: string) => list(page).locator(`[data-id="${id}"]`);
/** ops's seed, beside hub's (apps/server/scripts/konnect-local.ts). */
const ops = () => (seeded() as ReturnType<typeof seeded> & { ops: { tokens: { ed: string }; ids: string[] } }).ops;

/** Every /mcp request the page sends: the team it names, whether it carried a token of its own, and konnect's answer. */
function mcpCalls(page: Page) {
  const seen: { team?: string; authorization?: string; cookie: boolean; status: number }[] = [];
  page.on('response', async (res) => {
    const req = res.request();
    if (!req.url().startsWith(`${KONNECT}/mcp`) || req.method() === 'OPTIONS') return;
    const h = await req.allHeaders();
    seen.push({ team: h['konjir-team'], authorization: h.authorization, cookie: /konjir_session=/.test(h.cookie ?? ''), status: res.status() });
  });
  return seen;
}

/** The queries kept in IndexedDB under each key: one key per person, each query's key's first part its team. */
const cachedTeams = (page: Page) => page.evaluate(() => new Promise<Record<string, string[]>>((done) => {
  const open = indexedDB.open('konnect');
  open.onsuccess = () => {
    const store = open.result.transaction('query-cache').objectStore('query-cache');
    const keys = store.getAllKeys();
    const values = store.getAll();
    values.onsuccess = () => done(Object.fromEntries(keys.result.map((k, i) => {
      const queries = (values.result[i] as { clientState?: { queries?: { queryKey: unknown[] }[] } }).clientState?.queries ?? [];
      return [String(k), [...new Set(queries.map((q) => String(q.queryKey[0])))].sort()];
    })));
  };
  open.onerror = () => done({});
}));

test.beforeEach(async ({ page }) => { await signIn(page); });

test('one sign-in, two teams: the home lists them, and /hub/… and /ops/… each read their own team, back and forth, with the one cookie', async ({ page }) => {
  const calls = mcpCalls(page);
  const hubNewest = seeded().ids.at(-1)!;
  const opsNewest = ops().ids.at(-1)!;
  await page.goto(`${KONNECT}/dev`);
  await expect(page.getByTestId('teams').getByRole('link')).toHaveText(['hub', 'ops']);

  // Within the app (Kit's router, no reload): ops's #general, then hub's through the team menu, then back.
  await page.getByTestId('teams').getByRole('link', { name: 'ops' }).click();
  await expect(page).toHaveURL(`${KONNECT}/ops`);
  await page.getByTestId('nav-tab-channels').click();
  await page.getByTestId('channel-row-general').click();
  await expect(page).toHaveURL(`${KONNECT}/ops/c/channel/general`);
  await expect(row(page, opsNewest)).toBeVisible();
  await expect(row(page, opsNewest)).toContainText('Ops message 3');
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');

  await page.getByTestId('team-switcher').click();
  await page.getByTestId('team-hub').click();
  await expect(page).toHaveURL(`${KONNECT}/hub`);
  await expect(page.getByTestId('team-switcher-sheet')).not.toBeVisible();
  // Each team keeps its own tab: hub's is Chats still.
  await expect(page.getByTestId('nav-tab-chats')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('nav-tab-channels').click();
  await page.getByTestId('channel-row-general').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
  await expect(row(page, hubNewest)).toBeVisible();
  await expect(row(page, opsNewest)).toHaveCount(0);
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');

  for (let i = 0; i < 2; i++) await page.goBack();
  await expect(page).toHaveURL(`${KONNECT}/ops/c/channel/general`);
  await expect(row(page, opsNewest)).toBeVisible();
  await expect(row(page, hubNewest)).toHaveCount(0);
  await expect(page.getByTestId('shell')).toHaveAttribute('data-team', 'ops');

  // Every call carried the cookie and no token of its own, each team's naming it, and none was refused.
  expect(calls.length).toBeGreaterThan(0);
  for (const c of calls) expect(c).toMatchObject({ authorization: undefined, cookie: true });
  expect(new Set(calls.map((c) => c.team))).toEqual(new Set([undefined, 'hub', 'ops']));
  expect(calls.filter((c) => c.status >= 400)).toStrictEqual([]);

  // One person's cache, holding both teams' queries.
  await expect.poll(() => cachedTeams(page), { timeout: 5_000 }).toMatchObject({ 'konnect.query-cache.ann': expect.arrayContaining(['hub', 'ops']) });
  expect(Object.keys(await cachedTeams(page))).toStrictEqual(['konnect.query-cache.ann']);
});

test('a message another member sends in ops arrives over ops\'s live stream', async ({ page }) => {
  await page.goto(`${KONNECT}/ops/c/channel/general`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
  const ed = await teamClient(MCP_FROM_NODE, fixedToken(ops().tokens.ed));
  const { sent } = await konnectApi(ed).sendChannelMessage('general', `Ed in ops, ${Date.now()}`);
  await ed.close();
  await expect(row(page, sent.id)).toBeVisible({ timeout: 10_000 });
});

test('a team Ann isn\'t in is refused, and she stays signed in to hers', async ({ page }) => {
  const calls = mcpCalls(page);
  await page.goto(`${KONNECT}/lab`);
  await expect(page.getByTestId('not-member')).toHaveText(/You aren't a member of lab/);
  await page.goto(`${KONNECT}/lab/c/channel/general`);
  await expect(page.getByTestId('not-member')).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  expect(calls.filter((c) => c.team === 'lab').map((c) => c.status)).toContain(403);
  // Still signed in, everywhere she is a member.
  await page.goto(`${KONNECT}/dev`);
  await expect(page.getByTestId('who')).toHaveText('ann in hub');
  await expect(page.getByTestId('ended')).toHaveCount(0);
  await page.goto(`${KONNECT}/ops/c/channel/general`);
  await expect(row(page, ops().ids.at(-1)!)).toBeVisible();
});

test('the team menu holds this browser\'s theme, at a desk and on a phone', async ({ page }) => {
  const html = page.locator('html');
  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await page.goto(`${KONNECT}/hub`);
    await page.getByTestId('team-switcher').click();
    const menu = page.getByTestId('team-switcher-sheet');
    await expect(menu).toContainText('You\'re ann');
    for (const [choice, name] of [['light', 'Daybreak'], ['dark', 'Predawn'], ['light', 'Daybreak']] as const) {
      await menu.locator(`[data-theme-choice="${choice}"]`).click();
      await expect(html).toHaveAttribute('data-theme', choice);
      await expect(menu.getByTestId('theme-name')).toHaveText(name);
      await expect(menu.locator(`[data-theme-choice="${choice}"]`)).toHaveAttribute('aria-checked', 'true');
    }
    // Kept for this browser: Daybreak still, opened again; then Predawn for the next width.
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await page.getByTestId('team-switcher').click();
    await expect(menu.getByTestId('theme-name')).toHaveText('Daybreak');
    await menu.locator('[data-theme-choice="dark"]').click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
  }
});

test('signing out ends the sign-in in both teams, and deletes the one cache', async ({ page, context }) => {
  await page.goto(`${KONNECT}/ops/c/channel/general`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  await page.goto(`${KONNECT}/hub/c/channel/general`);
  await expect(list(page)).toHaveAttribute('data-placed', 'true');
  const token = await sessionToken(page);
  // From the team menu, on a phone (message-list.spec.ts signs out at a desk).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${KONNECT}/hub`);
  await page.getByTestId('team-switcher').click();
  await expect(page.getByTestId('team-switcher-sheet')).toContainText('Signs you out of konnect in this browser');
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in-link')).toBeVisible();
  await expect.poll(() => cachedTeams(page)).toStrictEqual({});
  // The old cookie opens neither team at konnect.
  for (const team of ['hub', 'ops']) {
    const r = await context.request.post(`${KONNECT}/mcp`, {
      headers: { origin: KONNECT, cookie: `konjir_session=${encodeURIComponent(token)}`, 'konjir-team': team, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect([team, r.status()]).toStrictEqual([team, 401]);
  }
  // The conversation says so, until the team's layout goes to sign in.
  await page.goto(`${KONNECT}/ops/c/channel/general`);
  await expect(page.getByTestId('signed-out').or(page.getByTestId('sign-in-button'))).toBeVisible();
});
