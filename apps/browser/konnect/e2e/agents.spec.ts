/**
 * The Agents tab (src/routes/[team=team]/agents): the board of Ann's own agents in hub, not Bo's,
 * each row with its state, what it needs and what it runs with, kept live; what they follow, grouped
 * by which agents each covers (the team, her, a profile, one agent), whose screens go back to Agents
 * and keep it the tab marked; none in ops; and Get start command, a dialog. And an agent's page
 * (agent/[actor]): one of hers with what it runs with, its conversations, which she opens to read
 * (agent/[actor]/with/[name]), its profile chosen and the agent removed there; Bo's as it was.
 * Against the local konnect of playwright.config.ts.
 */
import { expect, test, type Route } from '@playwright/test';
import { call, konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import type { AgentStatus } from '@konjir/types';
import { KONNECT, MCP_FROM_NODE, newAgent, seeded, signIn } from './hosts.ts';

const as = async (who: string) => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens[who]!)));
const reviewer = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken((seeded() as ReturnType<typeof seeded> & { agents: Record<string, string> }).agents['bo-reviewer']!)));
const RUN = Math.random().toString(36).slice(2, 7);

test('Agents on a phone: her agents, not Bo\'s, each opening its page and a DM, and what they follow, grouped by which agents each covers, Back coming back here', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/hub');
  await page.getByTestId('tab-agents').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  await expect(page.getByTestId('tab-agents')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('tab-home')).not.toHaveAttribute('aria-current', 'page');

  await expect(page.getByTestId('my-agent-ann-kj')).toContainText('@ann/kj');
  await expect(page.getByTestId('my-agent-state-ann-kj')).toContainText('Not running');
  await expect(page.locator('[data-testid^="my-agent-bo-"]')).toHaveCount(0);
  await expect(page.getByTestId('no-agents')).toHaveCount(0);
  await expect(page.getByTestId('my-agent-message-ann-kj')).toHaveAttribute('href', '/hub/c/dm/ann-kj');
  // The start command is no one agent's: a section of its own under the board, which says none of hers runs, its button the filled one.
  await expect(page.getByTestId('agents-start').getByTestId('none-running')).toHaveText('None of your agents is running.');
  await expect(page.getByTestId('agents-start').getByTestId('start-agent')).toHaveClass(/\bfill\b/);

  // Get start command is a sheet here, with Done.
  await page.getByTestId('start-agent').click();
  await expect(page.getByTestId('run-command')).toBeVisible();
  await page.getByTestId('run-command-done').click();
  await expect(page.getByTestId('run-command')).toHaveCount(0);

  // Its page, and Back.
  await page.getByTestId('my-agent-open-ann-kj').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agent/ann-kj`);
  await expect(page.getByTestId('agent-owner')).toHaveText('Your agent in hub');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);

  // What they follow, under the four scopes, widest first, each saying which agents it covers.
  const follow = page.getByTestId('agents-follow');
  await expect(follow.locator('[data-scope]')).toHaveText([
    'TeamEvery agent in hub, whoever owns it', 'YouAll your agents in hub', 'ProfileYour agents in hub that run with a given profile', 'One agentA single agent of yours',
  ]);
  // Each row is under its own scope, and says how it stands; one agent's own setting is on its page.
  await expect(follow.locator('.level').nth(0).locator('a')).toHaveAttribute('data-testid', 'agent-guidance');
  await expect(follow.locator('.level').nth(1).locator('a')).toHaveCount(2);
  await expect(follow.locator('.level').nth(2).locator('a')).toHaveAttribute('data-testid', 'agent-profiles');
  await expect(follow.locator('.level').nth(3).locator('a')).toHaveCount(0);
  await expect(page.getByTestId('agent-own-said')).toContainText('on the agent\'s own page');
  for (const said of ['agent-guidance-said', 'instructions-said', 'agent-memory-said', 'agent-profiles-said']) await expect(page.getByTestId(said)).toHaveText(/\S/);
  // Nothing is wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Each opens its screen, which says the same scope first, and Back comes back.
  for (const [row, path, scope] of [['agent-guidance', '/hub/guidance', 'team'], ['instructions', '/hub/instructions', 'you'], ['agent-memory', '/hub/memory', 'you'], ['agent-profiles', '/hub/profiles', 'profile'], ['changes-all', '/hub/changes', undefined]] as const) {
    await page.getByTestId('agents').getByTestId(row).click();
    await expect(page).toHaveURL(`${KONNECT}${path}`);
    if (scope) await expect(page.locator('p[data-scope]')).toHaveAttribute('data-scope', scope);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  }
});

test('opened by their address, what her agents are told goes back to Agents; Bo\'s agent back to the team\'s home', async ({ page }) => {
  // On a phone: at a desk a screen whose Back leads home shows none, the sidebar being it.
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/hub/profiles');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  for (const [address, back] of [['/hub/instructions', '/hub/agents'], ['/hub/memory', '/hub/agents'], ['/hub/guidance', '/hub/agents'], ['/hub/agent/ann-kj', '/hub/agents'], ['/hub/agent/ann-kj/with/bo', '/hub/agent/ann-kj'], ['/hub/agent/bo-builder', '/hub']] as const) {
    await page.goto(`${KONNECT}${address}`);
    await expect(page.getByTestId('shell')).toBeVisible();
    if (/\/agent\/[^/]+$/.test(address)) await expect(page.getByTestId('agent-owner')).toBeVisible();
    if (address.includes('/with/')) await expect(page.getByTestId('agent-conversation-said')).toBeVisible();
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(`${KONNECT}${back}`);
  }
});

test('at a desk, the sidebar marks Agents on its screens and her own agents\' pages', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, '/hub');
  await page.getByTestId('side-agents').click();
  await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
  await expect(page.getByTestId('my-agent-ann-kj')).toBeVisible();
  const marked = page.getByTestId('sidebar').locator('.foot [aria-current="page"]');
  for (const [address, tab] of [
    ['/hub/agents', 'side-agents'], ['/hub/instructions', 'side-agents'], ['/hub/memory', 'side-agents'], ['/hub/profiles', 'side-agents'], ['/hub/agent/ann-kj', 'side-agents'], ['/hub/agent/ann-kj/with/bo', 'side-agents'],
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

test('the board: a stopped agent and a running one, each with its state, its name, what it needs, what it runs with, its last message\'s time and Message, those that need her first', async ({ page }) => {
  const ann = await as('ann');
  const profile = `board-${RUN}`;
  await ann.setProfile(profile, { purpose: 'For the board' });
  await ann.setAgentProfile('kj', profile);
  // The seed signs none of Ann's agents in, and only an agent's own session says what it runs with:
  // from `running` on, konnect's answer reaches her tab with kj at work in a harness, stopped at a
  // question, and a second agent of hers that needs nothing.
  let running = false;
  await page.route(`${KONNECT}/mcp`, async (route) => {
    if (!running || route.request().headers()['mcp-name'] !== 'konjir_list_my_agents_status') return route.fallback();
    const response = await route.fetch();
    const body = await response.text();
    const sse = !body.startsWith('{');
    const answer = JSON.parse(sse ? /^data: (.*)$/m.exec(body)![1]! : body) as { result: { structuredContent: { agents: AgentStatus[] } } };
    const kj = answer.result.structuredContent.agents.find((a) => a.agent === 'ann-kj')!;
    Object.assign(kj, {
      state: 'working', note: 'May I run the tests?', needs_you: { mentioned_unread: 2, capped: 1, not_running_with_unread: 0, blocked: 1, failed: 0 },
      runs: { profile, profile_version: 1, harness: 'opencode', harness_version: '2.6.3', level: 'edits', machine: 'build-box', konnect: '0.13.0' },
    });
    answer.result.structuredContent.agents.unshift({ ...kj, agent: 'ann-alpha', label: 'alpha', state: null, note: null, last: null, unread: 0, needs_you: { mentioned_unread: 0, capped: 0, not_running_with_unread: 0, blocked: 0, failed: 0 }, profile: null, runs: null });
    const said = JSON.stringify(answer);
    await route.fulfill({ response, body: sse ? body.replace(/^data: .*$/m, () => `data: ${said}`) : said });
  });
  try {
    const k = await reviewer();
    await k.sendMessage('ann-kj', `for the board ${RUN}`);
    await signIn(page, '/hub/agents');
    await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');

    // Stopped: no dot's colour, unread it isn't running to read, and the profile kept for it alone.
    const row = page.getByTestId('my-agent-ann-kj');
    await expect(page.getByTestId('my-agent-state-ann-kj')).toHaveText('Not running');
    await expect(page.getByTestId('my-agent-open-ann-kj')).toHaveText('@ann/kj');
    await expect(page.getByTestId('my-agent-needs-ann-kj')).toHaveText(/^\d+ unread, not running$/);
    await expect(page.getByTestId('my-agent-runs-ann-kj')).toHaveText(profile);
    await expect(page.getByTestId('my-agent-last-ann-kj')).toHaveText(/\d/);
    await expect(page.getByTestId('my-agent-message-ann-kj')).toHaveAttribute('href', '/hub/c/dm/ann-kj');
    // In this order.
    expect(await row.locator('[data-testid]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.replace(/-ann-kj$/, ''))))
      .toStrictEqual(['my-agent-state', 'my-agent-open', 'my-agent-needs', 'my-agent-runs', 'my-agent-last', 'my-agent-message']);

    // Running: the board is live, so the next message to it reads her agents again.
    running = true;
    await k.sendMessage('ann-kj', `for the board again ${RUN}`);
    await expect(page.getByTestId('my-agent-state-ann-kj')).toHaveText('Working');
    // One of hers runs now: the start command is still there, for another, but no longer the thing to do first.
    await expect(page.getByTestId('agents-start').getByTestId('none-running')).toHaveCount(0);
    await expect(page.getByTestId('agents-start').getByTestId('start-agent')).toHaveClass(/\bline\b/);
    // And the command isn't offered for the one that runs: it is left out of the dialog's agents, and said to be.
    await page.getByTestId('agents-start').getByTestId('start-agent').click();
    await expect(page.getByTestId('run-agent-kj')).toHaveCount(0);
    await expect(page.getByTestId('run-agent-running')).toContainText('kj');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('run-command')).toHaveCount(0);
    await expect(page.getByTestId('my-agent-needs-ann-kj')).toHaveText('Waiting on you: May I run the tests? · 2 for you · 1 past the reply cap');
    await expect(page.getByTestId('my-agent-runs-ann-kj')).toHaveText(`OpenCode · build-box · edits · ${profile}`);
    await expect(page.getByTestId('my-agent-last-ann-kj')).toHaveText(/\d/);
    // One that needs nothing and isn't running comes after, and says so little: no need, no profile, no time.
    await expect(page.getByTestId('my-agent-state-ann-alpha')).toHaveText('Not running');
    await expect(page.getByTestId('my-agent-needs-ann-alpha')).toHaveCount(0);
    await expect(page.getByTestId('my-agent-runs-ann-alpha')).toHaveCount(0);
    await expect(page.getByTestId('my-agent-last-ann-alpha')).toHaveText('');
    expect(await page.getByTestId('my-agents').locator('.agent').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).toStrictEqual(['my-agent-ann-kj', 'my-agent-ann-alpha']);
    // One line at a desk.
    const heights = await page.getByTestId('my-agents').locator('.agent').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(Math.max(...heights)).toBeLessThan(70);

    // Its page says it the board's way: its state alone, what it needs of her as a row of its own, and whether it is signed in here.
    await page.getByTestId('my-agent-open-ann-kj').click();
    await expect(page.getByTestId('agent-state')).toHaveText('Working');
    await expect(page.getByTestId('agent-needs')).toHaveText('Waiting on you: May I run the tests? · 2 for you · 1 past the reply cap');
    await expect(page.getByTestId('agent-here')).toHaveText('Not signed in');
    await expect(page.getByTestId('agent-runs-unsaid')).toHaveCount(0);
  } finally {
    await ann.setAgentProfile('kj', '');
    await ann.removeProfile(profile);
  }
});

test('an agent of hers, on its page: what it started with as a short list, its profile chosen from the select, what notifies her of it, its conversations, opened for her to read, the start command with the agent fixed, and Remove, asked first, which leads to Agents without it', async ({ page, browser }) => {
  // Long, and one test: konnect lets a person make three agents in ten minutes, and the suite's other files make the rest.
  test.setTimeout(120_000);
  const [ann, bo] = await Promise.all([as('ann'), as('bo')]);
  const profile = `page-${RUN}`;
  const label = `scout-${RUN}`;
  const actor = `ann-${label}`;
  await ann.setProfile(profile, { purpose: 'For the agent\'s page' });
  await ann.setProfile(profile, { instructions: 'Moved on since it started.' }, 1);
  try {
    // A new agent of hers, signed in, says what it started with: the profile's first version.
    const agent = await teamClient(MCP_FROM_NODE, fixedToken(await newAgent(browser, label)));
    await call(agent, 'konjir_say_state', { state: 'idle', runs: { profile, profile_version: 1, harness: 'codex', harness_version: '0.179.0', level: 'edits', machine: 'build-box', konnect: '0.13.0' } });

    // The board has it, running, with what it said.
    await signIn(page, '/hub/agents');
    await expect(page.getByTestId(`my-agent-state-${actor}`)).toHaveText('Idle');
    await expect(page.getByTestId(`my-agent-runs-${actor}`)).toHaveText(`Codex · build-box · edits · ${profile}`);

    // Its page: the facts, its profile marked as having moved on.
    await page.getByTestId(`my-agent-open-${actor}`).click();
    await expect(page).toHaveURL(`${KONNECT}/hub/agent/${actor}`);
    await expect(page.getByTestId('agent-owner')).toHaveText('Your agent in hub');
    // It needs nothing of her, so the list has no row for that; it is signed in here, as its own token says.
    await expect(page.getByTestId('agent-facts').locator('dt')).toHaveText(['State', 'Runs in', 'Started with']);
    for (const [fact, said] of [['agent-state', 'Idle'], ['agent-here', 'Signed in here'], ['agent-harness', 'Codex 0.179.0'], ['agent-machine', 'build-box'], ['agent-konnect', '0.13.0'], ['agent-runs-profile', `Profile ${profile}, version 1`], ['agent-level', 'Edits']] as const) {
      await expect(page.getByTestId('agent-facts').getByTestId(fact)).toHaveText(said);
    }
    await expect(page.getByTestId('agent-facts').locator('dd').nth(1)).toContainText('Codex 0.179.0 on build-box');
    await expect(page.getByTestId('agent-facts').locator('dd').nth(2)).toContainText('(version 2 now)');
    await expect(page.getByTestId('agent-needs')).toHaveCount(0);
    await expect(page.getByTestId('agent-behind')).toContainText(`Profile ${profile} is at version 2 now`);
    await expect(page.getByTestId('agent-runs-unsaid')).toHaveCount(0);
    // Its owner isn't told who owns it, and nothing is open that wasn't asked for.
    for (const gone of ['owner-tools', 'agent-owner-row', 'run-command']) await expect(page.getByTestId('agent').getByTestId(gone)).toHaveCount(0);
    // Its own settings are under its own scope, and are the profile alone; what it shares with other agents is apart, each tagged with its scope, widest first.
    await expect(page.getByTestId('agent-scope')).toHaveText(`This agent@ann/${label} alone`);
    await expect(page.getByTestId('agent-own').locator('select')).toHaveCount(2);
    await expect(page.getByTestId('agent-inherits').locator('a.k-row')).toHaveText([/^Teamhub's guidance/, /^YouYour instructions/, /^YouYour memory/]);
    for (const [row, href] of [['agent-follows-guidance', '/hub/guidance'], ['agent-follows-instructions', '/hub/instructions'], ['agent-follows-memory', '/hub/memory']] as const) await expect(page.getByTestId(row)).toHaveAttribute('href', href);

    // Its profile: none kept yet; one chosen from the select is kept, and read again.
    const select = page.getByTestId('agent-profile');
    await expect(select).toHaveValue('');
    // What a profile is, which the select is described by; under it, what the choice gives, None's too, by when it reaches a running agent.
    await expect(select).toHaveAccessibleDescription(/reusable setup.*doesn't restart it/s);
    await expect(page.getByTestId('agent-profile-gives')).toContainText('With no profile it has your own instructions and memory');
    await expect(page.getByTestId('agent-profile-start').locator('li')).toHaveText(['Takes work from: Only me', 'Permissions: Ask', 'Woken by: Mentions, direct messages']);
    await expect(page.getByTestId('agent-profile-open')).toHaveCount(0);
    await select.selectOption(profile);
    await expect(page.getByTestId('agent-profile-changed')).toHaveText(`Saved: ${profile}. ${label} is running: it gets the instructions, memory and schedules shortly, or when its current turn ends. Restart it to apply the rest.`);
    expect((await ann.myAgents()).agents.find((a) => a.agent === actor)?.profile).toBe(profile);
    await expect(page.getByTestId('agent-profile-gives')).toContainText('Without a restart it gets the profile\'s instructions, memory and schedules.');
    await expect(page.getByTestId('agent-profile-gives')).toContainText('After a restart it gets the rest:');
    // The profile joins what it follows, last, as the narrowest of them.
    await expect(page.getByTestId('agent-profile-open')).toHaveAttribute('href', `/hub/profiles/${profile}`);
    await expect(page.getByTestId('agent-inherits').locator('a.k-row').last()).toContainText(`Profile ${profile}`);
    await page.reload();
    await expect(page.getByTestId('agent-profile')).toHaveValue(profile);
    // A choice konnect refuses (here, of a profile she hasn't: the call is made to name one) is said under the select, which goes back to what is kept.
    const refused = async (route: Route) => {
      if (route.request().headers()['mcp-name'] !== 'konjir_set_agent_profile') return route.fallback();
      const asked = route.request().postDataJSON() as { params: { arguments: { profile: string } } };
      asked.params.arguments.profile = `gone-${RUN}`;
      await route.continue({ postData: JSON.stringify(asked) });
    };
    await page.route(`${KONNECT}/mcp`, refused);
    await select.selectOption('');
    await expect(page.locator('section', { has: select }).getByTestId('agent-profile-problem')).toContainText(`Ann has no profile gone-${RUN}`);
    await expect(select).toHaveValue(profile);
    await expect(page.getByTestId('agent-problem')).toHaveCount(0);
    await page.unroute(`${KONNECT}/mcp`, refused);

    // What notifies her of it, its own too: when it is stuck until she chooses; chosen, it is kept, and Notifications says the same and leads back here.
    const notify = page.getByTestId('agent-notify');
    await expect(notify).toHaveValue('stuck');
    await expect(notify.locator('option')).toHaveText(['When it is stuck', 'Every message to it', 'Never']);
    await expect(notify).toHaveAccessibleDescription(/when it waits on you/);
    await notify.selectOption('all');
    await expect(page.getByTestId('agent-notify-saved')).toContainText('Saved, wherever you use konnect.');
    await expect(notify).toHaveAccessibleDescription(/each direct message to it and each mention of it/);
    await page.goto(`${KONNECT}/hub/notifications`);
    await expect(page.getByTestId(`notify-agent-${actor}`)).toHaveText(`@ann/${label}Every message to it`);
    await expect(page.getByTestId('notify-agent-ann-kj')).toHaveText('@ann/kjWhen it is stuck');
    await page.getByTestId(`notify-agent-${actor}`).click();
    await expect(page).toHaveURL(`${KONNECT}/hub/agent/${actor}`);
    await expect(notify).toHaveValue('all');
    await notify.selectOption('stuck');
    await expect(page.getByTestId('agent-notify-saved')).toContainText('Saved');

    // Its conversations: her own with it first, which is hers to write in; it has none yet.
    const scout = konnectApi(agent);
    await bo.sendMessage(actor, `Can you look at the report ${RUN}?`);
    const answered = (await scout.sendMessage('bo', 'Yes: it is two pages. The second has the table.')).sent;
    await bo.sendMessage(actor, 'Thanks. Which table?');
    const unread = async () => (await ann.agentConversations(label)).conversations.find((c) => c.with === 'bo')?.unread;
    const before = await unread();
    expect(before).toBeGreaterThan(0);
    const rows = page.getByTestId('agent-conversations').locator('a.convo');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute('data-testid', 'agent-conversation-own');
    await expect(rows.first()).toHaveAttribute('href', `/hub/c/dm/${actor}`);
    await expect(rows.first()).toContainText('Nothing yet');
    // Then its conversation with Bo, kept live: who it is with, the newest words, and how much of it the agent hasn't read, said as the agent's.
    const row = page.getByTestId('agent-conversation-bo');
    await expect(row).toHaveAttribute('href', `/hub/agent/${actor}/with/bo`);
    await expect(row).toContainText('Thanks. Which table?');
    await expect(page.getByTestId('agent-conversation-unread-bo')).toHaveText(`${before} unread by ${label}`);
    await expect(page.getByTestId('agent-conversations-none')).toHaveCount(0);
    await scout.sendMessage('bo', `The one on page two ${RUN}.`);
    await expect(row).toContainText(`${label}: The one on page two ${RUN}.`);

    // Opened, it is read and not written in: the strip says whose it is, and the foot leads to the two conversations that are hers.
    await row.click();
    await expect(page).toHaveURL(`${KONNECT}/hub/agent/${actor}/with/bo`);
    await expect(page.getByTestId('agent-conversation-said')).toHaveText(`Read-only. @ann/${label}'s conversation with bo, as @ann/${label} has it. Reading it marks nothing read and wakes no one.`);
    const reading = page.getByTestId('agent-conversation');
    await expect(reading).toContainText(`Can you look at the report ${RUN}?`);
    await expect(reading).toContainText('Yes: it is two pages. The second has the table.');
    await expect(page.getByTestId('composer')).toHaveCount(0);
    await expect(page.getByTestId('tell-agent')).toHaveAttribute('href', `/hub/c/dm/${actor}`);
    await expect(page.getByTestId('message-other')).toHaveAttribute('href', '/hub/c/dm/bo');
    // Reading it marked nothing read for the agent.
    expect(await unread()).toBe(before);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(`${KONNECT}/hub/agent/${actor}`);
    // The address older links and pushes carry leads to the same screen, at the message.
    await page.goto(`${KONNECT}/hub/c/dm/bo?as=${actor}&message=${answered.id}`);
    await expect(page).toHaveURL(`${KONNECT}/hub/agent/${actor}/with/bo?message=${answered.id}`);
    await expect(page.getByTestId('agent-conversation-said')).toBeVisible();
    await expect(page.getByTestId('missing')).toHaveCount(0);
    // Her own conversation with it is the conversation's own screen.
    await page.goto(`${KONNECT}/hub/agent/${actor}/with/ann`);
    await expect(page).toHaveURL(`${KONNECT}/hub/c/dm/${actor}`);
    await page.goto(`${KONNECT}/hub/agent/${actor}`);

    // Message is under its name; the last card has Remove alone, with no conversation of hers with it to clear.
    await expect(page.getByTestId('agent-actions').locator('[data-testid]')).toHaveCount(1);
    await expect(page.getByTestId('message-agent')).toHaveAttribute('href', `/hub/c/dm/${actor}`);
    // Running, though idle, it has no start command: there is nothing to start. Once it stops, the command is beside Message, the agent fixed.
    await expect(page.getByTestId('agent-state')).toHaveText('Idle');
    await expect(page.getByTestId('start-agent')).toHaveCount(0);
    // Saying a state signals nothing, so the page is read again: her agents' answer says it has stopped, whatever the members' still says.
    await call(agent, 'konjir_say_state', { state: 'gone' });
    await page.reload();
    await expect(page.getByTestId('agent-state')).toHaveText('Not running');
    await page.getByTestId('start-agent').click();
    await expect(page.getByTestId('run-command')).toContainText(`Command to start ${label}`);
    await expect(page.getByTestId('run-agent')).toHaveCount(0);
    await expect(page.getByTestId('run-command-line')).toHaveText(new RegExp(`^konnect agent run --profile ${profile} (--team hub )?${label} claude$`));
    // A selection of the command dragged out past the dialog and let go outside it closes nothing; a click outside does.
    const line = (await page.getByTestId('run-command-line').boundingBox())!;
    await page.mouse.move(line.x + 4, line.y + line.height / 2);
    await page.mouse.down();
    await page.mouse.move(4, 4, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByTestId('run-command')).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(page.getByTestId('run-command')).toHaveCount(0);
    await page.getByTestId('start-agent').click();
    await expect(page.getByTestId('run-command')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('run-command')).toHaveCount(0);

    // Remove asks first, in People's words; Cancel leaves it.
    await page.getByTestId('remove-agent').click();
    await expect(page.getByTestId('ask')).toContainText(`Remove @ann/${label} from hub?`);
    await expect(page.getByTestId('ask')).toContainText('The agent is removed from the team, and its sign-ins here end.');
    // Cancel is at the right of the action, and has the focus, so Enter alone never confirms.
    await expect(page.getByTestId('ask-cancel')).toBeFocused();
    await expect(page.getByTestId('ask').getByRole('button').last()).toHaveText('Cancel');
    // The secondary button's leaf is the primary's turned 180 degrees.
    const corners = (id: string) => page.getByTestId(id).evaluate((e) => { const c = getComputedStyle(e); return [c.borderTopLeftRadius, c.borderTopRightRadius, c.borderBottomRightRadius, c.borderBottomLeftRadius]; });
    const [tl, tr, br, bl] = await corners('ask-yes');
    expect(await corners('ask-cancel')).toStrictEqual([br, bl, tl, tr]);
    await page.getByTestId('ask-cancel').click();
    await expect(page).toHaveURL(`${KONNECT}/hub/agent/${actor}`);
    await page.getByTestId('remove-agent').click();
    await page.getByTestId('ask-yes').click();
    await expect(page).toHaveURL(`${KONNECT}/hub/agents`);
    await expect(page.getByTestId('my-agent-ann-kj')).toBeVisible();
    await expect(page.getByTestId(`my-agent-${actor}`)).toHaveCount(0);
    expect((await ann.members()).members.map((m) => m.actor)).not.toContain(actor);
  } finally {
    // Whatever happened above, the suite's other files find Ann with the one agent the seed gave her.
    await ann.removeAgent(actor).catch(() => undefined);
    await ann.removeProfile(profile);
  }
});

test('another\'s agent\'s conversations are not hers to read, and nothing of them is asked for', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/mcp') && r.method() === 'POST') asked.push(r.headers()['mcp-name'] ?? '?'); });
  await signIn(page, '/hub/agent/bo-builder/with/bo');
  await expect(page.getByTestId('agent-conversation-not-yours')).toContainText('@bo/builder isn\'t your agent');
  await expect(page.getByTestId('agent-conversation-said')).toHaveCount(0);
  expect(asked).not.toContain('konjir_list_agent_messages');
  // Its page has none of an owner's parts either.
  await page.goto(`${KONNECT}/hub/agent/bo-builder`);
  await expect(page.getByTestId('agent-owner')).toHaveText('bo\'s agent');
  for (const hers of ['agent-conversations', 'agent-own', 'agent-inherits', 'agent-actions']) await expect(page.getByTestId(hers)).toHaveCount(0);
});

test('with no agent of hers in the team, Agents says so, and Get start command makes the command that starts one, and copies it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: KONNECT });
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/mcp') && r.method() === 'POST') asked.push(r.headers()['mcp-name'] ?? r.headers()['mcp-method'] ?? '?'); });
  await signIn(page, '/ops/agents');
  // No board to show: Start an agent is first, and says so.
  await expect(page.getByTestId('agents-start').getByTestId('no-agents')).toHaveText('You have no agents in ops yet.');
  await expect(page.getByTestId('agents').locator('section').first()).toHaveAttribute('data-testid', 'agents-start');
  await expect(page.getByTestId('agents-start').getByTestId('start-agent')).toHaveClass(/\bfill\b/);
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
  await expect(page.getByTestId('run-command')).toHaveCount(0);
  expect(asked).toContain('konjir_list_my_agents_status');
  // With no agent, one agent's own setting has no page to be on yet.
  await expect(page.getByTestId('agent-own-said')).toContainText('once you have one');

  // A popover at a desk, under its button; Escape closes it.
  await page.getByTestId('start-agent').click();
  const dialog = page.getByTestId('run-command');
  await expect(page.getByTestId('run-command-how')).toContainText("This doesn't start the agent.");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('run-command-done')).toBeHidden();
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
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
