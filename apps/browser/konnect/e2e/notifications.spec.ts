/**
 * What a team pushes to a person, chosen in konnect in a browser (src/routes/[team=team]/notifications):
 * konnect keeps it for its own sign-ins, the browser's among them (Lee, 2026-12-24: until then only
 * the native app's could read or set it, so none of this showed). In ops, where Ann has no agent
 * and the push tests don't look. What notifies her of one agent is on that agent's page
 * (agents.spec.ts). Against the local konnect of playwright.config.ts.
 */
import { expect, test } from '@playwright/test';
import { KONNECT, signIn } from './hosts.ts';

test('what reaches her from ops is chosen in the browser: a level, a muted channel and hidden words, each kept, with the others as they were', async ({ page }) => {
  await signIn(page, '/ops/notifications');
  const level = (l: string) => page.getByTestId(`level-${l}`);
  const mute = page.getByTestId('mute-general');
  const hide = page.getByTestId('hide-preview');
  // Until she chooses: mentions and direct messages, nothing muted, words shown.
  await expect(level('mentions_and_dms')).toHaveAttribute('aria-checked', 'true');
  await expect(mute).not.toBeChecked();
  await expect(hide).not.toBeChecked();
  // She has no agent in ops, so nothing is said of any.
  await expect(page.getByTestId('notify-agents')).toHaveCount(0);
  try {
    await level('all').click();
    await expect(level('all')).toHaveAttribute('aria-checked', 'true');
    // A channel muted, and then the words hidden, each on its own: the level stays as she chose it.
    await mute.check();
    await expect(mute).toBeChecked();
    await hide.check();
    await expect(hide).toBeChecked();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.reload();
    await expect(level('all')).toHaveAttribute('aria-checked', 'true');
    await expect(mute).toBeChecked();
    await expect(hide).toBeChecked();
    // Her choices in hub are hub's own.
    await page.goto(`${KONNECT}/hub/notifications`);
    await expect(level('mentions_and_dms')).toHaveAttribute('aria-checked', 'true');
    await expect(hide).not.toBeChecked();
    // Her agent there is listed with what notifies her of it, and leads to its page, where that is chosen.
    await expect(page.getByTestId('notify-agent-ann-kj')).toHaveText('@ann/kjWhen it is stuck');
    await expect(page.getByTestId('notify-agent-ann-kj')).toHaveAttribute('href', '/hub/agent/ann-kj');
  } finally {
    // As it was, for whatever runs after.
    await page.goto(`${KONNECT}/ops/notifications`);
    await mute.uncheck();
    await hide.uncheck();
    await level('mentions_and_dms').click();
    await expect(level('mentions_and_dms')).toHaveAttribute('aria-checked', 'true');
  }
});
