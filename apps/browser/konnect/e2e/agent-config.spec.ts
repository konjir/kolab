/**
 * Ann's instructions, profiles and memory in hub (src/routes/[team=team]/instructions, profiles,
 * note, version), against the local konnect of playwright.config.ts. Each test names what it writes
 * afresh, so a test run again writes over nothing of the last.
 */
import { expect, test } from '@playwright/test';
import { KONNECT, signIn } from './hosts.ts';

const stamp = () => Date.now().toString(36);

test('her instructions in hub are edited, saved and read again, with their history, and a note is written to her memory', async ({ page }) => {
  const s = stamp();
  await signIn(page, '/hub/agents');
  await page.getByTestId('instructions').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/instructions`);

  await page.getByTestId('instructions-own-text').fill(`Check the tests first. ${s}`);
  await page.getByTestId('instructions-own-save').click();
  await expect(page.getByTestId('instructions-own-save')).toHaveText('Saved');
  await page.reload();
  await expect(page.getByTestId('instructions-own-text')).toHaveValue(`Check the tests first. ${s}`);

  // Its history, each version opening what it held.
  await page.getByTestId('history').locator('[data-testid^="version-"]').first().click();
  await expect(page).toHaveURL(/\/hub\/version\?version=\d+$/);
  await expect(page.getByTestId('held-text')).toHaveText(`Check the tests first. ${s}`);
  await expect(page.getByTestId('version-said')).toContainText('Your instructions: ');
  await page.goBack();

  const note = `deploy-${s}`;
  await page.getByTestId('new-note').fill(note);
  await page.getByTestId('new-note-add').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${note}&fresh=1`);
  await expect(page.getByTestId('note-where')).toHaveText('A note in your memory, in hub, not saved yet.');
  await page.getByTestId('note-summary').fill('How we deploy');
  await page.getByTestId('note-text').fill('Tag a release, then ship it.');
  await page.getByTestId('note-save').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${note}`);
  await expect(page.getByTestId('note-where')).toHaveText('A note in your memory, in hub.');
  await page.getByTestId('note-remove').click();
  await page.getByTestId('ask-yes').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/instructions`);
  await expect(page.getByTestId(`note-${note}`)).toHaveCount(0);
});

test('a profile is made, edited with names chosen from hub, and removed', async ({ page }) => {
  const name = `rev-${stamp()}`;
  await signIn(page, '/hub/agents');
  await page.getByTestId('agent-profiles').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles`);
  // A wrong name is refused here, and nothing is made.
  await page.getByTestId('new-profile').fill('-x');
  await page.getByTestId('new-profile-create').click();
  await expect(page.getByTestId('new-profile-problem')).toContainText('lowercase letters, digits and -');

  await page.getByTestId('new-profile').fill(name);
  await page.getByTestId('new-profile-create').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles/${name}`);
  // Start, in the bar: the command that starts an agent with it, this profile chosen, the agent named.
  await page.getByTestId('start-agent').click();
  await page.getByTestId('run-agent-new').fill('reviewer-9');
  await expect(page.getByTestId('run-command-line')).toHaveText(new RegExp(`^konnect agent run --profile ${name} (--team hub )?reviewer-9 claude$`));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('run-command')).toHaveCount(0);
  await page.getByTestId('profile-purpose').fill('Reviews pull requests');
  await page.getByTestId('profile-instructions').fill('Read the whole diff before saying anything.');
  await page.getByTestId('act-for-me').click();
  // The channels that wake it are hub's, chosen.
  await page.getByTestId('profile-wake-on-general').click();
  await page.getByTestId('level-edits').click();
  await expect(page.getByTestId('level-tools')).toHaveCount(0);
  await expect(page.getByTestId('profile-save')).toHaveText('Save in hub');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');

  await page.reload();
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Reviews pull requests');
  await expect(page.getByTestId('act-for-me')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('profile-wake-on-general')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('level-edits')).toHaveAttribute('aria-checked', 'true');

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
  await expect(page.getByTestId('profile-mcp-github')).toContainText('Its tools are used unasked');
  await page.getByTestId('profile-model-claude').fill('claude-sonnet-5-5');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  await page.reload();
  await expect(page.getByTestId('profile-mcp-github')).toContainText('https://api.githubcopilot.com/mcp/');
  await expect(page.getByTestId('profile-model-claude')).toHaveValue('claude-sonnet-5-5');
  await expect(page.getByTestId('profile-model-codex')).toHaveValue('');

  await page.getByTestId('back').or(page.getByRole('button', { name: 'Back' })).first().click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles`);
  await expect(page.getByTestId(`profile-${name}`)).toContainText('Reviews pull requests');
  await page.getByTestId(`profile-${name}`).click();

  await page.getByTestId('profile-remove').click();
  await expect(page.getByTestId('ask')).toContainText(`Remove profile ${name}?`);
  await page.getByTestId('ask-yes').click();
  await expect(page.getByTestId('profile-gone')).toBeVisible();
  await page.goto(`${KONNECT}/hub/profiles`);
  await expect(page.getByTestId(`profile-${name}`)).toHaveCount(0);
  await expect(page.getByTestId(`removed-${name}`)).toBeVisible();
});
