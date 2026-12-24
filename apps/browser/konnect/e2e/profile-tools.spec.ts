/**
 * What makes a profile quick to set up and safe to edit, against the local konnect of
 * playwright.config.ts: a new one from a kind of work or as a copy; schedules written in the app;
 * MCP servers pasted from a README or taken from another profile; what each harness makes of it;
 * what is typed kept from being lost; what a version changed; and profiles found by the finder.
 * Each test names what it writes afresh.
 */
import { expect, test, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const ann = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens['ann']!)));
const stamp = () => Date.now().toString(36);
/** Takes the finder's row for what is typed. */
async function find(page: Page, words: string, key: string) {
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('finder').getByRole('combobox').fill(words);
  await page.locator(`[data-testid="finder-place"][data-key="${key}"]`).click();
}

test('a profile starts from a kind of work, its schedule is changed in the app and saved with the keyboard, and Duplicate copies all of it', async ({ page }) => {
  const name = `tri-${stamp()}`;
  await signIn(page, '/hub/profiles');
  await page.getByTestId('start-triager').click();
  await page.getByTestId('new-profile').fill(name);
  await page.getByTestId('new-profile-create').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${name}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Sums up what needs attention');
  await expect(page.getByTestId('profile-schedule-morning')).toContainText('Weekdays at 09:00');

  await page.getByTestId('profile-schedules-morning-edit').click();
  await page.getByTestId('schedule-weekly').click();
  await page.getByTestId('schedule-day').selectOption('Friday');
  await page.getByTestId('schedule-time').fill('16:30');
  await page.getByTestId('schedule-tz').fill('Mars/Base');
  await page.getByTestId('schedule-done').click();
  await expect(page.getByTestId('schedule-problem')).toBeVisible();
  await page.getByTestId('schedule-tz').fill('Europe/Paris');
  await expect(page.getByTestId('schedule-next')).toContainText('Next, by your clock');
  await page.getByTestId('schedule-done').click();
  await expect(page.getByTestId('edited-schedules')).toBeVisible();
  await page.getByTestId('profile-purpose').press('ControlOrMeta+s');
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  await expect(page.getByTestId('edited-schedules')).toHaveCount(0);
  expect((await (await ann()).readConfig(name)).profile?.schedules).toMatchObject([{ name: 'morning', cron: '30 16 * * 5', tz: 'Europe/Paris' }]);

  await page.getByTestId('profile-copy').click();
  await expect(page.getByTestId('start-copy')).toHaveValue(name);
  const copy = `${name}-2`;
  await expect(page.getByTestId('new-profile')).toHaveValue(copy);
  await page.getByTestId('new-profile-create').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${copy}`);
  await expect(page.getByTestId('profile-schedule-morning')).toContainText('Europe/Paris');
  const [was, is] = [(await (await ann()).readConfig(name)).profile!, (await (await ann()).readConfig(copy)).profile!];
  expect(is.instructions).toBe(was.instructions);
  expect(is.permissions).toStrictEqual(was.permissions);
});

test('an MCP server is pasted from a README with its token left out, another taken from her other profile, and each harness says what it makes of them', async ({ page }) => {
  const s = stamp();
  const name = `mcp-${s}`;
  await (await ann()).setProfile(name, {});
  // Codex can't rename a variable for a server: ROOT from HOME.
  await (await ann()).setProfile(`has-${s}`, { mcp: [{ name: `files-${s}`, command: 'npx', args: ['-y', 'files-mcp', '.'], env: { ROOT: '${HOME}' }, unasked: false }] });
  await signIn(page, `/hub/profiles/${name}`);
  await page.getByTestId('profile-mcp-paste').click();
  await page.getByTestId('mcp-pasted').fill('{ "mcpServers": { "db": { "command": "npx", "args": ["-y", "db-mcp"], "env": { "DB_PASSWORD": "hunter2" } } } }');
  await expect(page.getByTestId('mcp-found')).toContainText('DB_PASSWORD = ${DB_PASSWORD}');
  await expect(page.getByTestId('mcp-found')).not.toContainText('hunter2');
  await page.getByTestId('mcp-pasted-add').click();
  await page.getByTestId(`profile-mcp-offer-files-${s}`).click();
  await expect(page.getByTestId('fit-needs')).toContainText('DB_PASSWORD');
  await expect(page.getByTestId(`fit-codex-without-files-${s}`)).toBeVisible();
  await expect(page.getByTestId('fit-claude')).toContainText(`db, files-${s}`);
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  const kept = (await (await ann()).readConfig(name)).profile?.mcp;
  expect(kept?.map((s) => s.name)).toStrictEqual(['db', `files-${s}`]);
  expect(JSON.stringify(kept)).not.toContain('hunter2');
  // The start command says what the machine needs.
  await page.getByTestId('start-agent').click();
  await expect(page.getByTestId('run-needs')).toContainText('DB_PASSWORD');
});

test('what is typed and not saved is asked about before leaving, and a profile opened straight from another shows its own settings', async ({ page }) => {
  const s = stamp();
  const [a, b] = [`one-${s}`, `two-${s}`];
  // One has more versions than two: two's must still replace what was read of one.
  await (await ann()).setProfile(a, { purpose: 'First' });
  await (await ann()).setProfile(a, { purpose: 'The first' }, 1);
  await (await ann()).setProfile(b, { purpose: 'The second' });
  await signIn(page, `/hub/profiles/${a}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('The first');
  await find(page, b, `profile:${b}`);
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${b}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('The second');

  await page.getByTestId('profile-purpose').fill('Typed');
  await find(page, a, `profile:${a}`);
  await expect(page.getByTestId('ask')).toContainText('Leave without saving?');
  await page.getByTestId('ask-cancel').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${b}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Typed');
  await page.goBack();
  await page.getByTestId('ask-yes').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${a}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('The first');
  // Asked again for what is typed after leaving once; Discard has nothing left to ask about.
  await page.getByTestId('profile-purpose').fill('Typed again');
  await page.goForward();
  await page.getByTestId('ask-cancel').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${a}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Typed again');
  // Reloading is the browser's to ask about, and it does.
  const asked = page.waitForEvent('dialog');
  await page.evaluate(() => { setTimeout(() => location.reload()); });
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Typed again');
  await page.getByTestId('profile-discard').click();
  await expect(page.getByTestId('profile-purpose')).toHaveValue('The first');
  // A schedule half written is something to lose too.
  await page.getByTestId('profile-schedules-add').click();
  await page.getByTestId('schedule-name').fill('half');
  await expect(page.getByTestId('profile-saved')).toContainText('Finish the schedule');
  await page.getByTestId('profile-copy').click();
  await expect(page.getByTestId('ask')).toBeVisible();
  await page.getByTestId('ask-yes').click();
  await expect(page).toHaveURL(new RegExp(`/hub/profiles\\?from=${a}$`));
});

test('what is typed while a save is on its way stays, to be saved next', async ({ page }) => {
  const name = `fly-${stamp()}`;
  await (await ann()).setProfile(name, { purpose: 'Before' });
  await signIn(page, `/hub/profiles/${name}`);
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  await page.route('**/mcp', async (route) => { if (route.request().headers()['mcp-name'] === 'konjir_set_profile') await held; await route.continue(); });
  await page.getByTestId('profile-purpose').fill('Sent');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saving…');
  await page.getByTestId('profile-purpose').fill('Sent, and more');
  go();
  await expect(page.getByTestId('profile-saved')).toHaveText('You have unsaved changes.');
  await expect(page.getByTestId('profile-save')).toBeEnabled();
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Sent, and more');
  expect((await (await ann()).readConfig(name)).profile?.purpose).toBe('Sent');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  expect((await (await ann()).readConfig(name)).profile?.purpose).toBe('Sent, and more');
});

test('a version says what it changed from the one before', async ({ page }) => {
  const name = `ver-${stamp()}`;
  await (await ann()).setProfile(name, { purpose: 'Kept', instructions: 'Read it.\nAnswer.' });
  await (await ann()).setProfile(name, { instructions: 'Read it all.\nAnswer.' }, 1);
  await signIn(page, `/hub/version?version=2&profile=${name}`);
  await expect(page.getByTestId('version-changed')).toContainText('What changed from version 1');
  await expect(page.locator('[data-testid^="changed-"]')).toHaveCount(1);
  await expect(page.getByTestId('changed-Instructions').locator('.out')).toContainText('Read it.');
  await expect(page.getByTestId('changed-Instructions').locator('.in')).toContainText('Read it all.');
  await page.goto(`${KONNECT}/hub/version?version=1&profile=${name}`);
  await expect(page.getByTestId('version-said')).toBeVisible();
  await expect(page.getByTestId('version-changed')).toHaveCount(0);
});

test('going through history straight from one note to another shows and saves its own text', async ({ page }) => {
  const s = stamp();
  const [a, b] = [`note-a-${s}`, `note-b-${s}`];
  await (await ann()).writeNote('', a, 'First line', 'First text', 0);
  await (await ann()).writeNote('', b, 'Second line', 'Second text', 0);
  await signIn(page, `/hub/note?name=${a}`);
  await expect(page.getByTestId('note-text')).toHaveValue('First text');
  await page.getByTestId('history').click();
  await expect(page).toHaveURL(/\/hub\/changes/);
  await find(page, 'instructions', 'instructions');
  await page.getByTestId('memory').click();
  await page.getByTestId(`note-${b}`).click();
  await expect(page.getByTestId('note-text')).toHaveValue('Second text');
  // Past the two pages between them, so nothing else is shown on the way.
  await page.evaluate((url) => {
    const nav = (window as unknown as { navigation: { entries(): { url: string }[]; currentEntry: { index: number } } }).navigation;
    history.go(nav.entries().findIndex((e) => e.url === url) - nav.currentEntry.index);
  }, `${KONNECT}/hub/note?name=${a}`);
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${a}`);
  await expect(page.getByTestId('note-text')).toHaveValue('First text');
  await expect(page.getByTestId('note-summary')).toHaveValue('First line');
  await page.getByTestId('note-text').fill('First text, and more');
  await page.getByTestId('note-save').click();
  await expect(page.getByTestId('note-save')).toHaveText('Saved');
  expect(await (await ann()).note('', a)).toMatchObject({ summary: 'First line', text: 'First text, and more' });
  expect(await (await ann()).note('', b)).toMatchObject({ summary: 'Second line', text: 'Second text' });
});

test('a profile left while it is being saved is written, and leaves the one opened next as it was', async ({ page }) => {
  const s = stamp();
  const [a, b] = [`left-${s}`, `next-${s}`];
  // Left has more versions than next: what is kept of it would replace next's, were it taken for it.
  await (await ann()).setProfile(a, { purpose: 'First' });
  await (await ann()).setProfile(a, { purpose: 'The first' }, 1);
  await (await ann()).setProfile(b, { purpose: 'The second' });
  await signIn(page, `/hub/profiles/${a}`);
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  // Reads made once the save is answered are held too: they would put right what it got wrong.
  let answered = false;
  await page.route('**/mcp', async (route) => {
    const tool = route.request().headers()['mcp-name'];
    if (tool === 'konjir_set_profile') { await held; const r = await route.fetch(); answered = true; await route.fulfill({ response: r }); return; }
    if (answered && tool === 'konjir_read_agent_config') return;
    await route.continue();
  });
  await page.getByTestId('profile-purpose').fill('Sent');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saving…');
  await find(page, b, `profile:${b}`);
  await page.getByTestId('ask-yes').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${b}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('The second');
  const done = page.waitForResponse((r) => r.request().headers()['mcp-name'] === 'konjir_set_profile');
  go();
  await (await done).finished();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('The second');
  expect((await (await ann()).readConfig(a)).profile?.purpose).toBe('Sent');
});

test('what stays on the page isn\'t asked about: a new note saved while more is typed, and an artifact opened beside it', async ({ page }) => {
  const name = `new-${stamp()}`;
  // Signed in and known first: the page is drawn again once konnect says whose it is, and nothing typed before stays.
  await signIn(page);
  await page.goto(`${KONNECT}/hub/note?name=${name}&fresh=1`);
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  await page.route('**/mcp', async (route) => { if (route.request().headers()['mcp-name'] === 'konjir_write_note') await held; await route.continue(); });
  await page.getByTestId('note-summary').fill('A line');
  await page.getByTestId('note-text').fill('Sent');
  await page.getByTestId('note-save').click();
  await expect(page.getByTestId('note-save')).toHaveText('Saving…');
  await page.getByTestId('note-text').fill('Sent, and more');
  go();
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${name}`);
  await expect(page.getByTestId('ask')).not.toBeVisible();
  // Whoever is typing goes on where they were.
  await expect(page.getByTestId('note-text')).toBeFocused();
  await expect(page.getByTestId('note-text')).toHaveValue('Sent, and more');
  await page.evaluate((to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }, `/hub/note?name=${name}&artifact=none-of-this-name`);
  await expect(page).toHaveURL(/artifact=/);
  await expect(page.getByTestId('ask')).not.toBeVisible();
  await expect(page.getByTestId('note-text')).toHaveValue('Sent, and more');
});

test('a jump through history onto another page\'s finder is asked about too', async ({ page }) => {
  const name = `jump-${stamp()}`;
  await (await ann()).setProfile(name, { purpose: 'Before' });
  await signIn(page, `/hub/profiles/${name}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Before');
  await find(page, 'agents', 'agents');
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByTestId('finder')).toBeVisible();
  await page.evaluate((url) => {
    const nav = (window as unknown as { navigation: { entries(): { url: string }[]; currentEntry: { index: number } } }).navigation;
    history.go(nav.entries().findIndex((e) => e.url === url) - nav.currentEntry.index);
  }, `${KONNECT}/hub/profiles/${name}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Before');
  await page.getByTestId('profile-purpose').fill('Typed');
  await page.evaluate(() => { const nav = (window as unknown as { navigation: { entries(): unknown[]; currentEntry: { index: number } } }).navigation; history.go(nav.entries().length - 1 - nav.currentEntry.index); });
  await expect(page.getByTestId('ask')).toContainText('Leave without saving?');
  await page.getByTestId('ask-cancel').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${name}`);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Typed');
});

test('a reload that can\'t be read leaves what was typed', async ({ page }) => {
  const name = `reload-${stamp()}`;
  await (await ann()).setProfile(name, { purpose: 'Before' });
  await signIn(page, `/hub/profiles/${name}`);
  await page.getByTestId('profile-purpose').fill('Typed');
  await (await ann()).setProfile(name, { purpose: 'Elsewhere' }, 1);
  await expect(page.getByTestId('reload')).toBeVisible();
  await page.route('**/mcp', (route) => (route.request().headers()['mcp-name'] === 'konjir_read_agent_config' ? route.abort() : route.continue()));
  await page.getByTestId('reload').click();
  await expect(page.getByTestId('profile-problem')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Typed');
  await page.unroute('**/mcp');
  // Offline, it says so, and nothing comes later to replace what is typed after.
  await page.context().setOffline(true);
  await page.getByTestId('reload').click();
  await expect(page.getByTestId('profile-problem')).toContainText('You are offline');
  await page.getByTestId('profile-purpose').fill('Typed on');
  await page.context().setOffline(false);
  await expect(page.getByTestId('moved')).toBeVisible();
  // An answer that is slow in coming leaves what was typed while it was.
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  let asked = false;
  await page.route('**/mcp', async (route) => { if (route.request().headers()['mcp-name'] === 'konjir_read_agent_config') { asked = true; await held; } await route.continue(); });
  await page.getByTestId('reload').click();
  await expect.poll(() => asked).toBe(true);
  await page.getByTestId('profile-purpose').fill('Typed since');
  const read = page.waitForResponse((r) => r.request().headers()['mcp-name'] === 'konjir_read_agent_config');
  go();
  await (await read).finished();
  await page.waitForTimeout(300);
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Typed since');
  await page.unroute('**/mcp');
  await page.getByTestId('reload').click();
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Elsewhere');
});
