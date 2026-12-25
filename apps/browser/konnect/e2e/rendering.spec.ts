/**
 * How a message is drawn, and what the conversation says of the agents it waits on, against the
 * local server (apps/server/scripts/konnect-local.ts), where Bo's agent bo-reviewer is signed in:
 *
 * - an agent's markdown as agents write it: an underscore inside a word, an address written out,
 *   a line's end, a code block inside a numbered step, code and a link inside bold, a task list,
 *   struck words; nothing of it read as HTML; a code block's Copy and its colors;
 * - a person's message as written, an address in it a link;
 * - a long message folded, with Show more, and whole where the conversation is opened at it;
 * - a reply to an agent's message in a channel mentions it, and the composer says so;
 * - above the composer, the agent a channel's mention or a DM waits on: not running, then working
 *   once it says so, with nothing sent in between.
 */
import { expect, test, type Page } from '@playwright/test';
import { call, konnectApi } from '@konjir/konnect-client';
import { teamClient } from '@konjir/konnect-client/mcp';
import { fixedToken } from '@konjir/konnect-client/testing';
import { KONNECT, MCP_FROM_NODE, seeded, signIn } from './hosts.ts';

/** The tests' own channel, so what they send leaves #general's newest where other tests expect it. */
const CHANNEL = 'rendering';
const ROOM = `/hub/c/channel/${CHANNEL}`;
const RUN = Math.random().toString(36).slice(2, 7);
const reviewerToken = () => (seeded() as ReturnType<typeof seeded> & { agents: Record<string, string> }).agents['bo-reviewer']!;
const reviewerClient = () => teamClient(MCP_FROM_NODE, fixedToken(reviewerToken()));
const reviewer = async () => konnectApi(await reviewerClient());
const bo = async () => konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.bo!)));
const says = async (state: string) => call(await reviewerClient(), 'konjir_say_state', { state });

const row = (page: Page, id: string) => page.getByTestId('message-list').locator(`[data-id="${id}"]`);
async function open(page: Page, path = ROOM) {
  await signIn(page, path);
  await expect(page.getByTestId('message-list')).toHaveAttribute('data-placed', 'true');
}

// Ann follows it, so what is sent there reaches her open page as it is sent.
test.beforeAll(async () => {
  await (await bo()).makeChannel(CHANNEL).catch(() => undefined);
  await (await konnectApi(await teamClient(MCP_FROM_NODE, fixedToken(seeded().tokens.ann!)))).follow(CHANNEL);
});

test('an agent\'s markdown is drawn as agents write it, and none of it as HTML; a code block copies and is colored', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const md = [
    `Call read_channel_messages ${RUN}, then see https://example.com/pr/12.`,
    'It is <b>green</b>',
    '',
    '1. Run:',
    '   ```sh',
    '   npm test # all of it',
    '   ```',
    '2. **Fixed `parse()` in [PR 12](https://example.com/12)**',
    '',
    '- [x] done',
    '- [ ] ~~todo~~',
  ].join('\n');
  const { sent } = await (await reviewer()).sendChannelMessage(CHANNEL, md);
  await open(page);
  const msg = row(page, sent.id);
  await expect(msg).toContainText(`Call read_channel_messages ${RUN}, then see https://example.com/pr/12.`);
  // An underscore inside a word is a letter.
  await expect(msg.locator('em')).toHaveCount(0);
  // The address is a link, without the full stop after it; the tag is words.
  await expect(msg.locator('a[href="https://example.com/pr/12"]')).toHaveText('https://example.com/pr/12');
  await expect(msg.locator('a[href="https://example.com/pr/12"]')).toHaveAttribute('target', '_blank');
  await expect(msg.locator('b')).toHaveCount(0);
  await expect(msg).toContainText('It is <b>green</b>');
  // The line's end breaks the line: the two lines are one paragraph, one above the other.
  await expect(msg.locator('.md > p').first().locator('br')).toHaveCount(1);
  // The code block is inside its step, and the list goes on after it.
  const code = msg.locator('ol > li').first().getByTestId('md-code');
  await expect(code.locator('pre')).toHaveText('npm test # all of it');
  await expect(code).toHaveAttribute('data-language', 'sh');
  await expect(msg.locator('ol > li')).toHaveCount(2);
  await expect(msg.locator('ol > li').nth(1).locator('strong code')).toHaveText('parse()');
  await expect(msg.locator('ol > li').nth(1).locator('strong a[href="https://example.com/12"]')).toHaveText('PR 12');
  // The task list, and struck words.
  await expect(msg.locator('li.task')).toHaveCount(2);
  await expect(msg.locator('li.task input').first()).toBeChecked();
  await expect(msg.locator('li.task input').nth(1)).not.toBeChecked();
  await expect(msg.locator('li.task del')).toHaveText('todo');
  // Its colors come once the library is here, and change none of its words.
  await expect(code).toHaveAttribute('data-colored', 'true');
  await expect(code.locator('.hljs-comment')).toHaveText('# all of it');
  await expect(code.locator('pre')).toHaveText('npm test # all of it');
  await code.getByTestId('copy-code').click();
  await expect(code.getByTestId('copy-code')).toContainText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('npm test # all of it');
});

test('a person\'s message is shown as written, an address in it a link', async ({ page }) => {
  const { sent } = await (await bo()).sendChannelMessage(CHANNEL, `**not bold** ${RUN}: see https://example.com/a_b_c, ok?\nsecond_line_here`);
  await open(page);
  const msg = row(page, sent.id);
  await expect(msg.locator('.body')).toHaveText(`**not bold** ${RUN}: see https://example.com/a_b_c, ok?\nsecond_line_here`);
  await expect(msg.locator('.body a')).toHaveCount(1);
  await expect(msg.locator('.body a')).toHaveAttribute('href', 'https://example.com/a_b_c');
  await expect(msg.locator('.body a')).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(msg.locator('strong, em')).toHaveCount(0);
});

test('a long message is folded, Show more shows it whole, and it is whole where the conversation is opened at it', async ({ page }) => {
  const lines = Array.from({ length: 80 }, (_, i) => `line ${i + 1} of the log ${RUN}`);
  const { sent } = await (await reviewer()).sendChannelMessage(CHANNEL, lines.join('\n'));
  const after = await (await bo()).sendChannelMessage(CHANNEL, `after the log ${RUN}`);
  await open(page);
  const msg = row(page, sent.id);
  const words = msg.getByTestId('long-message');
  await expect(words).toHaveAttribute('data-folded', 'true');
  const folded = (await words.boundingBox())!.height;
  expect(folded).toBeLessThan(600);
  await expect(msg.getByTestId('fold')).toHaveText('Show more');
  // The message after it is on screen: the long one doesn't push the conversation away.
  await expect(row(page, after.sent.id)).toBeInViewport();
  await msg.getByTestId('fold').click();
  await expect(words).toHaveAttribute('data-folded', 'false');
  await expect(msg.getByTestId('fold')).toHaveText('Show less');
  expect((await words.boundingBox())!.height).toBeGreaterThan(folded * 2);
  await expect(msg).toContainText(`line 80 of the log ${RUN}`);
  await msg.getByTestId('fold').click();
  await expect(words).toHaveAttribute('data-folded', 'true');
  // A short message has no fold.
  await expect(row(page, after.sent.id).getByTestId('fold')).toHaveCount(0);

  // Opened at it (a search's hit, a link): whole, since what was looked for may be past the fold.
  await page.goto(`${KONNECT}${ROOM}?message=${sent.id}`);
  await expect(page.getByTestId('message-list')).toHaveAttribute('data-placed', 'true');
  await expect(row(page, sent.id).getByTestId('fold')).toHaveCount(0);
  await expect(row(page, sent.id)).toContainText(`line 80 of the log ${RUN}`);
});

test('a reply to an agent\'s message in a channel mentions it, and the channel says what the agent is doing', async ({ page }) => {
  const api = await reviewer();
  await says('gone');
  const { sent } = await api.sendChannelMessage(CHANNEL, `Shall I merge it? ${RUN}`);
  const fromBo = await (await bo()).sendChannelMessage(CHANNEL, `Bo here ${RUN}`);
  await open(page);
  // Nobody has mentioned the agent since it wrote: nothing is said of it.
  await expect(page.getByTestId('agent-notes')).toHaveCount(0);

  // A reply to a person mentions no one.
  await row(page, fromBo.sent.id).hover();
  await row(page, fromBo.sent.id).getByTestId('reply').click();
  await expect(page.getByTestId('composer')).toBeFocused();
  // Elsewhere, then Reply on the same message again: back to the composer.
  await page.getByTestId('composer').blur();
  await row(page, fromBo.sent.id).getByTestId('reply').click();
  await expect(page.getByTestId('composer')).toBeFocused();
  await expect(page.getByTestId('replying')).toContainText('Replying to bo:');
  await page.getByTestId('replying').getByRole('button', { name: 'Don\'t reply' }).click();

  await row(page, sent.id).hover();
  await row(page, sent.id).getByTestId('reply').click();
  await expect(page.getByTestId('replying')).toContainText('Replying to and mentioning @bo/reviewer:');
  await page.getByTestId('composer').fill(`yes, merge it ${RUN}`);
  await page.getByTestId('send').click();
  await expect(page.getByTestId('message-list')).toContainText(`yes, merge it ${RUN}`);

  // The message konnect kept mentions the agent, though its words name no one: it wakes.
  await expect.poll(async () => {
    const newest = (await api.channelMessages(CHANNEL)).messages.find((m) => m.message === `yes, merge it ${RUN}`);
    return newest && { mentions: newest.mentions, reply_to: newest.reply_to };
  }).toStrictEqual({ mentions: ['bo-reviewer'], reply_to: sent.id });

  // It isn't running, so the mention waits, and the channel says so.
  const note = page.getByTestId('agent-note-bo-reviewer');
  await expect(note).toHaveAttribute('data-what', 'stopped');
  await expect(note).toContainText('@bo/reviewer isn\'t running: the mention waits until it starts');
  // It starts, and says it is working: the channel follows, with no message in between.
  await says('working');
  await expect(note).toHaveAttribute('data-what', 'working', { timeout: 30_000 });
  await expect(note).toContainText('@bo/reviewer is working');
  // It answers: nothing more is awaited of it here.
  await api.sendChannelMessage(CHANNEL, `Merged ${RUN}`);
  await expect(page.getByTestId('agent-notes')).toHaveCount(0);
  await says('gone');
});

test('a DM with an agent says it is working, and that a message waits for one that isn\'t running', async ({ page }) => {
  await says('working');
  await signIn(page, '/hub/c/dm/bo-reviewer');
  const note = page.getByTestId('agent-note-bo-reviewer');
  await expect(note).toHaveAttribute('data-what', 'working');
  await expect(note.getByRole('link', { name: '@bo/reviewer' })).toHaveAttribute('href', '/hub/agent/bo-reviewer');
  await says('gone');
  await page.getByTestId('composer').fill(`are you there ${RUN}`);
  await page.getByTestId('send').click();
  await expect(note).toHaveAttribute('data-what', 'stopped', { timeout: 30_000 });
  await expect(note).toContainText('isn\'t running: your message waits until it starts');
  await (await reviewer()).sendMessage('ann', `here now ${RUN}`);
  await expect(page.getByTestId('agent-notes')).toHaveCount(0);
});
