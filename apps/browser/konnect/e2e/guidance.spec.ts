/**
 * A team's guidance (src/routes/[team=team]/guidance; docs/plans/konnect-control-board.md, step 5),
 * against the local konnect of playwright.config.ts: hub is Ann's, so she writes its guidance;
 * ops is Ed's, with Ann in it, so there she reads it. Each test clears what it wrote, so the
 * prompt the suite's other files read is as it was.
 */
import { expect, test } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const stamp = () => Date.now().toString(36);
/** konnect's tools as whoever holds `token` (the seed's hand-issued sessions). */
const as = async (token: string) => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(token)));
/** Ed's token in ops, as the server was seeded. */
const edToken = () => (seeded() as ReturnType<typeof seeded> & { ops: { tokens: { ed: string } } }).ops.tokens.ed;

test('hub\'s owner writes its guidance from Agents, sees it saved and read again, is refused over a newer one and reloads, and clears it', async ({ page }) => {
  const s = stamp();
  await signIn(page, '/hub/agents');
  // Agents lists what an agent follows in the order it is told it, the team's first, under the team's scope.
  await expect(page.locator('[data-testid="agent-guidance"], [data-testid="instructions"], [data-testid="agent-memory"], [data-testid="agent-profiles"]'))
    .toHaveText([/^Guidance/, /^Instructions/, /^Memory/, /^Profiles/]);
  await page.getByTestId('agent-guidance').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/guidance`);
  // Whom it covers, and who writes it, first: she owns hub.
  await expect(page.getByTestId('guidance-scope')).toHaveText('TeamEvery agent in hub, whoever owns it. You own hub, so you write it, and everyone in hub reads it.');

  const text = page.getByTestId('guidance-edit-text');
  const save = page.getByTestId('guidance-edit-save');
  await text.fill(`Work in a branch of your own. ${s}`);
  await save.click();
  await expect(save).toHaveText('Saved');
  await expect(page.getByTestId('guidance-set')).toContainText('Written by you, ');
  // Agents says how it stands, at the end of its row.
  await page.goto(`${KONNECT}/hub/agents`);
  await expect(page.getByTestId('agent-guidance-said')).toHaveText('Written by you');
  await page.goto(`${KONNECT}/hub/guidance`);
  await expect(text).toHaveValue(`Work in a branch of your own. ${s}`);
  // A member's read carries it: what Bo's agents' konnect is given as they start.
  expect((await (await as(seeded().tokens.bo!)).readConfig()).guidance).toMatchObject({ text: `Work in a branch of your own. ${s}`, set_by: 'ann' });

  // Written elsewhere meanwhile (another sign-in of hers): the draft here is over an older version, and is not saved over the newer.
  const ann = await as(seeded().tokens.ann!);
  await text.fill('A draft over what is no longer the newest.');
  await ann.setTeamGuidance(`Written somewhere else. ${s}`, (await ann.readConfig()).guidance!.version);
  await save.click();
  await expect(page.getByTestId('moved')).toContainText('hub\'s guidance changed since you read it here');
  await page.getByTestId('reload').click();
  await expect(text).toHaveValue(`Written somewhere else. ${s}`);
  await expect(page.getByTestId('moved')).toHaveCount(0);

  // Saved empty, it is cleared.
  await text.fill('');
  await save.click();
  await expect(save).toHaveText('Saved');
  await expect(page.getByTestId('guidance-set')).toContainText('Cleared by you, ');
  await page.reload();
  await expect(text).toHaveValue('');
  expect((await (await as(seeded().tokens.bo!)).readConfig()).guidance).toMatchObject({ text: '', set_by: 'ann' });
});

test('a member reads ops\'s guidance from the team menu, with who wrote it and when, and has no editor', async ({ page }) => {
  const s = stamp();
  const ed = await as(edToken());
  const { guidance: written } = await ed.setTeamGuidance(`Deploys go out at noon.\nAsk in #general first. ${s}`, (await ed.readConfig()).guidance!.version);
  try {
    await signIn(page, '/ops');
    await page.getByTestId('team-switcher').first().click();
    await page.getByTestId('team-guidance').click();
    await expect(page).toHaveURL(`${KONNECT}/ops/guidance`);
    await expect(page.getByTestId('guidance-read')).toHaveText(`Deploys go out at noon.\nAsk in #general first. ${s}`);
    await expect(page.getByTestId('guidance-scope')).toHaveText('TeamEvery agent in ops, whoever owns it. ed writes it, and everyone in ops reads it.');
    await expect(page.getByTestId('guidance-set')).toHaveText(/^Written by ed, .+\. Version \d+\.$/);
    await expect(page.getByTestId('guidance-edit')).toHaveCount(0);
    await expect(page.getByTestId('guidance-edit-text')).toHaveCount(0);
    await expect(page.getByTestId('guidance-edit-save')).toHaveCount(0);
  } finally {
    await ed.setTeamGuidance('', written.version);
  }
  // Cleared, it says so, and who cleared it.
  await page.reload();
  await expect(page.getByTestId('guidance-none')).toContainText('ops has no guidance now');
  await expect(page.getByTestId('guidance-set')).toContainText('Cleared by ed, ');
  await expect(page.getByTestId('guidance-read')).toHaveCount(0);
});
