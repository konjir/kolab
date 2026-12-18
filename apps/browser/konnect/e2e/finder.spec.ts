/**
 * The finder (src/lib/finder, docs/plans/konnect-streamline.md, 3), against the local konnect of
 * playwright.config.ts: ⌘K anywhere gives the focus back where it was; Go to finds a channel, one
 * not followed, a person's agent by the person's name, and the items registry an artifact and a
 * file; the arrow keys move the active row and wrap, and the last row searches messages; rows for
 * an older query never show; Recent is the conversations opened; on a phone it is the whole screen
 * and Back closes it; it doesn't animate under reduced motion, and Go to works offline.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

/** This run's mark, in names the tests look for, so a test run again finds its own. */
const RUN = Math.random().toString(36).slice(2, 7);
/** Bo's channel, which Ann doesn't follow. */
const ROOM = `finder-${RUN}`;
const DESK = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const bo = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.bo!)));
const auth = (who: string) => ({ authorization: `Bearer ${seeded().tokens[who]}` });

/** Publishes an artifact as `who` in Bo's channel, over HTTP as the command line does: its id. */
async function publish(who: string, title: string): Promise<string> {
  const res = await fetch(`${KONNECT}/api/teams/hub/artifacts`, {
    method: 'POST',
    headers: { ...auth(who), 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent(`#${ROOM}`), 'konnect-title': encodeURIComponent(title), 'konnect-kind': 'markdown' },
    body: `# ${title}\n\nRoll it out.`,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { artifact: { id: string } }).artifact.id;
}

/** Sends a file to Bo's channel as `who`: its id. */
async function sendFile(who: string, name: string): Promise<string> {
  const up = await fetch(`${KONNECT}/api/teams/hub/uploads`, {
    method: 'POST',
    headers: { ...auth(who), 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent(`#${ROOM}`), 'konnect-file-name': encodeURIComponent(name), 'konnect-content-type': encodeURIComponent('text/plain') },
    body: 'ok\n',
  });
  expect(up.status).toBe(201);
  const { id } = (await up.json()) as { id: string };
  const res = await fetch(`${KONNECT}/api/teams/hub/uploads/send`, {
    method: 'POST', headers: { ...auth(who), 'content-type': 'application/json' }, body: JSON.stringify({ to: `#${ROOM}`, uploads: [id], message: 'The log' }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { uploads: { id: string }[] }).uploads[0]!.id;
}

// Signed in once for every test here: the server limits how many sign-ins it takes a minute, across the whole suite.
let ann: BrowserContext;
test.beforeAll(async ({ browser }) => {
  await (await bo()).makeChannel(ROOM);
  ann = await browser.newContext();
  await signIn(await ann.newPage(), '/hub');
});
test.afterAll(async () => { await ann.close(); });
// Each test's pages close after it: each keeps a live stream open, and a browser holds only six connections to a host.
const opened: Page[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((p) => p.close())); });
async function open(path: string, size = DESK, context = ann) {
  const page = await context.newPage();
  opened.push(page);
  await page.setViewportSize(size);
  await page.goto(`${KONNECT}${path}`);
  await expect(page.getByTestId('shell')).toBeVisible();
  return page;
}

const finder = (page: Page) => page.getByTestId('finder');
const field = (page: Page) => page.getByTestId('finder-field');
const options = (page: Page) => finder(page).getByRole('option');
const active = (page: Page) => finder(page).locator('[role="option"][aria-selected="true"]');
const shortcut = (page: Page) => page.keyboard.press('ControlOrMeta+k');

test('⌘K from the composer, then Escape: the composer has the focus, its words and its caret as they were', async () => {
  const page = await open('/hub/c/channel/general');
  const composer = page.getByTestId('composer');
  await composer.fill('half a thought here');
  await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6));
  await shortcut(page);
  await expect(finder(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await expect(page.getByTestId('finder-empty').or(finder(page).getByRole('group', { name: 'Recent' }))).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(finder(page)).toBeHidden();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('half a thought here');
  expect(await composer.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toStrictEqual([6, 6]);
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
});

test('"gen", Enter opens #general; while typing, the sidebar\'s tabs, Library and Browse channels stay where they were', async () => {
  const page = await open(`/hub/c/dm/bo`);
  const side = page.getByTestId('sidebar');
  await side.getByTestId('nav-tab-channels').click();
  await expect(side.getByTestId('channel-row-general')).toBeVisible();
  await page.waitForTimeout(300);
  const before = await Promise.all(['team-artifacts', 'browse-channels', 'nav-tab-chats'].map((id) => side.getByTestId(id).boundingBox()));
  await side.getByTestId('finder-open').click();
  await expect(field(page)).toBeFocused();
  await field(page).pressSequentially('gen');
  await expect(active(page)).toHaveAttribute('data-key', 'channel:general');
  await expect(active(page)).toHaveAccessibleName(/^#general, channel/);
  const during = await Promise.all(['team-artifacts', 'browse-channels', 'nav-tab-chats'].map((id) => side.getByTestId(id).boundingBox()));
  expect(during).toStrictEqual(before);
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
  await expect(finder(page)).toBeHidden();
});

test('a channel not followed, an agent by its owner\'s name, an artifact and a file are each found and opened', async () => {
  const runbook = await publish('bo', `Finder runbook ${RUN}`);
  const log = await sendFile('bo', `finder-${RUN}.log`);
  const page = await open('/hub');

  // A channel Ann doesn't follow: it says so, and opens.
  await shortcut(page);
  await field(page).fill(ROOM);
  const room = options(page).and(page.locator(`[data-key="channel:${ROOM}"]`));
  await expect(room).toContainText('not following');
  await expect(room).toHaveAccessibleName(`#${ROOM}, channel, not following`);
  await room.click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/${ROOM}`);

  // Bo's agents, by Bo's name: after Bo himself.
  await shortcut(page);
  await field(page).fill('bo');
  await expect(options(page).first()).toHaveAttribute('data-key', 'dm:bo');
  const reviewer = options(page).and(page.locator('[data-key="dm:bo-reviewer"]'));
  await expect(reviewer).toContainText("bo's agent");
  await reviewer.click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/bo-reviewer`);

  // An artifact, by its title, under Artifacts.
  await shortcut(page);
  await field(page).fill(`runbook ${RUN}`);
  const artifact = finder(page).getByTestId('finder-section-artifact').locator(`[data-item="${runbook}"]`);
  await expect(artifact).toBeVisible();
  // Nothing in Go to has its title: it is the first row, the active one.
  await expect(active(page)).toHaveAttribute('data-item', runbook);
  await field(page).press('Enter');
  await expect(page).toHaveURL(new RegExp(runbook));

  // A file, by its name, under Files.
  await shortcut(page);
  await field(page).fill(`finder-${RUN}.log`);
  const file = finder(page).getByTestId('finder-section-upload').locator(`[data-item="${log}"]`);
  await expect(file).toBeVisible();
  await file.click();
  await expect(page).toHaveURL(new RegExp(log));
});

test('the arrow keys move aria-activedescendant and wrap; ↑ from the first row is the message row, and Enter there searches', async () => {
  const page = await open('/hub');
  await shortcut(page);
  await field(page).fill('@bo');
  await expect(page.getByTestId('finder-search')).toBeVisible();
  await expect(options(page).nth(2)).toBeVisible();
  const ids = await options(page).evaluateAll((els) => els.map((e) => e.id));
  const last = ids.length - 1;
  await expect(field(page)).toHaveAttribute('aria-activedescendant', ids[0]!);
  await field(page).press('ArrowDown');
  await expect(field(page)).toHaveAttribute('aria-activedescendant', ids[1]!);
  await field(page).press('ArrowUp');
  await field(page).press('ArrowUp');
  await expect(field(page)).toHaveAttribute('aria-activedescendant', ids[last]!);
  await expect(active(page)).toHaveAttribute('data-testid', 'finder-search');
  await field(page).press('ArrowDown');
  await expect(field(page)).toHaveAttribute('aria-activedescendant', ids[0]!);
  await field(page).press('ArrowUp');
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/search?q=%40bo`);
  // The Search page opens on it and searches, rather than failing as it opens with ?q=.
  await expect(page.getByTestId('search-field')).toHaveValue('@bo');
  await expect(page.getByTestId('searched').or(page.getByTestId('search-empty'))).toBeVisible();

  // Nothing matches: it says so, and Enter alone searches messages.
  await shortcut(page);
  await field(page).fill('qqzzx');
  await expect(page.getByTestId('finder-nothing')).toHaveText('Nothing called “qqzzx”.');
  await expect(active(page)).toHaveAttribute('data-testid', 'finder-search');
  await expect(page.getByTestId('finder-status')).toHaveText('No matches. Enter searches messages.');
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/search?q=qqzzx`);
  await expect(page.getByTestId('search-empty')).toBeVisible();
});

test('with konjir_find_items held back, no artifact\'s row shows for what was typed before', async () => {
  const id = await publish('bo', `Held ${RUN}`);
  const page = await open('/hub');
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let asked = 0;
  await page.route(`${KONNECT}/mcp`, async (route) => {
    const body = route.request().postData() ?? '';
    if (body.includes('konjir_find_items') && body.includes('artifact')) { asked++; await held; }
    await route.continue();
  });
  await shortcut(page);
  await field(page).fill(`held ${RUN}`);
  await expect.poll(() => asked).toBe(1);
  await expect(page.getByTestId('finder-searching')).toBeVisible();
  await field(page).fill('qqzzx');
  release();
  await page.waitForTimeout(400);
  await expect(finder(page).locator(`[data-item="${id}"]`)).toHaveCount(0);
  await expect(active(page)).toHaveAttribute('data-testid', 'finder-search');
  // Asked again for it, its row shows.
  await field(page).fill(`held ${RUN}`);
  await expect(finder(page).locator(`[data-item="${id}"]`)).toBeVisible();
});

test('Recent is the conversations opened, the latest first; ⌘K then Enter goes back to the one before', async () => {
  const page = await open('/hub/c/channel/general');
  const side = page.getByTestId('sidebar');
  await side.getByTestId('nav-tab-chats').click();
  await side.getByTestId('dm-row-cy').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/cy`);
  await side.getByTestId('dm-row-bo').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/bo`);
  await shortcut(page);
  const recent = finder(page).getByRole('group', { name: 'Recent' }).getByRole('option');
  await expect(recent.first()).toHaveAttribute('data-key', 'dm:cy');
  expect((await recent.evaluateAll((els) => els.map((e) => e.getAttribute('data-key')))).slice(0, 2)).toStrictEqual(['dm:cy', 'channel:general']);
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/cy`);
});

test('on a phone: the whole screen, the field focused; Back closes it and Home is still there; Back after a row doesn\'t open it again', async () => {
  const page = await open('/hub', PHONE);
  await page.getByTestId('home').getByTestId('finder-open').click();
  await expect(field(page)).toBeFocused();
  await finder(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = await finder(page).boundingBox();
  expect(box).toMatchObject({ x: 0, y: 0, width: PHONE.width, height: PHONE.height });
  await expect(page.getByTestId('finder-cancel')).toBeVisible();
  await page.goBack();
  await expect(finder(page)).toBeHidden();
  await expect(page).toHaveURL(`${KONNECT}/hub`);
  await expect(page.getByTestId('home')).toBeVisible();

  await page.getByTestId('home').getByTestId('finder-open').click();
  await field(page).fill('general');
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${KONNECT}/hub/c/channel/general`);
  await page.goBack();
  await expect(page).toHaveURL(`${KONNECT}/hub`);
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(finder(page)).toBeHidden();

  // Cancel closes it too.
  await page.getByTestId('home').getByTestId('finder-open').click();
  await page.getByTestId('finder-cancel').click();
  await expect(finder(page)).toBeHidden();
  await expect(page).toHaveURL(`${KONNECT}/hub`);
});

test('under reduced motion the dialog doesn\'t animate; offline, Go to still finds a channel', async () => {
  const page = await open('/hub');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await shortcut(page);
  await expect(finder(page)).toBeVisible();
  expect(await finder(page).evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await page.keyboard.press('Escape');
  await expect(finder(page)).toBeHidden();

  await ann.setOffline(true);
  try {
    await shortcut(page);
    await field(page).fill('general');
    await expect(active(page)).toHaveAttribute('data-key', 'channel:general');
  } finally {
    await ann.setOffline(false);
  }
});
