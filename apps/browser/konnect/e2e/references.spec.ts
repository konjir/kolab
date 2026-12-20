/**
 * References in konnect's app (docs/plans/konnect-references.md), against the local server
 * (apps/server/scripts/konnect-local.ts): what Bo's messages point at is drawn for Ann, chips with
 * the items' live titles inside a sentence and cards on lines of their own, a channel's #name too;
 * a link to another host, a relative one or an unknown #name stays words. An artifact in Bo's DM
 * with Cy is a locked chip for Ann that tells her nothing of it; a deleted one says "Deleted". `#`
 * in the composer picks a channel, an artifact or a file, with the arrow keys, and a reference is
 * deleted whole; on a phone the attach menu's Link to… does the same in a sheet. A file becomes an
 * artifact with Make an artifact, and the Library lists files beside artifacts.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const GENERAL = '/hub/c/channel/general';
/** The tests' own channel, so the messages they send leave #general's newest where other tests expect them. */
const ROOM = '/hub/c/channel/refs';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const bo = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.bo!)));
/** This run's mark, in names the tests look for, so a test run again finds its own. */
const RUN = Math.random().toString(36).slice(2, 7);
const auth = (who: string) => ({ authorization: `Bearer ${seeded().tokens[who]}` });

/** Publishes an artifact as `who` in `to` (hub's #refs by default), over HTTP as the command line does: its id and link. */
async function publish(who: string, text: string, title: string, to = '#refs'): Promise<{ id: string; link: string }> {
  const res = await fetch(`${KONNECT}/api/teams/hub/artifacts`, {
    method: 'POST',
    headers: { ...auth(who), 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent(to), 'konnect-title': encodeURIComponent(title), 'konnect-kind': 'markdown' },
    body: text,
  });
  expect(res.status).toBe(201);
  const { artifact } = (await res.json()) as { artifact: { id: string; link: string } };
  return artifact;
}

/** Sends a file to hub's #refs as `who`: its id and link. */
async function sendFile(who: string, name: string, type: string, bytes: Buffer | string, message: string): Promise<{ id: string; link: string }> {
  const up = await fetch(`${KONNECT}/api/teams/hub/uploads`, {
    method: 'POST',
    headers: { ...auth(who), 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#refs'), 'konnect-file-name': encodeURIComponent(name), 'konnect-content-type': encodeURIComponent(type) },
    body: typeof bytes === 'string' ? bytes : new Uint8Array(bytes),
  });
  expect(up.status).toBe(201);
  const { id } = (await up.json()) as { id: string };
  const res = await fetch(`${KONNECT}/api/teams/hub/uploads/send`, {
    method: 'POST', headers: { ...auth(who), 'content-type': 'application/json' }, body: JSON.stringify({ to: '#refs', uploads: [id], message }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { uploads: { id: string; link: string }[] }).uploads[0]!;
}

// Signed in once for every test here: the server limits how many sign-ins it takes a minute, across the whole suite.
let ann: BrowserContext;
test.beforeAll(async ({ browser }) => {
  await (await bo()).makeChannel('refs').catch(() => undefined);
  ann = await browser.newContext();
  await signIn(await ann.newPage(), GENERAL);
});
test.afterAll(async () => { await ann.close(); });
// Each test's pages close after it: each keeps a live stream open, and a browser holds only six
// connections to a host, so pages left open would hold up a later test's requests.
const opened: Page[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((p) => p.close())); });
async function open(path: string, size?: { width: number; height: number }) {
  const page = await ann.newPage();
  opened.push(page);
  if (size) await page.setViewportSize(size);
  await page.goto(`${KONNECT}${path}`);
  await expect(page.getByTestId('shell')).toBeVisible();
  return page;
}
const messageWith = (page: Page, text: string) => page.getByTestId('message').filter({ hasText: text });
const chip = (scope: ReturnType<Page['locator']>, kind: string) => scope.locator(`[data-testid="item-chip"][data-kind="${kind}"]`);

test('a message\'s references: chips with live titles inside a sentence, a card on a line of its own, a channel by name; a forged link stays words', async () => {
  const runbook = await publish('bo', '# Deploy\n\nRoll it out.', `Deploy runbook ${RUN}`);
  const log = await sendFile('bo', `deploy-1214-${RUN}.log`, 'text/plain', 'ok\n', 'The log');
  const shot = await sendFile('bo', `shot-${RUN}.png`, 'image/png', PNG, 'A shot');
  const path = new URL(runbook.link).pathname;
  await (await bo()).sendChannelMessage('refs', [
    `Refs ${RUN}: read [Old name](${runbook.link}) in #general, the log ${log.link} and [the shot](${shot.link}).`,
    runbook.link,
    `Forged: https://elsewhere.example${path} and ${path} and #nowhere`,
  ].join('\n'));
  const page = await open(ROOM);
  const msg = messageWith(page, `Refs ${RUN}: read`);
  // Live titles, not the labels written.
  await expect(chip(msg, 'artifact').getByTestId('item-chip-title')).toHaveText(`Deploy runbook ${RUN}`);
  await expect(chip(msg, 'upload').getByTestId('item-chip-title')).toHaveText([`deploy-1214-${RUN}.log`, `shot-${RUN}.png`]);
  await expect(chip(msg, 'channel')).toHaveText('general');
  await expect(chip(msg, 'channel')).toHaveAttribute('href', '/hub/c/channel/general');
  // On a line of its own: the artifact's card.
  await expect(msg.locator(`[data-testid="artifact-card"][data-artifact="${runbook.id}"]`)).toBeVisible();
  // Uploads pointed at are never the message's own files.
  await expect(msg.getByTestId('upload-image')).toHaveCount(0);
  // Another host's link, a relative one and an unknown #name stay words.
  await expect(msg).toContainText(`https://elsewhere.example${path}`);
  await expect(msg).toContainText(`and ${path} and #nowhere`);
  await expect(msg.getByTestId('item-chip')).toHaveCount(4);

  // An image's chip shows a preview while pointed at, and opens the lightbox.
  const shotChip = chip(msg, 'upload').filter({ hasText: `shot-${RUN}.png` });
  await shotChip.hover();
  await expect(shotChip.locator('.preview')).toBeVisible();
  await shotChip.click();
  await expect(page.getByTestId('upload-lightbox')).toBeVisible();
  await expect(page.getByTestId('lightbox-name')).toHaveText(`shot-${RUN}.png`);
  await page.getByTestId('lightbox-close').click();
  // An artifact's chip opens it beside the conversation, as its card does.
  await chip(msg, 'artifact').click();
  await expect(page).toHaveURL(`${KONNECT}${ROOM}?artifact=${runbook.id}`);
  await expect(page.getByTestId('artifact-panel').getByTestId('artifact-title')).toHaveText(`Deploy runbook ${RUN}`);
  await page.keyboard.press('Escape');
  // A file's chip opens its page.
  await chip(msg, 'upload').filter({ hasText: `deploy-1214-${RUN}.log` }).click();
  await expect(page.getByTestId('upload-name')).toHaveText(`deploy-1214-${RUN}.log`);
});

test('an artifact in a DM, pointed at in a channel, is a locked chip for someone outside it, and nothing of it reaches them; a deleted one says "Deleted"', async () => {
  const secret = await publish('bo', '# Salaries\n\nnot for #refs', `Real secret title ${RUN}`, 'cy');
  const doomed = await publish('bo', 'soon gone', `Doomed notes ${RUN}`);
  const reads: string[] = [];
  const page = await ann.newPage();
  opened.push(page);
  page.on('response', async (r) => { if (r.url().endsWith('/mcp') && r.request().headers()['mcp-name'] === 'konjir_read_items') reads.push(await r.text().catch(() => '')); });
  await page.goto(`${KONNECT}${ROOM}`);
  await expect(page.getByTestId('shell')).toBeVisible();
  await (await bo()).sendChannelMessage('refs', `Locked ${RUN}: [Cy's draft](${secret.link}) and [Doomed notes](${doomed.link})\n${secret.link}`);
  const del = await fetch(`${KONNECT}/api/teams/hub/artifacts/${doomed.id}`, { method: 'DELETE', headers: auth('bo') });
  expect(del.ok).toBe(true);
  await page.reload();
  const msg = messageWith(page, `Locked ${RUN}:`);
  const locked = msg.locator('[data-testid="item-chip"][data-state="forbidden"]');
  await expect(locked).toHaveCount(2);
  await expect(locked.first()).toHaveText(/Cy's draft/);
  await expect(locked.first()).toHaveAttribute('title', "You can't open this");
  // On its own line, where a card would be: locked too, and saying so; no card is drawn or read.
  await expect(locked.nth(1)).toContainText("You can't open this");
  await expect(msg.getByTestId('artifact-card')).toHaveCount(0);
  const gone = msg.locator('[data-testid="item-chip"][data-state="gone"]');
  await expect(gone).toContainText('Deleted');
  // Nothing of the DM's artifact reached Ann: not its title, kind, maker or conversation.
  await expect(page.locator('body')).not.toContainText(`Real secret title ${RUN}`);
  // Each read of it said `forbidden` and nothing else; the deleted one, `gone` at last.
  const results = reads.flatMap((text) => {
    const bodies = text.trimStart().startsWith('{') ? [text] : text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5));
    return bodies.flatMap((b) => { try { return (JSON.parse(b) as { result?: { structuredContent?: { results?: unknown[] } } }).result?.structuredContent?.results ?? []; } catch { return []; } });
  }) as { link: string }[];
  const ofSecret = results.filter((r) => r.link === secret.link);
  expect(ofSecret.length).toBeGreaterThan(0);
  for (const r of ofSecret) expect(r).toStrictEqual({ link: secret.link, state: 'forbidden' });
  // (The deleted one may have been read before it went, when the message arrived.)
  expect(results.filter((x) => x.link === doomed.link).at(-1)).toStrictEqual({ link: doomed.link, state: 'gone' });
  expect(reads.join('\n')).not.toContain(`Real secret title ${RUN}`);
});

test('# in the composer: channels, artifacts and files, by the arrow keys; each goes in as its reference, and a reference is deleted whole', async () => {
  await publish('bo', '# Picker\n', `Picker runbook ${RUN}`);
  await sendFile('bo', `picker-notes-${RUN}.txt`, 'text/plain', 'notes\n', 'Picker file');
  await publish('bo', 'just us', `Picker private ${RUN}`, 'ann');
  const page = await open(ROOM);
  const box = page.getByTestId('composer');
  await box.click();
  await box.pressSequentially(`Picked ${RUN}: #${RUN}`);
  const picker = page.getByTestId('item-picker');
  await expect(picker.getByTestId('item-option').filter({ hasText: `Picker runbook ${RUN}` })).toBeVisible();
  await expect(picker.getByText('Artifacts', { exact: true })).toBeVisible();
  await expect(picker.getByText('Files', { exact: true })).toBeVisible();
  // Bo's DM with Ann: its title would go into #refs, so it says who can open it.
  await expect(picker.getByTestId('item-option').filter({ hasText: `Picker private ${RUN}` }).getByTestId('item-hint')).toHaveText('Only you and @bo can open this');
  // The rows in order: the first is marked; the arrow keys move the mark, and Enter takes it, once the results are for what is typed.
  await expect(picker).toHaveAttribute('data-fresh', 'true');
  const options = picker.getByTestId('item-option');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  const fileRow = options.filter({ hasText: `picker-notes-${RUN}.txt` });
  const n = await options.count();
  let i = 0;
  for (; i < n; i++) if ((await options.nth(i).getAttribute('data-kind')) === 'upload') break;
  for (let k = 0; k < i; k++) await page.keyboard.press('ArrowDown');
  await expect(fileRow).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  await expect(box).toHaveValue(new RegExp(`^Picked ${RUN}: \\[picker-notes-${RUN}\\.txt\\]\\(http[^)]+/hub/uploads/[0-9A-Z]{26}/picker-notes-${RUN}\\.txt\\) $`));
  // Tab takes the first: the artifact.
  await box.pressSequentially(`and #${RUN}`);
  await expect(picker).toHaveAttribute('data-fresh', 'true');
  await expect(options.first()).toContainText(`Picker runbook ${RUN}`);
  await page.keyboard.press('Tab');
  await expect(box).toHaveValue(new RegExp(`and \\[Picker runbook ${RUN}\\]\\(http[^)]+/hub/artifacts/[0-9A-Z]{26}\\) $`));
  // Backspace: the space, then the whole reference at once.
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(box).toHaveValue(/ and $/);
  await box.pressSequentially(`#${RUN}`);
  await expect(picker).toHaveAttribute('data-fresh', 'true');
  await expect(options.first()).toContainText(`Picker runbook ${RUN}`);
  await page.keyboard.press('Tab');
  // A channel goes in by its name. Escape puts the picker away.
  await box.pressSequentially('in #gen');
  await expect(options.first()).toContainText('#general');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue(/in #general $/);
  await box.pressSequentially('#');
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  const sent = messageWith(page, `Picked ${RUN}:`);
  await expect(chip(sent.last(), 'upload')).toHaveText(`picker-notes-${RUN}.txt`);
  await expect(chip(sent.last(), 'artifact')).toHaveText(`Picker runbook ${RUN}`);
  await expect(chip(sent.last(), 'channel')).toHaveText('general');
});

test('Enter in the # picker sends what is written, unless the arrow keys marked a row or a channel is so named; a # word may have dots', async () => {
  await sendFile('bo', `report-${RUN}.pdf`, 'application/pdf', '%PDF-1.4\n', 'A report');
  const page = await open(ROOM);
  const box = page.getByTestId('composer');
  const picker = page.getByTestId('item-picker');
  await box.click();
  // A file's name, dot and all, is searched for; Tab takes it.
  await box.pressSequentially(`#report-${RUN}.p`);
  await expect(picker).toHaveAttribute('data-fresh', 'true');
  await expect(picker.getByTestId('item-option').first()).toContainText(`report-${RUN}.pdf`);
  await page.keyboard.press('Tab');
  await expect(box).toHaveValue(new RegExp(`^\\[report-${RUN}\\.pdf\\]\\(http[^)]+\\) $`));
  await box.fill('');
  // Whatever the picker offers, Enter sends the words as they are.
  await box.pressSequentially(`Fixed ${RUN} in #1`);
  await expect(picker).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('');
  await expect(messageWith(page, `Fixed ${RUN} in #1`)).toHaveCount(1);
});

test('the @ list takes the arrow keys too', async () => {
  const page = await open(ROOM);
  const box = page.getByTestId('composer');
  await box.click();
  await box.pressSequentially('hi @');
  const names = page.getByTestId('suggestions').getByRole('option');
  await expect(names.first()).toHaveAttribute('aria-selected', 'true');
  const second = (await names.nth(1).getAttribute('data-name'))!;
  await page.keyboard.press('ArrowDown');
  await expect(names.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue(`hi ${second} `);
});

test('Make an artifact: a file sent becomes an artifact in its conversation, which opens beside it', async () => {
  await sendFile('bo', `make-me-${RUN}.md`, 'text/markdown', '# Made from a file\n\nIt was an upload.', `Turn this into an artifact ${RUN}`);
  const page = await open(ROOM);
  const msg = messageWith(page, `Turn this into an artifact ${RUN}`);
  await msg.hover();
  await msg.getByTestId('upload-make-artifact').click();
  const panel = page.getByTestId('artifact-panel');
  await expect(panel.getByTestId('artifact-title')).toHaveText(`make-me-${RUN}`);
  await expect(panel.getByTestId('artifact-text')).toContainText('It was an upload.');
  // Its card is posted in the conversation; the file stays as it was.
  await expect(page.getByTestId('message-list').getByTestId('artifact-card-title').filter({ hasText: `make-me-${RUN}` })).toBeVisible();
  await expect(msg.getByTestId('upload-file')).toBeVisible();
});

test('the Library: Artifacts and Files, searched, the whole team\'s or one conversation\'s', async () => {
  await sendFile('bo', `library-shelf-${RUN}.txt`, 'text/plain', 'shelf\n', 'For the library');
  const page = await open(ROOM);
  await expect(page.getByTestId('team-artifacts')).toHaveText('Library');
  await page.getByTestId('conversation-artifacts').click();
  await expect(page.getByTestId('artifacts').getByRole('heading', { name: 'Library of #refs' })).toBeVisible();
  await expect(page.getByTestId('artifact-list')).toBeVisible();
  await page.getByTestId('nav-tab-files').click();
  await expect(page).toHaveURL(/[?&]tab=files/);
  const files = page.getByTestId('upload-list');
  await expect(files.getByTestId('upload-row').filter({ hasText: `library-shelf-${RUN}.txt` })).toBeVisible();
  await page.getByTestId('library-search').fill(`library-shelf-${RUN}`);
  await expect(files.getByTestId('upload-row')).toHaveCount(1);
  await page.getByTestId('library-search').fill('nothing-is-called-this');
  await expect(files.getByTestId('upload-list-empty')).toBeVisible();
  // The team's, from Home.
  await page.goto(`${KONNECT}/hub/artifacts?tab=files`);
  await expect(page.getByTestId('artifacts').getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await expect(page.getByTestId('upload-list').getByTestId('upload-row').filter({ hasText: `library-shelf-${RUN}.txt` })).toContainText('#refs');
});

test('on a phone, Link to… in the attach menu opens the picker as a sheet; what is picked goes in where the caret was', async () => {
  await publish('bo', '# Sheet\n', `Sheet runbook ${RUN}`);
  const page = await open(ROOM, { width: 400, height: 800 });
  await page.getByTestId('composer').fill('Look: ');
  await page.getByTestId('attach').click();
  await page.getByTestId('attach-link').click();
  const sheet = page.getByTestId('link-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('link-search').fill(`Sheet runbook ${RUN}`);
  await sheet.getByTestId('item-option').filter({ hasText: `Sheet runbook ${RUN}` }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('composer')).toHaveValue(new RegExp(`^Look: \\[Sheet runbook ${RUN}\\]\\(http[^)]+/hub/artifacts/[0-9A-Z]{26}\\) $`));
});
