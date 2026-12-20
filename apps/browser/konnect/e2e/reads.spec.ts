/**
 * What a message costs an open tab (docs/plans/konnect-streamline.md, 1.1, 1.4 and 1.9's budgets),
 * against the local server (apps/server/scripts/konnect-local.ts, which counts the statements it
 * runs at /__test/statements): a message from someone else shows in the open conversation for at
 * most seven requests of konnect's own lists (and the pins strip's, a module's, once a wave) and 60
 * statements in all; a burst of an agent's messages shows whole, read once; a
 * message between two agents asks nothing of their owner's tab unless it shows her agents, and then
 * one request; and marking read clears the counts at once. Each in a channel of its own, so nothing
 * an earlier file left in #general (an agent mentioned, a pin) is asked about.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

const as = async (who: string) => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens[who]!)));
const reviewer = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken((seeded() as ReturnType<typeof seeded> & { agents: Record<string, string> }).agents['bo-reviewer']!)));
/** This run's mark, in the names the tests make, so a test run again finds its own. */
const RUN = Math.random().toString(36).slice(2, 7);
const DESK = { width: 1280, height: 820 };
/** How long nothing is asked before a tab counts as settled. */
const QUIET_MS = 1_500;

const statements = async () => ((await (await fetch(`${KONNECT}/__test/statements`)).json()) as { statements: number }).statements;

/** The requests a page makes to /mcp, by tool or method, but its live stream; and a wait for them to stop. */
function requests(page: Page) {
  const made: string[] = [];
  let open = 0;
  let last = Date.now();
  page.on('request', (r) => {
    if (!r.url().endsWith('/mcp') || r.method() !== 'POST') return;
    const method = r.headers()['mcp-method'];
    if (method === 'subscriptions/listen') return;
    made.push(r.headers()['mcp-name'] ?? method ?? '?');
    open++;
    last = Date.now();
    const done = () => { open--; last = Date.now(); };
    void r.response().then(async (res) => { await res?.finished(); }).catch(() => undefined).finally(done);
  });
  return {
    made,
    /** Until nothing has been asked or answered for QUIET_MS. */
    async quiet() {
      await expect.poll(() => open === 0 && Date.now() - last >= QUIET_MS, { timeout: 15_000, intervals: [100] }).toBe(true);
    },
    reset() { made.length = 0; },
  };
}

let ann: BrowserContext;
const channel = `reads-${RUN}`;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  await (await as('bo')).makeChannel(channel);
  await (await as('ann')).follow(channel);
  ann = await browser.newContext();
  const first = await ann.newPage();
  await signIn(first, '/hub');
  await first.close();
});
test.afterAll(async () => { await ann.close(); });
const opened: Page[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((p) => p.close())); });

/** Ann's tab at a desk on `path`, its first reads done and nothing asked for a while. */
async function open(path: string) {
  const page = await ann.newPage();
  opened.push(page);
  await page.setViewportSize(DESK);
  const asked = requests(page);
  await page.goto(`${KONNECT}${path}`);
  await expect(page.getByTestId('shell')).toHaveAttribute('data-live', 'true');
  await asked.quiet();
  asked.reset();
  return { page, asked };
}

test('a message from someone else shows in the open conversation, for at most seven requests (and the pins strip\'s two) and 60 statements', async () => {
  await (await as('bo')).sendChannelMessage(channel, `before ${RUN}`);
  const { page, asked } = await open(`/hub/c/channel/${channel}`);
  await expect(page.getByTestId('message').filter({ hasText: `before ${RUN}` })).toBeVisible();
  const cy = await as('cy');
  const before = await statements();
  const sent = await cy.sendChannelMessage(channel, `hello ${RUN}`);
  // The send's own statements aren't the tab's: counted from its answer, in the 250 ms the tab waits.
  const from = await statements();
  await expect(page.getByTestId('message').filter({ hasText: `hello ${RUN}` })).toBeVisible();
  await asked.quiet();
  // konnect's own reads, and the pins module's list, which the conversation shows and each update
  // re-reads (a pin signals as a message does): one a wave, the update's and the mark's.
  const pins = asked.made.filter((n) => n === 'konjir_list_pins').length;
  const cost = { requests: asked.made.length - pins, pins, statements: await statements() - from };
  test.info().annotations.push({ type: 'cost', description: `${JSON.stringify(cost)}, the send ${from - before} statements: ${asked.made.join(', ')}` });
  expect(sent.sent.id).toBeTruthy();
  expect(cost.requests, asked.made.join(', ')).toBeLessThanOrEqual(7);
  expect(cost.pins, asked.made.join(', ')).toBeLessThanOrEqual(2);
  expect(cost.statements).toBeLessThanOrEqual(60);
  // What came was put in the page held: the conversation wasn't read again from its newest page.
  expect(asked.made.filter((n) => n === 'konjir_list_channel_messages')).toHaveLength(2);
});

test('a burst of ten messages from an agent shows whole, in order, with one re-read of the lists for it', async () => {
  const { page, asked } = await open(`/hub/c/channel/${channel}`);
  const k = await reviewer();
  const ids: string[] = [];
  for (let i = 1; i <= 10; i++) ids.push((await k.sendChannelMessage(channel, `burst ${i} ${RUN}`)).sent.id);
  const burst = page.getByTestId('message').filter({ hasText: new RegExp(`burst \\d+ ${RUN}`) });
  await expect(burst).toHaveCount(10);
  expect(await burst.allInnerTexts()).toStrictEqual(Array.from({ length: 10 }, (_, i) => expect.stringContaining(`burst ${i + 1} ${RUN}`)));
  await asked.quiet();
  // One re-read for the burst, and one for konnect's signal of the tab's own mark.
  expect(asked.made.filter((n) => n === 'konjir_list_channels'), asked.made.join(', ')).toHaveLength(2);
  expect(asked.made.filter((n) => n === 'konjir_mark_channel_read')).toHaveLength(1);
});

test('a message between Ann\'s agent and Bo\'s asks nothing of her tab on a channel; on Agents, one request, with the new message', async () => {
  const k = await reviewer();
  const { page, asked } = await open(`/hub/c/channel/${channel}`);
  await k.sendMessage('ann-kj', `agents talking ${RUN}`);
  await page.waitForTimeout(QUIET_MS * 2);
  await asked.quiet();
  expect(asked.made).toStrictEqual([]);

  await page.goto(`${KONNECT}/hub/agents`);
  await expect(page.getByTestId('my-agent-ann-kj')).toBeVisible();
  await asked.quiet();
  asked.reset();
  const status = page.waitForResponse((r) => r.url().endsWith('/mcp') && r.request().headers()['mcp-name'] === 'konjir_list_my_agents_status');
  const { sent } = await k.sendMessage('ann-kj', `agents still talking ${RUN}`);
  const body = await (await status).text();
  const answer = JSON.parse(body.startsWith('{') ? body : /^data: (.*)$/m.exec(body)![1]!) as { result: { structuredContent: { agents: { agent: string; last: { at: string; summary: string } | null }[] } } };
  const last = answer.result.structuredContent.agents.find((a) => a.agent === 'ann-kj')?.last;
  expect([last?.at, last?.summary]).toStrictEqual([sent.sent_at, expect.stringContaining(`agents still talking ${RUN}`)]);
  await asked.quiet();
  expect(asked.made).toStrictEqual(['konjir_list_my_agents_status']);
});

test('marking read clears the conversation\'s count in the sidebar at once, before konnect is asked for the lists again', async () => {
  const { page } = await open('/hub/agents');
  const side = page.getByTestId('sidebar');
  await side.getByTestId('nav-tab-channels').click();
  const row = side.getByTestId(`channel-row-${channel}`);
  await expect(row).toBeVisible();
  await (await as('cy')).sendChannelMessage(channel, `unread ${RUN}`);
  await expect(row).toHaveAttribute('aria-label', /1 unread/);
  // The lists answer slowly from here on: what clears the count is the mark's answer alone.
  await page.route(`${KONNECT}/mcp`, async (route) => {
    const name = route.request().headers()['mcp-name'];
    if (name === 'konjir_list_channels' || name === 'konjir_list_my_teams') await new Promise((r) => setTimeout(r, 8_000));
    await route.fallback();
  });
  await row.click();
  await expect(page.getByTestId('message').filter({ hasText: `unread ${RUN}` })).toBeVisible();
  await expect(row).not.toHaveAttribute('aria-label', /unread/, { timeout: 4_000 });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
