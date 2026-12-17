/**
 * Ann's instructions, profiles and memory (src/routes/[team=team]/instructions, profiles, note,
 * version), against the local konnect of playwright.config.ts, in hub. Each test names what it
 * writes afresh, so a test run again writes over nothing of the last.
 */
import { expect, test } from '@playwright/test';
import { KONNECT, signIn } from './hosts.ts';

const stamp = () => Date.now().toString(36);

test('instructions for every team and for hub alone are edited, saved and read again, with their history, and a note is written to her memory', async ({ page }) => {
  const s = stamp();
  await signIn(page, '/hub/agents');
  await page.getByTestId('instructions').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/instructions`);

  await page.getByTestId('instructions-base-text').fill(`Check the tests first. ${s}`);
  await page.getByTestId('instructions-base-save').click();
  await expect(page.getByTestId('instructions-base-save')).toHaveText('Saved');
  await page.getByTestId('instructions-team-text').fill(`In hub, ask Bo before merging. ${s}`);
  await page.getByTestId('instructions-team-save').click();
  await expect(page.getByTestId('instructions-team-save')).toHaveText('Saved');

  await page.reload();
  await expect(page.getByTestId('instructions-base-text')).toHaveValue(`Check the tests first. ${s}`);
  await expect(page.getByTestId('instructions-team-text')).toHaveValue(`In hub, ask Bo before merging. ${s}`);

  // Each layer's history: hub's, then every team's, each version opening what it held.
  await page.getByTestId('history-layer-team').click();
  await page.getByTestId('history').locator('[data-testid^="version-"]').first().click();
  await expect(page).toHaveURL(/\/hub\/version\?version=\d+&layer=team$/);
  await expect(page.getByTestId('held-text')).toHaveText(`In hub, ask Bo before merging. ${s}`);
  await expect(page.getByTestId('version-said')).toContainText('Your instructions (hub only): ');
  await page.goBack();
  await page.getByTestId('history-layer-base').click();
  await page.getByTestId('history').locator('[data-testid^="version-"]').first().click();
  await expect(page.getByTestId('held-text')).toHaveText(`Check the tests first. ${s}`);
  await page.goBack();

  // A note for hub only, in her own memory.
  const note = `deploy-${s}`;
  await page.getByTestId('new-note').fill(note);
  await page.getByTestId('new-note-layer-team').click();
  await page.getByTestId('new-note-add').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${note}&fresh=1&layer=team`);
  await expect(page.getByTestId('note-where')).toHaveText('A note in your memory, for hub only, not saved yet.');
  await page.getByTestId('note-summary').fill('How we deploy');
  await page.getByTestId('note-text').fill('Tag a release, then ship it.');
  await page.getByTestId('note-save').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/note?name=${note}&layer=team`);
  await expect(page.getByTestId('note-where')).toHaveText('A note in your memory, for hub only.');
  await page.getByTestId('note-remove').click();
  await page.getByTestId('ask-yes').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/instructions`);
  await expect(page.getByTestId(`note-${note}`)).toHaveCount(0);
});

test('a profile is made, edited for every team and for hub alone, handed back, and removed', async ({ page }) => {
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
  await page.getByTestId('profile-purpose').fill('Reviews pull requests');
  await page.getByTestId('profile-instructions').fill('Read the whole diff before saying anything.');
  await page.getByTestId('act-for-me').click();
  await page.getByTestId('profile-wake-on').fill('#reviews, builds');
  await page.getByTestId('level-tools').click();
  await page.getByTestId('profile-allow').fill('Bash(npm test:*)\nRead');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');

  await page.reload();
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Reviews pull requests');
  await expect(page.getByTestId('act-for-me')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('profile-wake-on')).toHaveValue('reviews, builds');
  await expect(page.getByTestId('profile-allow')).toHaveValue('Bash(npm test:*)\nRead');

  // For hub alone: its purpose set over every team's, then handed back.
  await page.getByTestId('layer-team').click();
  await page.getByTestId('profile-purpose').fill('Reviews hub\'s pull requests');
  await expect(page.getByTestId('profile-save')).toHaveText('Save for hub only');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-save')).toHaveText('Saved');
  await expect(page.getByTestId('use-base-purpose')).toBeVisible();
  // Every team's view shows hub's purpose, not to be edited there.
  await page.getByTestId('layer-base').click();
  await expect(page.getByTestId('profile-purpose')).toBeDisabled();
  await page.getByTestId('use-base-purpose').click();
  await expect(page.getByTestId('profile-purpose')).toHaveValue('Reviews pull requests');
  await expect(page.getByTestId('profile-purpose')).toBeEnabled();
  await expect(page.getByTestId('use-base-purpose')).toHaveCount(0);

  await page.getByTestId('back').or(page.getByRole('button', { name: 'Back' })).first().click();
  await expect(page).toHaveURL(`${KONNECT}/hub/profiles`);
  await expect(page.getByTestId(`profile-${name}`)).toContainText('Reviews pull requests');
  await page.getByTestId(`profile-${name}`).click();

  await page.getByTestId('profile-remove').click();
  await expect(page.getByTestId('ask')).toContainText(`Remove profile ${name} from every team?`);
  // hub's layer still has it (it set something once), so it stays, hub's alone, and goes with a second removal.
  await expect(page.getByTestId('ask')).toContainText('what hub sets of it stays, as a profile hub alone has');
  await page.getByTestId('ask-yes').click();
  await expect(page.getByTestId('team-only')).toBeVisible();
  await page.getByTestId('profile-remove').click();
  await expect(page.getByTestId('ask')).toContainText(`Remove profile ${name}?`);
  await page.getByTestId('ask-yes').click();
  await expect(page.getByTestId('profile-gone')).toBeVisible();
  await page.goto(`${KONNECT}/hub/profiles`);
  await expect(page.getByTestId(`profile-${name}`)).toHaveCount(0);
  await expect(page.getByTestId(`removed-${name}`)).toBeVisible();
});
