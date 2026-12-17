/**
 * Uploads in konnect's app (docs/plans/konnect-uploads.md, "The app"), against the local server
 * (apps/server/scripts/konnect-local.ts, files in a folder): files Bo sends over HTTP, as the
 * command line does, show under his words in hub's #general, an image in the grid that opens the
 * lightbox, any other file a chip that downloads it, and their links never as text; one deleted
 * says "File deleted". Ann attaches files with the attach menu, by dropping them and by pasting
 * them, sees them in the tray, and sends them with or without words. An upload's link opens its
 * own page. The attach menu still posts a file as an artifact. What konnect serves of an upload is
 * never run: HTML downloads, sandboxed. A link to a file a message wasn't sent with is a reference
 * to it (docs/plans/konnect-references.md), never the message's own file.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { KONNECT, seeded, signIn } from './hosts.ts';

const GENERAL = '/hub/c/channel/general';
/** A 1×1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

interface Sent { message: string; uploads: { id: string; file_name: string; link: string }[] }

/** Sends `files` with `message` to hub's #general as `who`, over HTTP with their token, as the command line does. */
async function sendFiles(who: string, files: { name: string; type: string; bytes: Buffer | string }[], message?: string): Promise<Sent> {
  const token = seeded().tokens[who];
  const ids: string[] = [];
  for (const f of files) {
    const res = await fetch(`${KONNECT}/api/teams/hub/uploads`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#general'), 'konnect-file-name': encodeURIComponent(f.name), 'konnect-content-type': encodeURIComponent(f.type) },
      body: typeof f.bytes === 'string' ? f.bytes : new Uint8Array(f.bytes),
    });
    expect(res.status).toBe(201);
    ids.push(((await res.json()) as { id: string }).id);
  }
  const res = await fetch(`${KONNECT}/api/teams/hub/uploads/send`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ to: '#general', uploads: ids, ...(message ? { message } : {}) }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as Sent;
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
async function open(path: string, size?: { width: number; height: number }) {
  const page = await ann.newPage();
  opened.push(page);
  if (size) await page.setViewportSize(size);
  await page.goto(`${KONNECT}${path}`);
  await expect(page.getByTestId('shell')).toBeVisible();
  return page;
}
const messageWith = (page: Page, text: string) => page.getByTestId('message').filter({ hasText: text });

test("Bo's files show under his words: an image in the grid that opens the lightbox, any other file a chip, never their links", async () => {
  const sent = await sendFiles('bo', [
    { name: 'screen.png', type: 'image/png', bytes: PNG },
    { name: 'report.pdf', type: 'application/pdf', bytes: '%PDF-1.4 not really' },
  ], 'The failing screen, and the report');
  const [shot, report] = sent.uploads;
  const page = await open(GENERAL);
  const msg = messageWith(page, 'The failing screen, and the report');
  await expect(msg.getByTestId('upload-image')).toHaveAttribute('data-upload', shot!.id);
  await expect(msg.getByTestId('upload-file')).toContainText('report.pdf');
  await expect(msg).not.toContainText('📎');
  await expect(msg).not.toContainText('/uploads/');
  // The chip downloads the file: it is never opened in the page.
  await expect(msg.getByTestId('upload-file')).toHaveAttribute('href', `/api/teams/hub/uploads/${report!.id}/report.pdf?download=1`);

  // The lightbox: the image, its name, Download; Escape closes it.
  await msg.getByTestId('upload-image').click();
  const box = page.getByTestId('upload-lightbox');
  await expect(box.getByTestId('lightbox-name')).toHaveText('screen.png');
  await expect(box.getByTestId('lightbox-image')).toHaveJSProperty('naturalWidth', 1);
  // Ann owns hub: a team's owner deletes anyone's file.
  await expect(box.getByTestId('lightbox-delete')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
});

test('Ann attaches files with the attach menu: the tray shows them going up, and Send sends them with her words', async () => {
  const page = await open(GENERAL);
  await page.getByTestId('attach').click();
  await expect(page.getByTestId('attach-menu').getByTestId('attach-artifact')).toHaveText('Post as an artifact');
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('attach-file').click();
  await (await chooser).setFiles([
    { name: 'dot.png', mimeType: 'image/png', buffer: PNG },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('step one\n') },
  ]);
  const chips = page.getByTestId('upload-tray').getByTestId('upload-chip');
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(0)).toHaveAttribute('data-state', 'ready');
  await expect(chips.nth(1)).toHaveAttribute('data-state', 'ready');
  // One taken out again, then put back: the tray is what goes.
  await chips.nth(1).getByTestId('upload-remove').click();
  await expect(chips).toHaveCount(1);
  await page.getByTestId('attach-input').setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('step one\n') }]);
  await expect(chips.nth(1)).toHaveAttribute('data-state', 'ready');

  await page.getByTestId('composer').fill('Two files for review');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('upload-tray')).toBeHidden();
  const msg = messageWith(page, 'Two files for review');
  await expect(msg.getByTestId('upload-image')).toBeVisible();
  await expect(msg.getByTestId('upload-file')).toContainText('notes.txt');
  // As konnect keeps it, once read again.
  await page.reload();
  await expect(messageWith(page, 'Two files for review').getByTestId('upload-file')).toContainText('notes.txt');
  await expect(messageWith(page, 'Two files for review')).not.toContainText('📎');
});

test('a file dropped on the conversation, or pasted in the composer, is attached; files go without words too', async () => {
  const page = await open(GENERAL);
  const drop = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' }));
    return dt;
  });
  const where = page.getByTestId('conversation').locator('.conversation');
  await where.dispatchEvent('dragenter', { dataTransfer: drop });
  await expect(where).toHaveAttribute('data-dropping', 'true');
  await where.dispatchEvent('drop', { dataTransfer: drop });
  await expect(where).not.toHaveAttribute('data-dropping');
  await page.getByTestId('composer').evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  const chips = page.getByTestId('upload-tray').getByTestId('upload-chip');
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(1)).toContainText('Pasted image.png');
  await expect(chips.nth(0)).toHaveAttribute('data-state', 'ready');
  await expect(chips.nth(1)).toHaveAttribute('data-state', 'ready');
  // Nothing written: the files are the message.
  await page.getByTestId('send').click();
  await expect(page.getByTestId('message').last().getByTestId('upload-file').filter({ hasText: 'dropped.txt' })).toBeVisible();
});

test('a deleted file says "File deleted"; its link opens its own page, which says so too, and a file that is there shows there', async () => {
  const sent = await sendFiles('bo', [{ name: 'old.png', type: 'image/png', bytes: PNG }, { name: 'kept.txt', type: 'text/plain', bytes: 'kept\n' }], 'Soon gone');
  const [old, kept] = sent.uploads;
  const res = await fetch(`${KONNECT}/api/teams/hub/uploads/${old!.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${seeded().tokens.bo}` } });
  expect(res.status).toBe(200);
  const page = await open(GENERAL);
  const msg = messageWith(page, 'Soon gone');
  await expect(msg.getByTestId('upload-gone')).toContainText('File deleted');
  await expect(msg.getByTestId('upload-gone')).toHaveAttribute('data-upload', old!.id);
  await expect(msg.getByTestId('upload-image')).toHaveCount(0);

  const gone = await open(new URL(old!.link).pathname);
  await expect(gone.getByTestId('upload-view').getByTestId('upload-gone')).toContainText('File deleted');
  const shown = await open(new URL(kept!.link).pathname);
  await expect(shown.getByTestId('upload-name')).toHaveText('kept.txt');
  await expect(shown.getByTestId('upload-download')).toHaveAttribute('href', `/api/teams/hub/uploads/${kept!.id}/kept.txt?download=1`);
  // Bo's, in the team Ann owns: its owner deletes it.
  await expect(shown.getByTestId('upload-delete')).toBeVisible();
});

test('an uploaded page is never run: konnect serves it to download, sandboxed, and only to a session', async () => {
  const sent = await sendFiles('bo', [{ name: 'page.html', type: 'text/html', bytes: '<script>alert(1)</script>' }], 'A page');
  const page = await open(GENERAL);
  const msg = messageWith(page, 'A page');
  await expect(msg.getByTestId('upload-file')).toContainText('page.html');
  // Asked as the page asks, with Ann's session (the cookie stands only for the same origin's requests).
  const res = await page.evaluate(async (url) => {
    const r = await fetch(url);
    return { status: r.status, headers: Object.fromEntries(r.headers) };
  }, `/api/teams/hub/uploads/${sent.uploads[0]!.id}/page.html`);
  expect(res.status).toBe(200);
  expect(res.headers['content-disposition']).toMatch(/^attachment/);
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['content-security-policy']).toMatch(/^sandbox/);
  expect(res.headers['x-robots-tag']).toMatch(/noindex/);
  // Without a session, nothing.
  expect((await fetch(`${KONNECT}/api/teams/hub/uploads/${sent.uploads[0]!.id}/page.html`)).status).toBe(401);
});

test('the attach menu still posts a file as an artifact, through the publish dialog', async () => {
  const page = await open(GENERAL);
  await page.getByTestId('attach').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('attach-artifact').click();
  await (await chooser).setFiles({ name: 'plan.md', mimeType: 'text/markdown', buffer: Buffer.from('# Plan\n') });
  await expect(page.getByTestId('publish-dialog')).toBeVisible();
  await expect(page.getByTestId('upload-tray')).toBeHidden();
});

test("a link to an upload typed in a message is a reference, never the message's own file: only the files a message was sent with are its attachments", async () => {
  const sent = await sendFiles('bo', [{ name: 'private.png', type: 'image/png', bytes: PNG }], 'Bo sends a picture');
  const link = sent.uploads[0]!.link;
  const path = new URL(link).pathname;
  const page = await open(GENERAL);
  // Bo's own message shows it.
  await expect(messageWith(page, 'Bo sends a picture').getByTestId('upload-image')).toBeVisible();
  // Ann types its link, as konnect would write it, on lines of their own; then a relative one, and one to another host.
  await page.getByTestId('composer').fill(`Not mine to attach\n\n📎 private.png · 1 B\n${link}\n${path}\nhttps://elsewhere.example${path}`);
  await page.getByTestId('send').click();
  const msg = messageWith(page, 'Not mine to attach');
  // Hers is a reference to Bo's file, a card that says where it was sent and by whom: never the image grid of her own files.
  const card = msg.getByTestId('upload-card');
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId('upload-card-title')).toHaveText('private.png');
  await expect(card).toContainText('#general');
  await expect(msg.getByTestId('upload-image')).toHaveCount(0);
  await expect(msg).not.toContainText('📎 private.png');
  // The relative link and another host's stay words.
  await expect(msg).toContainText(path);
  await expect(msg).toContainText(`https://elsewhere.example${path}`);
  await page.reload();
  const again = messageWith(page, 'Not mine to attach');
  await expect(again.getByTestId('upload-card')).toHaveCount(1);
  await expect(again.getByTestId('upload-image')).toHaveCount(0);
});

test("an upload's page takes its title from the file's name, not from its link's short form", async () => {
  const sent = await sendFiles('bo', [{ name: 'résumé – final.txt', type: 'text/plain', bytes: 'cv\n' }], 'A name not in ASCII');
  const up = sent.uploads[0]!;
  expect(new URL(up.link).pathname).not.toContain('%');
  const page = await open(new URL(up.link).pathname);
  await expect(page.getByTestId('upload-name')).toHaveText('résumé – final.txt');
  await expect(page).toHaveTitle(/^résumé – final\.txt · hub · konnect$/);
});

test('words too long for the files attached say so, and Send waits', async () => {
  const page = await open(GENERAL);
  await page.getByTestId('attach-input').setInputFiles([{ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a\n') }]);
  await expect(page.getByTestId('upload-tray').getByTestId('upload-chip')).toHaveAttribute('data-state', 'ready');
  await page.getByTestId('composer').fill('x'.repeat(31_990));
  await expect(page.getByTestId('count')).toContainText('Too long for the files attached');
  await expect(page.getByTestId('send')).toBeDisabled();
  await page.getByTestId('composer').fill('short now');
  await expect(page.getByTestId('count')).toBeHidden();
  await expect(page.getByTestId('send')).toBeEnabled();
  await page.getByTestId('upload-tray').getByTestId('upload-remove').click();
});

test("too many uploads: the file says so and can be tried again; sending leaves a failed one in the tray", async () => {
  const page = await open(GENERAL);
  let refuse = true;
  await page.route('**/api/teams/hub/uploads', (route) => (refuse && route.request().method() === 'POST'
    ? route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'rate_limited', message: 'at most 60 uploads a minute' }) })
    : route.fallback()));
  await page.getByTestId('attach-input').setInputFiles([{ name: 'slow.txt', mimeType: 'text/plain', buffer: Buffer.from('slow\n') }]);
  const chips = page.getByTestId('upload-tray').getByTestId('upload-chip');
  await expect(chips).toHaveAttribute('data-state', 'failed');
  await expect(chips).toContainText('Too many uploads; try again in a moment');
  refuse = false;
  await page.getByTestId('attach-input').setInputFiles([{ name: 'fine.txt', mimeType: 'text/plain', buffer: Buffer.from('fine\n') }]);
  await expect(chips.nth(1)).toHaveAttribute('data-state', 'ready');
  await page.getByTestId('composer').fill('One of two');
  await page.getByTestId('send').click();
  await expect(messageWith(page, 'One of two').getByTestId('upload-file')).toContainText('fine.txt');
  // The one that failed stays, with its error, and goes up when tried again.
  await expect(chips).toHaveCount(1);
  await expect(chips).toContainText('slow.txt');
  await chips.getByTestId('upload-retry').click();
  await expect(chips).toHaveAttribute('data-state', 'ready');
  await chips.getByTestId('upload-remove').click();
  await expect(page.getByTestId('upload-tray')).toBeHidden();
});
