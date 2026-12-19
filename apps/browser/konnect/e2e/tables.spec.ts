/**
 * Table artifacts in konnect's app (docs/plans/konnect-artifacts.md, "Tables"), against the local
 * server (apps/server/scripts/konnect-local.ts): a CSV Bo posts in hub's #tables opens as a grid;
 * Ann edits a cell, which makes a new version; an edit Bo's agent makes with konjir_edit_table shows
 * in her open grid on its own, her open cell staying open; an edit that crossed someone else's is a
 * conflict she settles; a table she may not edit (Ed's, in ops) is read-only; and at a phone's width
 * the grid scrolls sideways under a header that stays.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { call, konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

/** The tests' own channels, so #general stays as other tests expect it. */
const ROOM = '/hub/c/channel/tables';
const CSV = 'task,owner,status\r\nWrite the notes,bo,doing\r\nCheck the phone,cy,todo\r\nShip it,ann,todo\r\n';

/** Posts `csv` as a table in `team`'s #tables as `token`'s holder, over HTTP as the command line does: its id. */
async function publish(team: string, token: string, title: string, csv: string, edit: 'maker' | 'members' = 'members') {
  const res = await fetch(`${KONNECT}/api/teams/${team}/artifacts`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#tables'), 'konnect-title': encodeURIComponent(title), 'konnect-file-name': 'table.csv', 'konnect-edit': edit },
    body: csv,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { artifact: { id: string } }).artifact.id;
}

/** A table's rows now, as the server has them. */
async function rows(id: string) {
  const res = await fetch(`${KONNECT}/api/teams/hub/artifacts/${id}/table`, { headers: { authorization: `Bearer ${seeded().tokens.bo}` } });
  return (await res.json()) as { version: number; rows: { row: number; values: Record<string, string> }[] };
}

/** Ed's token in ops, and Bo's agent's in hub, as the server was seeded. */
const edToken = () => (seeded() as ReturnType<typeof seeded> & { ops: { tokens: { ed: string } } }).ops.tokens.ed;
const reviewerToken = () => (seeded() as ReturnType<typeof seeded> & { agents: Record<string, string> }).agents['bo-reviewer']!;

let ann: BrowserContext;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  await konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.bo!))).makeChannel('tables').catch(() => undefined);
  await konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(edToken()))).makeChannel('tables').catch(() => undefined);
  ann = await browser.newContext();
  await signIn(await ann.newPage(), ROOM);
});
test.afterAll(async () => { await ann.close(); });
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
const cell = (at: Page | Locator, row: number, column: string) => at.locator(`[data-testid="table-cell"][data-row="${row}"][data-column="${column}"]`);

test('a table opens as a grid beside the conversation; a cell edited is a new version, and Tab and Enter move on', async () => {
  const id = await publish('hub', seeded().tokens.bo!, 'Launch tasks', CSV);
  const page = await open(`${ROOM}?artifact=${id}`);
  const panel = page.getByTestId('artifact-panel');
  const grid = panel.getByTestId('table-grid');
  await expect(grid).toHaveAttribute('data-editable', 'true');
  await expect(grid.getByTestId('table-column')).toHaveText(['task', 'owner', 'status']);
  await expect(cell(grid, 1, 'task')).toHaveText('Check the phone');
  await expect(panel.getByTestId('artifact-view')).toHaveAttribute('data-version', '1');

  // A click opens the cell; Enter keeps it and moves down.
  await cell(grid, 0, 'status').click();
  const input = grid.getByTestId('table-cell-input');
  await expect(input).toHaveValue('doing');
  await input.fill('done');
  await input.press('Enter');
  await expect(cell(grid, 0, 'status')).toHaveText('done');
  await expect(cell(grid, 1, 'status')).toBeFocused();
  await expect(panel.getByTestId('artifact-view')).toHaveAttribute('data-version', '2');
  expect((await rows(id)).rows[0].values.status).toBe('done');

  // Typing on a picked cell starts it afresh; Tab keeps it and moves right; Escape leaves one as it was.
  await page.keyboard.type('blocked');
  await page.keyboard.press('Tab');
  await expect(cell(grid, 2, 'task')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type(' now');
  await page.keyboard.press('Escape');
  await expect(cell(grid, 2, 'task')).toHaveText('Ship it');
  await expect(panel.getByTestId('artifact-view')).toHaveAttribute('data-version', '3');
  expect((await rows(id)).rows[1].values.status).toBe('blocked');

  // A row added at the end opens its first cell; a column added; sorting is the view's alone.
  await grid.getByTestId('table-add-row').click();
  await expect(cell(grid, 3, 'task')).toBeVisible();
  await grid.getByTestId('table-cell-input').fill('Celebrate');
  await grid.getByTestId('table-cell-input').press('Enter');
  await grid.getByTestId('table-add-column').click();
  await grid.getByTestId('table-new-column-name').fill('due');
  await grid.getByTestId('table-new-column-name').press('Enter');
  await expect(grid.getByTestId('table-column')).toHaveText(['task', 'owner', 'status', 'due']);
  await grid.getByTestId('table-column').filter({ hasText: 'task' }).getByTestId('table-sort').click();
  await expect(grid.getByTestId('table-row').first()).toHaveAttribute('data-row', '3');
  await expect.poll(async () => (await rows(id)).rows.map((r) => r.values.task)).toStrictEqual(['Write the notes', 'Check the phone', 'Ship it', 'Celebrate']);
});

test('an agent\'s edit with konjir_edit_table shows in an open grid on its own, a cell open there staying open with what was typed', async () => {
  const id = await publish('hub', seeded().tokens.bo!, 'Agent tasks', CSV);
  const page = await open(`${ROOM}?artifact=${id}`);
  const grid = page.getByTestId('artifact-panel').getByTestId('table-grid');
  await cell(grid, 2, 'owner').click();
  await grid.getByTestId('table-cell-input').fill('di');

  const agent = await teamClient(MCP_FROM_NODE, fixedToken(reviewerToken()));
  await call(agent, 'konjir_edit_table', { artifact: id, ops: [{ op: 'set', row: 0, column: 'status', value: 'reviewed', was: 'doing' }] });
  await expect(cell(grid, 0, 'status')).toHaveText('reviewed', { timeout: 10_000 });
  await expect(grid.getByTestId('table-cell-input')).toHaveValue('di');
  await grid.getByTestId('table-cell-input').press('Enter');
  await expect.poll(async () => (await rows(id)).rows[2].values.owner).toBe('di');
  expect((await rows(id)).rows[0].values.status).toBe('reviewed');
});

test('an edit that crossed someone else\'s is a conflict: the grid says what is there now, and Ann keeps hers or takes theirs', async () => {
  const id = await publish('hub', seeded().tokens.bo!, 'Crossed tasks', CSV);
  const page = await open(`${ROOM}?artifact=${id}`);
  const grid = page.getByTestId('artifact-panel').getByTestId('table-grid');
  const bo = (value: string, row: number, was: string) => fetch(`${KONNECT}/api/teams/hub/artifacts/${id}/table`, {
    method: 'POST', headers: { authorization: `Bearer ${seeded().tokens.bo}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ops: [{ op: 'set', row, column: 'owner', value, was }] }),
  });

  await cell(grid, 1, 'owner').click();
  await grid.getByTestId('table-cell-input').fill('ann');
  expect((await bo('bo', 1, 'cy')).status).toBe(200);
  await grid.getByTestId('table-cell-input').press('Enter');
  const conflict = grid.getByTestId('table-conflict');
  await expect(conflict).toBeVisible();
  await expect(conflict.getByTestId('table-conflict-current')).toHaveText('bo');
  await conflict.getByTestId('table-keep-mine').click();
  await expect(conflict).toBeHidden();
  await expect.poll(async () => (await rows(id)).rows[1].values.owner).toBe('ann');
  await expect(cell(grid, 1, 'owner')).toHaveText('ann');

  // Again, and this time she takes theirs.
  await cell(grid, 2, 'owner').click();
  await grid.getByTestId('table-cell-input').fill('di');
  expect((await bo('cy', 2, 'ann')).status).toBe(200);
  await grid.getByTestId('table-cell-input').press('Enter');
  await grid.getByTestId('table-take-theirs').click();
  await expect(cell(grid, 2, 'owner')).toHaveText('cy', { timeout: 10_000 });
  expect((await rows(id)).rows[2].values.owner).toBe('cy');
});

test('a table Ann may not edit (Ed\'s, in ops, only its maker\'s) is read-only: cells are picked and sorted, never opened', async () => {
  const id = await publish('ops', edToken(), 'Ed\'s rota', 'day,who\r\nmon,ed\r\ntue,ann\r\n', 'maker');
  const page = await open(`/ops/c/channel/tables?artifact=${id}`);
  const grid = page.getByTestId('artifact-panel').getByTestId('table-grid');
  await expect(grid).toHaveAttribute('data-editable', 'false');
  await expect(grid.getByTestId('table-note')).toContainText('View only');
  await cell(grid, 0, 'who').click();
  await page.keyboard.press('Enter');
  await page.keyboard.type('x');
  await expect(grid.getByTestId('table-cell-input')).toHaveCount(0);
  await expect(grid.getByTestId('table-add-row')).toHaveCount(0);
  await expect(grid.getByTestId('table-row-menu')).toHaveCount(0);
  await grid.getByTestId('table-column').filter({ hasText: 'who' }).getByTestId('table-sort').click();
  await expect(grid.getByTestId('table-row').first()).toHaveAttribute('data-row', '1');
});

test('at a phone\'s width the table is its own page: the grid scrolls sideways under a header that stays, and a cell is edited there', async () => {
  const id = await publish('hub', seeded().tokens.bo!, 'Phone tasks', 'task,owner,status,due,notes,estimate\r\nWrite the notes,bo,doing,2026-12-20,long notes here,3\r\nCheck the phone,cy,todo,2026-12-21,,1\r\n');
  const page = await open(`/hub/artifacts/${id}`, { width: 390, height: 844 });
  const grid = page.getByTestId('table-grid');
  await expect(grid).toBeVisible();
  const scroll = grid.getByRole('grid');
  const sizes = await scroll.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(sizes.scroll).toBeGreaterThan(sizes.client);
  await expect(grid.locator('.head')).toHaveCSS('position', 'sticky');
  // Scrolled sideways, the rows' numbers stay at the left.
  await scroll.evaluate((el) => { el.scrollLeft = 300; });
  const rowNumber = grid.getByTestId('table-row').first().getByRole('rowheader');
  expect((await rowNumber.boundingBox())!.x).toBeLessThan(5);

  await cell(grid, 1, 'notes').click();
  await grid.getByTestId('table-cell-input').fill('on an iPhone');
  await grid.getByTestId('table-cell-input').press('Enter');
  await expect.poll(async () => (await rows(id)).rows[1].values.notes).toBe('on an iPhone');
});
