/**
 * The Agents tab (src/routes/[team=team]/agents): Ann's own agents in hub, not Bo's; what they're
 * told, whose screens go back to Agents and keep it the tab marked; none in ops, and the command
 * that adds one. Against the local konnect of playwright.config.ts.
 */
import { expect, test } from '@playwright/test';
import { KONNECT, signIn } from './hosts.ts';

test('Agents on a phone: her agents, not Bo\'s, each opening its page and a DM, and what they\'re told, Back coming back here', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/hub');
  await page.getByTestId('tab-agents').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  await expect(page.getByTestId('tab-agents')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('tab-you')).not.toHaveAttribute('aria-current', 'page');

  await expect(page.getByTestId('my-agent-ann-kj')).toContainText('@ann/kj');
  await expect(page.getByTestId('my-agent-state-ann-kj')).toContainText('Not running');
  await expect(page.locator('[data-testid^="my-agent-bo-"]')).toHaveCount(0);
  await expect(page.getByTestId('no-agents')).toHaveCount(0);
  await expect(page.getByTestId('my-agent-message-ann-kj')).toHaveAttribute('href', '/hub/c/dm/ann-kj');

  // Its page, and Back.
  await page.getByTestId('my-agent-open-ann-kj').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agent/ann-kj`);
  await expect(page.getByTestId('agent-owner')).toHaveText('Your agent');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);

  // What they're told, and Back.
  for (const [row, path] of [['instructions', '/hub/instructions'], ['agent-profiles', '/hub/profiles']] as const) {
    await page.getByTestId('agents').getByTestId(row).click();
    await expect(page).toHaveURL(`${KONNECT}${path}`);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  }

  // You keeps the person's and the team's things, and no longer the agents'.
  await page.getByTestId('tab-you').click();
  await expect(page.getByTestId('members')).toBeVisible();
  await expect(page.getByTestId('notifications')).toBeVisible();
  await expect(page.getByTestId('you').getByTestId('instructions')).toHaveCount(0);
  await expect(page.getByTestId('you').getByTestId('agent-profiles')).toHaveCount(0);
});

test('opened by their address, what her agents are told goes back to Agents; Bo\'s agent back to DMs', async ({ page }) => {
  await signIn(page, '/hub/profiles');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  for (const [address, back] of [['/hub/instructions', '/hub/agents'], ['/hub/agent/ann-kj', '/hub/agents'], ['/hub/agent/bo-builder', '/hub/dms']] as const) {
    await page.goto(`${KONNECT}${address}`);
    await expect(page.getByTestId('shell')).toBeVisible();
    if (address.includes('/agent/')) await expect(page.getByTestId('agent-owner')).toBeVisible();
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(`${KONNECT}${back}`);
  }
});

test('at a desk, the sidebar marks Agents on its screens and her own agents\' pages, You on the team\'s people and notifications', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, '/hub');
  await page.getByTestId('side-agents').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  await expect(page.getByTestId('my-agent-ann-kj')).toBeVisible();
  const marked = page.getByTestId('sidebar').locator('.foot [aria-current="page"]');
  for (const [address, tab] of [
    ['/hub/agents', 'side-agents'], ['/hub/instructions', 'side-agents'], ['/hub/profiles', 'side-agents'], ['/hub/agent/ann-kj', 'side-agents'],
    ['/hub/you', 'side-you'], ['/hub/members', 'side-you'], ['/hub/notifications', 'side-you'],
  ] as const) {
    await page.goto(`${KONNECT}${address}`);
    await expect(page.getByTestId(tab)).toHaveAttribute('aria-current', 'page');
    await expect(marked).toHaveCount(1);
  }
  // Bo's agent is no tab's.
  await page.goto(`${KONNECT}/hub/agent/bo-builder`);
  await expect(page.getByTestId('agent-owner')).toHaveText('bo\'s agent');
  await expect(marked).toHaveCount(0);
});

test('with no agent of hers in the team, Agents builds the command that starts one, and copies it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: KONNECT });
  await signIn(page, '/ops/agents');
  await expect(page.getByTestId('no-agents')).toBeVisible();
  // Nothing to run until the agent is named.
  await expect(page.getByTestId('run-command-problem')).toBeVisible();
  await page.getByTestId('run-agent-new').fill('helper');
  await page.getByTestId('run-harness-codex').click();
  const line = page.getByTestId('run-command-line');
  await expect(line).toHaveText(/^konnect agent run (--team ops )?helper codex$/);
  await page.getByTestId('run-harness-opencode').click();
  await expect(page.getByTestId('run-opencode2')).toBeVisible();
  await page.getByTestId('run-command-copy').click();
  await expect(page.getByTestId('run-command-copy')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await line.textContent());
});
