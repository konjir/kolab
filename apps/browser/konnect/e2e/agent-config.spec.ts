/**
 * Ann's instructions, profiles and memory in hub (src/routes/[team=team]/instructions, profiles,
 * note, version, changes), against the local konnect of playwright.config.ts: a profile's settings
 * under their headings with one Save, the save refused when it was written elsewhere meanwhile; memory, a
 * disclosure read when it opens; and Changes, the one history, where a version and a removed
 * profile are put back. Each test names what it writes afresh, so a test run again writes over
 * nothing of the last.
 */
import { expect, test, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const as = async (who: string) => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens[who]!)));
/** The tools a page asks konnect for, by name, from now on. */
function asked(page: Page) {
  const made: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/mcp') && r.method() === 'POST' && r.headers()['mcp-name']) made.push(r.headers()['mcp-name']!); });
  return made;
}
/** The reads this work takes off a page until they are asked for: a memory's notes, and versions. */
const LATER = ['konjir_list_notes', 'konjir_list_config_versions'];

const stamp = () => Date.now().toString(36);

test('her instructions in hub are edited, saved and read again; their history is a row to Changes, where a version shows what it held; and a note is written to her memory, a screen of its own, read when it opens', async ({ page }) => {
  const s = stamp();
  const made = asked(page);
  await signIn(page, '/hub/agents');
  await page.getByTestId('instructions').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/instructions`);

  await page.getByTestId('instructions-own-text').fill(`Check the tests first. ${s}`);
  await page.getByTestId('instructions-own-save').click();
  await expect(page.getByTestId('instructions-own-save')).toHaveText('Saved');
  made.length = 0;
  await page.reload();
  await expect(page.getByTestId('instructions-own-text')).toHaveValue(`Check the tests first. ${s}`);
  // The page reads neither her notes nor any version until she asks.
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
  expect(made).toContain('konjir_read_agent_config');
  expect(made.filter((n) => LATER.includes(n))).toStrictEqual([]);

  // Its history: Changes for her instructions, each version opening what it held, and Back to each in turn.
  await page.getByTestId('history').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/changes?instructions=1`);
  await expect(page.getByTestId('changes')).toContainText('Changes to your instructions');
  const versions = page.locator('[data-testid^="change-own-profile-"]');
  // Her first save here is version 1, "wrote"; any after it, "changed".
  await expect(versions.first()).toContainText(/ann (wrote|changed) your instructions/);
  // Only her instructions' versions: no profile's, and no note's.
  await expect(page.locator('[data-testid^="change-"]')).toHaveCount(await versions.count());
  await versions.first().click();
  await expect(page).toHaveURL(/\/hub\/version\?version=\d+$/);
  await expect(page.getByTestId('held-text')).toHaveText(`Check the tests first. ${s}`);
  await expect(page.getByTestId('version-said')).toContainText('Your instructions: ');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/changes?instructions=1`);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/instructions`);

  // Her memory is a screen of its own, which covers the same agents and says so; its notes are read as it opens, not before.
  await expect(page.getByTestId('instructions-scope')).toHaveText('YouAll your agents in hub. Only you and your own agents read or change it.');
  await expect(page.getByTestId('new-note')).toHaveCount(0);
  expect(made).not.toContain('konjir_list_notes');
  await page.getByTestId('instructions-memory').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/memory`);
  await expect(page.getByTestId('memory-scope')).toHaveText('YouAll your agents in hub. Only you and your own agents read or change it.');
  await expect.poll(() => made.includes('konjir_list_notes')).toBe(true);
  const note = `deploy-${s}`;
  await page.getByTestId('new-note').fill(note);
  await page.getByTestId('new-note-add').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${note}&fresh=1`);
  await expect(page.getByTestId('note-where')).toHaveText('A note in your memory, in hub, not saved yet.');
  await expect(page.getByTestId('history')).toHaveCount(0);
  await page.getByTestId('note-summary').fill('How we deploy');
  await page.getByTestId('note-text').fill('Tag a release, then ship it.');
  await page.getByTestId('note-save').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${note}`);
  await expect(page.getByTestId('note-where')).toHaveText('A note in your memory, in hub.');
  // The note's history is a row to Changes for it.
  await expect(page.getByTestId('history')).toHaveAttribute('href', `/hub/changes?note=${note}`);
  await page.getByTestId('history').click();
  await expect(page.getByTestId(`change-own-${note}-1`)).toContainText(`ann wrote note ${note} in your memory`);
  await expect(page.locator('[data-testid^="change-"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${note}`);
  await page.getByTestId('note-remove').click();
  await page.getByTestId('ask-yes').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/memory`);
  await expect(page.getByTestId('new-note')).toBeVisible();
  await expect(page.getByTestId(`note-${note}`)).toHaveCount(0);
  // Memory leads back to Agents, where its row says how it stands.
  await page.goto(`${KONNECT}/hub/agents`);
  await expect(page.getByTestId('agent-memory-said')).toHaveText(/^(No notes yet|\d+ notes?)$/);
  await expect(page.getByTestId('instructions-said')).toHaveText(/^\d+ lines?$/);

  // In ops, Ed's team, she has written no instructions of her own: their history says so, and is no error.
  await page.goto(`${KONNECT}/ops/instructions`);
  await expect(page.getByTestId('instructions-own-text')).toHaveValue('');
  await page.getByTestId('history').click();
  await expect(page).toHaveURL(`${KONNECT}/ops/changes?instructions=1`);
  await expect(page.getByTestId('no-changes')).toHaveText('Nothing written yet.');
  await expect(page.getByTestId('changes').getByRole('alert')).toHaveCount(0);
  await expect(page.locator('[data-testid^="change-"]')).toHaveCount(0);
});

test('a profile is made, edited with names chosen from hub, saved with one Save, refused when it was written elsewhere meanwhile, removed, and put back from Changes', async ({ page }) => {
  const name = `rev-${stamp()}`;
  const made = asked(page);
  await signIn(page, '/hub/agents');
  await page.getByTestId('agent-profiles').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles`);
  // Profiles is the list, a new one, and one row to Changes: it reads no changes itself.
  await expect(page.getByTestId('changes-all')).toHaveAttribute('href', '/hub/changes');
  await expect(page.locator('[data-testid^="change-"], [data-testid^="removed-"]')).toHaveCount(0);
  expect(made).not.toContain('konjir_list_config_versions');
  // A wrong name is refused here, and nothing is made.
  await page.getByTestId('new-profile').fill('-x');
  await page.getByTestId('new-profile-create').click();
  await expect(page.getByTestId('new-profile-problem')).toContainText('lowercase letters, digits and -');

  await page.getByTestId('new-profile').fill(name);
  await page.getByTestId('new-profile-create').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${name}`);
  // Its settings in two groups, by when a change reaches a running agent, what each harness makes of them, then what Save doesn't write.
  await expect(page.getByTestId('profile-editor').locator('h2')).toHaveText(['Applies without a restart', 'Applies after a restart', 'In each harness', 'Memory and history']);
  await expect(page.getByTestId('group-live').locator('h3')).toHaveText(['Purpose', 'Instructions', 'Schedules']);
  await expect(page.getByTestId('group-start').locator('h3')).toHaveText(['Takes work from', 'Permissions', 'Woken by', 'Model', 'MCP servers']);
  await expect(page.getByTestId('profile-used-by')).toContainText('none of your agents yet');
  // Start, in the bar: the command that starts an agent with it, this profile chosen, the agent named.
  await page.getByTestId('start-agent').click();
  await page.getByTestId('run-agent-new').fill('reviewer-9');
  await expect(page.getByTestId('run-command-line')).toHaveText(new RegExp(`^konnect agent run --profile ${name} (--team hub )?reviewer-9 claude$`));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('run-command')).toHaveCount(0);
  // It names nobody to obey yet: that shows as Me, with nothing to save. "Not set" is no choice.
  await expect(page.getByTestId('act-for-unset')).toHaveCount(0);
  await expect(page.getByTestId('act-for-me')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('profile-save')).toBeDisabled();
  expect((await (await as('ann')).readConfig(name)).profile?.act_for).toBeNull();

  await page.getByTestId('profile-purpose').fill('Reviews pull requests');
  await page.getByTestId('profile-instructions').fill('Read the whole diff before saying anything.');
  // Her own agents that direct it, and the channels that wake it, are hub's, chosen.
  await page.getByTestId('profile-directed-by-kj').click();
  // They count with "Only me" alone, so with the team chosen they aren't shown; what was chosen is kept.
  await page.getByTestId('act-for-team').click();
  await expect(page.getByTestId('profile-directed-by')).toHaveCount(0);
  await page.getByTestId('profile-wake-on-general').click();
  await page.getByTestId('level-edits').click();
  await expect(page.getByTestId('level-tools')).toHaveCount(0);
  await expect(page.getByTestId('profile-save')).toHaveText('Save in hub');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  await expect(page.getByTestId('profile-saved')).toContainText('the change applies when you next start one');

  made.length = 0;
  await page.reload();
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Reviews pull requests');
  await expect(page.getByTestId('profile-instructions')).toHaveValue('Read the whole diff before saying anything.');
  await expect(page.getByTestId('act-for-team')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('profile-directed-by')).toHaveCount(0);
  expect((await (await as('ann')).readConfig(name)).profile?.directed_by).toStrictEqual(['kj']);
  await expect(page.getByTestId('profile-wake-on-general')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('level-edits')).toHaveAttribute('aria-checked', 'true');
  // The page reads neither its notes nor its versions until she asks.
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
  expect(made).toContain('konjir_read_agent_config');
  expect(made.filter((n) => LATER.includes(n))).toStrictEqual([]);
  await expect(page.getByTestId('new-note')).toHaveCount(0);
  await page.getByTestId('memory').click();
  await expect(page.getByTestId('new-note')).toBeVisible();
  await expect.poll(() => made.includes('konjir_list_notes')).toBe(true);
  expect(made).not.toContain('konjir_list_config_versions');

  // An MCP server: a token typed in is said, a mixed value is refused as the service refuses it, and a named one is kept.
  await page.getByTestId('profile-mcp-add').click();
  await page.getByTestId('mcp-name').fill('github');
  await page.getByTestId('mcp-url').fill('https://api.githubcopilot.com/mcp/');
  await page.getByTestId('mcp-header-add').click();
  await page.getByTestId('mcp-header-name-0').fill('Authorization');
  await page.getByTestId('mcp-header-value-0').fill('Bearer ghp_typedin');
  await expect(page.getByTestId('mcp-secret')).toContainText('That looks like a token typed in.');
  await page.getByTestId('mcp-header-value-0').fill('token ${GITHUB_TOKEN}');
  await page.getByTestId('mcp-done').click();
  await expect(page.getByTestId('mcp-problem')).toContainText('mixes words and a variable\'s name');
  await page.getByTestId('mcp-header-value-0').fill('Bearer ${GITHUB_TOKEN}');
  await expect(page.getByTestId('mcp-secret')).toHaveCount(0);
  await page.getByTestId('mcp-unasked').click();
  await page.getByTestId('mcp-done').click();
  await expect(page.getByTestId('profile-mcp-github')).toContainText('The agent uses its tools without asking');
  await page.getByTestId('profile-model-claude').fill('claude-sonnet-5-5');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  await page.reload();
  await expect(page.getByTestId('profile-mcp-github')).toContainText('https://api.githubcopilot.com/mcp/');
  await expect(page.getByTestId('profile-model-claude')).toHaveValue('claude-sonnet-5-5');
  await expect(page.getByTestId('profile-model-codex')).toHaveValue('');

  // Written elsewhere under what she is typing: her save is refused, and Reload takes what is there.
  const ann = await as('ann');
  await page.getByTestId('profile-purpose').fill('Typed here, and about to be lost');
  await ann.setProfile(name, { instructions: 'Written elsewhere.' }, (await ann.readConfig(name)).profile!.version);
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('moved')).toContainText(`Profile ${name} changed since you read it here`);
  // Said in the bar that stays in sight, however far up the page she is.
  await page.getByTestId('profile-purpose').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('profile-purpose')).toBeInViewport();
  await expect(page.getByTestId('reload')).toBeInViewport();
  await expect(page.getByTestId('profile-save')).not.toHaveText('Saved');
  expect((await ann.readConfig(name)).profile).toMatchObject({ purpose: 'Reviews pull requests', instructions: 'Written elsewhere.' });
  await page.getByTestId('reload').click();
  await expect(page.getByTestId('moved')).toHaveCount(0);
  await expect(page.getByTestId('profile-instructions')).toHaveValue('Written elsewhere.');
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Reviews pull requests');
  // And a save over what was reloaded is taken.
  await page.getByTestId('profile-purpose').fill('Reviews pull requests, twice');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');

  await page.getByTestId('back').or(page.getByRole('button', { name: 'Back' })).first().click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles`);
  await expect(page.getByTestId(`profile-${name}`)).toContainText('Reviews pull requests, twice');
  await page.getByTestId(`profile-${name}`).click();

  // Its history is a row to Changes for it: its versions alone, newest first.
  await expect(page.getByTestId('history')).toHaveAttribute('href', `/hub/changes?profile=${name}`);
  await page.getByTestId('history').click();
  await expect(page.getByTestId('changes')).toContainText(`Changes to profile ${name}`);
  const versions = page.locator(`[data-testid^="change-${name}-profile-"]`);
  await expect(versions).toHaveCount(5);
  await expect(page.locator('[data-testid^="change-"]')).toHaveCount(5);
  await expect(versions.first()).toContainText(`ann changed profile ${name}`);
  await expect(versions.last()).toContainText(`ann wrote profile ${name}`);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${name}`);

  await page.getByTestId('profile-remove').click();
  await expect(page.getByTestId('ask')).toContainText(`Remove profile ${name}?`);
  await page.getByTestId('ask-yes').click();
  await expect(page.getByTestId('profile-gone')).toBeVisible();
  await page.goto(`${KONNECT}/hub/profiles`);
  await expect(page.getByTestId('profiles')).toBeVisible();
  await expect(page.getByTestId(`profile-${name}`)).toHaveCount(0);

  // Removed, it is a row in Changes saying so, among all her latest writes; its own page's notice leads to Changes for it.
  await page.getByTestId('changes-all').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/changes`);
  await expect(page.getByTestId(`change-${name}-profile-6`)).toContainText(`ann removed profile ${name}`);
  await page.goto(`${KONNECT}/hub/profiles/${name}`);
  await page.getByTestId('profile-gone-changes').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/changes?profile=${name}`);
  // Put back from there: the removal's own page undoes it.
  await page.getByTestId(`change-${name}-profile-6`).click();
  await expect(page.getByTestId('version-said')).toContainText(`Profile ${name}: removed by ann`);
  await page.getByTestId('undo').click();
  await page.getByTestId('ask-yes').click();
  await expect(page.getByTestId('version-done')).toContainText(`Version 5 of profile ${name} is back, as version 7.`);
  await page.goto(`${KONNECT}/hub/profiles`);
  await expect(page.getByTestId(`profile-${name}`)).toContainText('Reviews pull requests, twice');
  await page.getByTestId(`profile-${name}`).click();
  await expect(page.getByTestId('profile-gone')).toHaveCount(0);
  await expect(page.getByTestId('profile-instructions')).toHaveValue('Written elsewhere.');
  await expect(page.getByTestId('act-for-team')).toHaveAttribute('aria-checked', 'true');
});
