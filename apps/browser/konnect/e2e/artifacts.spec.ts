/**
 * Artifacts in konnect's app (docs/plans/konnect-artifacts.md, "The app" and "Public links"),
 * against the local server (apps/server/scripts/konnect-local.ts, artifacts in a folder): one Bo
 * publishes over HTTP, as the command line does, shows as a card in hub's #general; on a desk it
 * opens in the panel beside the conversation, in the address, and Escape or Back closes it; on a
 * phone it opens its own page. A live page runs in its sandboxed frame, apart from konnect. Ann
 * posts one from the composer; she publishes a link that a signed-out visitor opens, which keeps
 * showing the version published until it is published again, and is gone once taken down.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { KONNECT, seeded, signIn } from './hosts.ts';

const GENERAL = '/hub/c/channel/general';

/** Publishes `text` in hub's #general as `who`, over HTTP with their token, as the command line does. */
async function publish(who: string, text: string, h: Record<string, string>) {
  const headers: Record<string, string> = { authorization: `Bearer ${seeded().tokens[who]}`, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#general') };
  for (const [k, v] of Object.entries(h)) headers[`konnect-${k}`] = encodeURIComponent(v);
  const res = await fetch(`${KONNECT}/api/teams/hub/artifacts`, { method: 'POST', headers, body: text });
  expect(res.status).toBe(201);
  return ((await res.json()) as { artifact: { id: string } }).artifact.id;
}

async function addVersion(who: string, id: string, text: string) {
  const res = await fetch(`${KONNECT}/api/teams/hub/artifacts/${id}/versions`, {
    method: 'POST', headers: { authorization: `Bearer ${seeded().tokens[who]}`, 'content-type': 'application/octet-stream' }, body: text,
  });
  expect(res.status).toBe(201);
}

// Signed in once for every test here: the server limits how many sign-ins it takes a minute, across the whole suite.
let ann: BrowserContext;
test.beforeAll(async ({ browser }) => {
  ann = await browser.newContext();
  await signIn(await ann.newPage(), GENERAL);
});
test.afterAll(async () => { await ann.close(); });
// Each test's pages close after it: each keeps a live stream open, and a browser holds only six
// connections to a host, so pages left open would hold up a later test's requests.
const opened: Page[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((p) => p.close())); });
/** A page of Ann's, signed in, at `path`. */
async function open(path: string, size?: { width: number; height: number }) {
  const page = await ann.newPage();
  opened.push(page);
  if (size) await page.setViewportSize(size);
  await page.goto(`${KONNECT}${path}`);
  await expect(page.getByTestId('shell')).toBeVisible();
  return page;
}

const card = (page: Page, id: string) => page.locator(`[data-testid="artifact-card"][data-artifact="${id}"]`);

test('a published artifact is a card; on a desk it opens beside the conversation, in the address, and Escape and Back close it', async () => {
  const id = await publish('bo', '# Launch plan\n\nShip it on **Friday**.', { title: 'Launch plan', kind: 'markdown', message: 'The plan, for review' });
  const page = await open(GENERAL);
  await expect(card(page, id)).toBeVisible();
  await expect(card(page, id).getByTestId('artifact-card-title')).toHaveText('Launch plan');
  // The card's lines are drawn as the card; the words before them stay.
  await expect(page.getByTestId('message').filter({ has: card(page, id) })).toContainText('The plan, for review');
  await expect(page.getByTestId('message').filter({ has: card(page, id) })).not.toContainText('📎');

  await card(page, id).click();
  await expect(page).toHaveURL(`${KONNECT}${GENERAL}?artifact=${id}`);
  const panel = page.getByTestId('artifact-panel');
  await expect(panel.getByTestId('artifact-title')).toHaveText('Launch plan');
  await expect(panel.getByTestId('artifact-text')).toContainText('Ship it on Friday.');
  await expect(page.getByTestId('message-list')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(`${KONNECT}${GENERAL}`);

  await card(page, id).click();
  await expect(panel).toBeVisible();
  await page.goBack();
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(`${KONNECT}${GENERAL}`);

  // Reloading an address with the panel keeps it open.
  await page.goto(`${KONNECT}${GENERAL}?artifact=${id}`);
  await expect(page.getByTestId('artifact-panel').getByTestId('artifact-title')).toHaveText('Launch plan');
});

test('on a phone a card opens the artifact\'s own page', async () => {
  const id = await publish('bo', 'export const answer = 42;\n', { title: 'answer.ts', 'file-name': 'answer.ts' });
  const page = await open(GENERAL, { width: 400, height: 800 });
  await card(page, id).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/artifacts/${id}`);
  await expect(page.getByTestId('artifact-page-title')).toHaveText('answer.ts');
  await expect(page.getByTestId('artifact-text')).toContainText('export const answer = 42;');
});

test('a live page runs in its sandboxed frame, with no reach to konnect\'s cookies, storage or page', async () => {
  const id = await publish('bo', '<!doctype html><html><body><h1 id="h">Hello from a page</h1></body></html>', { title: 'A page', kind: 'html' });
  const page = await open(`${GENERAL}?artifact=${id}`);
  const frame = page.frameLocator('[data-testid="artifact-frame"]');
  await expect(frame.locator('#h')).toHaveText('Hello from a page');
  const inside = page.frames().find((f) => f.url().includes(`/artifacts/${id}/frame`))!;
  const reach = await inside.evaluate(() => {
    const tryIt = (f: () => unknown) => { try { f(); return 'reached'; } catch { return 'refused'; } };
    return { cookie: tryIt(() => document.cookie), storage: tryIt(() => localStorage.length), parent: tryIt(() => window.parent.document.title), origin: window.origin };
  });
  expect(reach).toStrictEqual({ cookie: 'refused', storage: 'refused', parent: 'refused', origin: 'null' });
});

test('Ann makes a new artifact from the composer, and it opens beside the conversation', async () => {
  const page = await open(GENERAL);
  await page.getByTestId('new-artifact').click();
  const dialog = page.getByTestId('publish-dialog');
  await dialog.getByTestId('publish-title').fill('Standup notes');
  await dialog.getByTestId('publish-text').fill('- shipped the card\n- next: the panel');
  await dialog.getByTestId('publish-post').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('artifact-panel').getByTestId('artifact-title')).toHaveText('Standup notes');
  await expect(page.getByTestId('message-list').getByTestId('artifact-card-title').filter({ hasText: 'Standup notes' })).toBeVisible();
});

test("Ann makes a new artifact from the team's Artifacts, picking the channel it goes in", async () => {
  const page = await open('/hub/artifacts');
  await page.getByTestId('artifacts').getByTestId('new-artifact').click();
  const dialog = page.getByTestId('publish-dialog');
  await dialog.getByTestId('publish-to').selectOption('#general');
  await dialog.getByTestId('publish-title').fill('Made from the list');
  await dialog.getByTestId('publish-kind').selectOption('html');
  await dialog.getByTestId('publish-text').fill('<h1>Hello</h1>');
  await dialog.getByTestId('publish-post').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('artifact-panel').getByTestId('artifact-title')).toHaveText('Made from the list');
  await expect(page.getByTestId('artifact-list').getByTestId('artifact-row').filter({ hasText: 'Made from the list' })).toBeVisible();
});

test('a public link: a signed-out visitor sees the version published, not a later one until it is published again, and nothing once it is taken down', async ({ browser }) => {
  const id = await publish('ann', 'First draft', { title: 'Shared notes', kind: 'markdown' });
  const page = await open(`${GENERAL}?artifact=${id}`);
  const panel = page.getByTestId('artifact-panel');
  await panel.getByTestId('artifact-share').click();
  await panel.getByTestId('artifact-public').check();
  // At the server's own address (127.0.0.1 here), opened at the tests' (localhost).
  const link = await panel.getByTestId('artifact-public-url').inputValue();
  expect(link).toMatch(/^http:\/\/[^/]+\/a\/[A-Za-z0-9_-]+$/);
  const url = `${KONNECT}${new URL(link).pathname}`;

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(url);
  await expect(visitor.getByTestId('public-title')).toHaveText('Shared notes');
  await expect(visitor.getByTestId('public-banner')).toContainText('Made by ann in team hub, shared publicly. Not a konnect page.');
  await expect(visitor.getByTestId('artifact-text')).toContainText('First draft');
  await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

  // A new version: the link still shows v1, until v2 is published.
  await addVersion('ann', id, 'Second draft');
  await page.goto(`${KONNECT}${GENERAL}?artifact=${id}`);
  await expect(panel.getByTestId('artifact-version')).toHaveText('v2 of 2');
  await visitor.reload();
  await expect(visitor.getByTestId('artifact-text')).toContainText('First draft');
  await panel.getByTestId('artifact-share').click();
  await panel.getByTestId('artifact-republish').click();
  await expect(panel.getByTestId('artifact-republish')).toBeHidden();
  await visitor.reload();
  await expect(visitor.getByTestId('artifact-text')).toContainText('Second draft');

  // Taken down: nothing there.
  await panel.getByTestId('artifact-public').uncheck();
  await expect(panel.getByTestId('artifact-public-url')).toBeHidden();
  await visitor.reload();
  await expect(visitor.getByTestId('public-missing')).toBeVisible();
});
