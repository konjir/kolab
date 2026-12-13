// Searching messages (migration 0064; docs/plans/konnect-links-search-layers.md, "Search"): a member
// finds, by their words, the messages they can already read in their team, and nothing else: every
// channel's, their own direct messages, and, for a person, their own agents' direct messages. A
// query is a web search's, with its last word a prefix too; results come newest first, paged, each
// with where it was said and an excerpt with its words marked. And a list opens a conversation at
// a message (around), paging both ways from it.
import { expect, test } from '@jest/globals';
import { MAX_SEARCH_QUERY, MAX_SEARCHES_PER_MINUTE, SEARCH_EXCERPT_CHARS, SEARCH_PAGE_DEFAULT, SEARCH_PAGE_MAX, SEARCH_SPLIT_ACTORS, type SearchResult } from '@konjir/types';
import { openKonnect, rejection } from '@konjir/engine/testing';
import { searchSql } from '@konjir/engine';

/**
 * Ann owns hub; Bo and Cy write there; Ann has an agent there, ann-claude, and Bo one, bo-claude.
 * Sam reads hub, which is public, and holds nothing.
 */
async function hub() {
  const k = await openKonnect();
  for (const id of ['ann', 'bo', 'cy', 'sam']) await k.addActor(id);
  for (const [id, owner] of [['ann-claude', 'ann'], ['bo-claude', 'bo']]) await k.addActor(id, { owner });
  await k.createTeam('hub', { owner: 'ann', visibility: 'public' });
  for (const id of ['bo', 'cy', 'ann-claude', 'bo-claude']) await k.grant('hub', id, 'write');
  return {
    konnect: k,
    ann: await k.openSession('ann', 'product', { team: 'hub' }),
    bo: await k.openSession('bo', 'engineer', { team: 'hub' }),
    cy: await k.openSession('cy', 'engineer', { team: 'hub' }),
    sam: await k.openSession('sam', 'product', { team: 'hub' }),
    claude: await k.openSession('ann-claude', 'engineer', { team: 'hub' }),
    boAgent: await k.openSession('bo-claude', 'engineer', { team: 'hub' }),
  };
}

/** What a search found, as `<where> <words>`: `#channel`, `@member`, or `@member as agent`. */
const found = (items: SearchResult[]) => items.map((r) => `${r.conversation.kind === 'channel' ? '#' : '@'}${r.conversation.name}${r.conversation.kind === 'dm' && r.conversation.as ? ` as ${r.conversation.as}` : ''} ${r.message}`);

test('a member finds every channel\'s messages, their own direct messages and, a person, their own agents\'; never another pair\'s, nor another owner\'s agent\'s', async () => {
  const { konnect, ann, bo, cy, claude, boAgent } = await hub();
  await konnect.makeChannel(bo, 'deploys');
  await konnect.sendChannelMessage(ann, 'general', 'The deploy is at noon');
  await konnect.sendChannelMessage(bo, 'deploys', 'deploy failed again');
  await konnect.sendMessage(ann, 'bo', 'Can you look at the deploy?');
  await konnect.sendMessage(bo, 'cy', 'deploy secrets between us');
  await konnect.sendMessage(claude, 'bo', 'I can deploy after lunch');
  await konnect.sendMessage(boAgent, 'cy', 'deploy notes for Cy');
  await konnect.sendMessage(ann, 'ann-claude', 'deploy it yourself');
  await konnect.sendChannelMessage(cy, 'general', 'Nothing to see here');

  // Ann: both channels, her own, and her agent's with Bo, as its owner; not Bo's with Cy, nor Bo's agent's.
  const a = await konnect.searchMessages(ann, { query: 'deploy' });
  expect(found(a.items)).toStrictEqual([
    '@ann-claude deploy it yourself',
    '@bo as ann-claude I can deploy after lunch',
    '@bo Can you look at the deploy?',
    '#deploys deploy failed again',
    '#general The deploy is at noon',
  ]);
  expect(a).toMatchObject({ query: 'deploy', next: null });
  // Each is the message as its list gives it, with where it was said and its excerpt.
  const [own, , withBo, inChannel] = a.items;
  expect(withBo).toStrictEqual({
    ...(await konnect.messagesPage(ann, { with: 'bo' })).items[0], conversation: { kind: 'dm', name: 'bo' }, excerpt: 'Can you look at the deploy?', marks: [[20, 26]],
  });
  expect(own).toMatchObject({ from: 'ann', to: 'ann-claude', conversation: { kind: 'dm', name: 'ann-claude' } });
  expect(inChannel).toStrictEqual({
    ...(await konnect.channelMessagesPage(ann, 'deploys')).items[0], conversation: { kind: 'channel', name: 'deploys' }, excerpt: 'deploy failed again', marks: [[0, 6]],
  });
  // Bo: the channels, his own with Ann, Cy and Ann's agent, and his agent's with Cy; never Ann's with her agent.
  expect(found((await konnect.searchMessages(bo, { query: 'deploy' })).items)).toStrictEqual([
    '@cy as bo-claude deploy notes for Cy',
    '@ann-claude I can deploy after lunch',
    '@cy deploy secrets between us',
    '@ann Can you look at the deploy?',
    '#deploys deploy failed again',
    '#general The deploy is at noon',
  ]);
  // An agent: the channels and its own, never its owner's other conversations, nor any other agent's.
  expect(found((await konnect.searchMessages(claude, { query: 'deploy' })).items)).toStrictEqual([
    '@ann deploy it yourself',
    '@bo I can deploy after lunch',
    '#deploys deploy failed again',
    '#general The deploy is at noon',
  ]);
  // Cy, with no agent: the channels and his own.
  expect(found((await konnect.searchMessages(cy, { query: 'deploy' })).items)).toStrictEqual([
    '@bo-claude deploy notes for Cy',
    '@bo deploy secrets between us',
    '#deploys deploy failed again',
    '#general The deploy is at noon',
  ]);

  // An agent no longer a member is no longer read by its owner, as agentMessagesPage reads it.
  await konnect.revoke('hub', 'ann-claude');
  expect(found((await konnect.searchMessages(ann, { query: 'lunch' })).items)).toStrictEqual([]);
});

test('a reader of a public team, who holds nothing there, is refused, as channels refuse them; so is another team\'s channel', async () => {
  const { konnect, ann, cy, sam } = await hub();
  await konnect.sendChannelMessage(ann, 'general', 'The deploy is at noon');
  expect(await rejection(konnect.searchMessages(sam, { query: 'deploy' }))).toMatch(/AccessError: sam is not a member of kolab hub: its channels are for those who hold access there/);
  // Another team's messages, Ann's own direct messages there among them.
  await konnect.createTeam('elsewhere', { owner: 'cy' });
  await konnect.grant('elsewhere', 'ann', 'write');
  await konnect.endSession(cy);
  const there = await konnect.openSession('cy', 'product', { team: 'elsewhere' });
  await konnect.makeChannel(there, 'secret');
  await konnect.sendChannelMessage(there, 'secret', 'deploy keys');
  await konnect.sendMessage(there, 'ann', 'deploy keys for you');
  expect(found((await konnect.searchMessages(ann, { query: 'deploy' })).items)).toStrictEqual(['#general The deploy is at noon']);
  expect(await rejection(konnect.searchMessages(ann, { query: 'deploy', in: '#secret' }))).toMatch(/LimitError: team hub has no channel #secret/);
});

test('in narrows a search to one channel, or to the caller\'s own conversation with one member', async () => {
  const { konnect, ann, bo, claude } = await hub();
  await konnect.makeChannel(bo, 'deploys');
  await konnect.sendChannelMessage(ann, 'general', 'deploy at noon');
  await konnect.sendChannelMessage(bo, 'deploys', 'deploy failed');
  await konnect.sendMessage(ann, 'bo', 'deploy now?');
  await konnect.sendMessage(claude, 'bo', 'deploy later');
  await konnect.sendMessage(ann, 'ann-claude', 'deploy yourself');
  expect(found((await konnect.searchMessages(ann, { query: 'deploy', in: '#deploys' })).items)).toStrictEqual(['#deploys deploy failed']);
  expect(found((await konnect.searchMessages(ann, { query: 'deploy', in: '#general' })).items)).toStrictEqual(['#general deploy at noon']);
  // Her own with Bo, not her agent's with him.
  expect(found((await konnect.searchMessages(ann, { query: 'deploy', in: '@bo' })).items)).toStrictEqual(['@bo deploy now?']);
  for (const agent of ['@ann/claude', '@ann-claude']) expect(found((await konnect.searchMessages(ann, { query: 'deploy', in: agent })).items)).toStrictEqual(['@ann-claude deploy yourself']);
  expect(found((await konnect.searchMessages(ann, { query: 'deploy', in: '@cy' })).items)).toStrictEqual([]);
  expect(await rejection(konnect.searchMessages(ann, { query: 'deploy', in: 'general' }))).toMatch(/LimitError: in is #<channel> or @<member>: "general" is neither/);
  expect(await rejection(konnect.searchMessages(ann, { query: 'deploy', in: '@ann' }))).toMatch(/LimitError: @ann is you/);
  expect(await rejection(konnect.searchMessages(ann, { query: 'deploy', in: '#No Such' }))).toMatch(/LimitError: .* is no channel name/);
});

test('a query is a web search\'s: every word, a phrase, or, -word; its last word, bare, is a prefix too; case is ignored; and an empty one is refused', async () => {
  const { konnect, ann } = await hub();
  for (const text of ['Deployment is green', 'The deploy failed on Tuesday', 'deploy succeeded', 'a café in Paris', 'Tuesday was quiet']) {
    await konnect.sendChannelMessage(ann, 'general', text);
  }
  const words = async (query: string) => (await konnect.searchMessages(ann, { query })).items.map((r) => r.message);
  expect(await words('depl')).toStrictEqual(['deploy succeeded', 'The deploy failed on Tuesday', 'Deployment is green']);
  expect(await words('DEPLOY')).toStrictEqual(['deploy succeeded', 'The deploy failed on Tuesday', 'Deployment is green']);
  expect(await words('deploy tue')).toStrictEqual(['The deploy failed on Tuesday']);
  // A last word of one character is no prefix: it would find nearly every message.
  expect(await words('deploy t')).toStrictEqual([]);
  expect(await words('deploy -failed')).toStrictEqual(['deploy succeeded']);
  // The last word quoted or left out is no prefix.
  expect(await words('"deploy"')).toStrictEqual(['deploy succeeded', 'The deploy failed on Tuesday']);
  expect(await words('deploy -fail')).toStrictEqual(['deploy succeeded', 'The deploy failed on Tuesday']);
  expect(await words('"deploy failed"')).toStrictEqual(['The deploy failed on Tuesday']);
  expect(await words('"failed deploy"')).toStrictEqual([]);
  expect(await words('green or quie')).toStrictEqual(['Tuesday was quiet', 'Deployment is green']);
  expect(await words('caf')).toStrictEqual(['a café in Paris']);
  expect(await words('nothing')).toStrictEqual([]);
  // Words the syntax treats as its own are only words: nothing reaches the query's syntax.
  expect(await words('deploy\') | (\'x')).toStrictEqual([]);
  expect(await words('deploy | nothing')).toStrictEqual([]);
  expect(await words('deploy:* & !x')).toStrictEqual([]);
  for (const query of ['', '   ', '!!!', '" "', '-']) {
    expect([query, await rejection(konnect.searchMessages(ann, { query }))]).toStrictEqual([query, expect.stringMatching(/LimitError: (give query|.* has no words to search for)/)]);
  }
  expect(await rejection(konnect.searchMessages(ann, { query: '-deploy' }))).toMatch(/LimitError: "-deploy" only leaves words out: give a word to find too/);
  expect(await rejection(konnect.searchMessages(ann, { query: '-deploy or green' }))).toMatch(/LimitError: "-deploy or green" leaves a word out as one side of or/);
  // A last word of hyphenated parts is a prefix by its last part; a word left out after a phrase is no prefix.
  await konnect.sendChannelMessage(ann, 'general', 'the roll-back of the e-mail service');
  await konnect.sendChannelMessage(ann, 'general', 'a deploy to bar');
  expect(await words('roll-ba')).toStrictEqual(['the roll-back of the e-mail service']);
  expect(await words('roll-back')).toStrictEqual(['the roll-back of the e-mail service']);
  expect(await words('e-mai')).toStrictEqual(['the roll-back of the e-mail service']);
  expect(await words('"deploy"-ba')).toStrictEqual(['a deploy to bar', 'deploy succeeded', 'The deploy failed on Tuesday']);
  expect(await words('"deploy"-bar')).toStrictEqual(['deploy succeeded', 'The deploy failed on Tuesday']);
  expect(await words('deploy -ba')).toStrictEqual(['a deploy to bar', 'deploy succeeded', 'The deploy failed on Tuesday']);
  // A NUL, which no message holds, is refused as the database would refuse it.
  expect(await rejection(konnect.searchMessages(ann, { query: 'a\u0000b' }))).toMatch(/LimitError: the query holds a NUL character/);
  expect(await rejection(konnect.searchMessages(ann, { query: 'a', in: '@b\u0000' }))).toMatch(/LimitError: in holds a NUL character/);
  expect(await rejection(konnect.searchMessages(ann, { query: 'x'.repeat(MAX_SEARCH_QUERY + 1) }))).toMatch(/LimitError: the query is 201 characters; the limit is 200/);
});

test('an excerpt is a short cut of the message around its words, marked by offsets, with … where it was cut', async () => {
  const { konnect, ann } = await hub();
  const long = `${'Before the change we talked about many other things first. '.repeat(4)}Then the deploy failed and we rolled it back. ${'After that came more talk about other things. '.repeat(4)}`;
  await konnect.sendChannelMessage(ann, 'general', long);
  await konnect.sendChannelMessage(ann, 'general', 'deploy\n\nand  deploy again <b>bold</b> &amp; done');
  const [short, cut] = (await konnect.searchMessages(ann, { query: 'deploy' })).items;
  // White space one space; the message's own markup is only text.
  expect([short.excerpt, short.marks]).toStrictEqual(['deploy and deploy again <b>bold</b> &amp; done', [[0, 6], [11, 17]]]);
  expect(cut.excerpt.startsWith('… ')).toBe(true);
  expect(cut.excerpt.endsWith(' …')).toBe(true);
  expect(cut.excerpt.length).toBeLessThanOrEqual(SEARCH_EXCERPT_CHARS);
  expect(cut.marks.map(([a, b]) => cut.excerpt.slice(a, b))).toStrictEqual(['deploy']);
  // Prefixes are marked whole, as the word they matched.
  const [prefixed] = (await konnect.searchMessages(ann, { query: 'roll' })).items;
  expect(prefixed.marks.map(([a, b]) => prefixed.excerpt.slice(a, b))).toStrictEqual(['rolled']);
  // A word of one long run of characters is cut to fit, and its mark with it.
  await konnect.sendChannelMessage(ann, 'general', `x${'y'.repeat(2000)} end`);
  const [huge] = (await konnect.searchMessages(ann, { query: 'xyy' })).items;
  expect(huge.excerpt.length).toBeLessThanOrEqual(SEARCH_EXCERPT_CHARS);
  expect(huge.excerpt.endsWith(' …')).toBe(true);
  expect(huge.marks).toStrictEqual([[0, huge.excerpt.length - 2]]);
  // A cut longer than the room keeps the part around its first match, never the part before it alone.
  for (const lead of ['\u{1F680}'.repeat(400), '\u2014'.repeat(400), 'word '.repeat(80)]) {
    await konnect.sendChannelMessage(ann, 'general', `${lead} zebra and more after it`);
    const [r] = (await konnect.searchMessages(ann, { query: 'zebra' })).items;
    expect(r.excerpt.length).toBeLessThanOrEqual(SEARCH_EXCERPT_CHARS);
    expect(r.excerpt.startsWith('… ')).toBe(true);
    expect(r.excerpt.endsWith(' zebra and more after it')).toBe(true);
    expect(r.marks.map(([a, b]) => r.excerpt.slice(a, b))).toStrictEqual(['zebra']);
    // Never half a character.
    expect(r.excerpt).not.toMatch(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF]($|[^\uDC00-\uDFFF])/);
  }
});

test('results come newest first, SEARCH_PAGE_DEFAULT a page and SEARCH_PAGE_MAX at most, paged under a cursor bound to the query', async () => {
  const { konnect, ann, bo } = await hub();
  const sent: string[] = [];
  for (let i = 0; i < SEARCH_PAGE_DEFAULT + SEARCH_PAGE_MAX + 5; i++) sent.push((await (i % 2 ? konnect.sendMessage(ann, 'bo', `deploy ${i}`) : konnect.sendChannelMessage(bo, 'general', `deploy ${i}`))).id);
  const newest = [...sent].reverse();
  const first = await konnect.searchMessages(ann, { query: 'deploy' });
  expect(first.items.map((r) => r.id)).toStrictEqual(newest.slice(0, SEARCH_PAGE_DEFAULT));
  const second = await konnect.searchMessages(ann, { query: 'deploy' }, { cursor: first.next, limit: 1000 });
  expect(second.items.map((r) => r.id)).toStrictEqual(newest.slice(SEARCH_PAGE_DEFAULT, SEARCH_PAGE_DEFAULT + SEARCH_PAGE_MAX));
  const third = await konnect.searchMessages(ann, { query: 'deploy' }, { cursor: second.next });
  expect([third.items.map((r) => r.id), third.next]).toStrictEqual([newest.slice(SEARCH_PAGE_DEFAULT + SEARCH_PAGE_MAX), null]);
  // A cursor is the query's own: another query, or another in, refuses it.
  expect(await rejection(konnect.searchMessages(ann, { query: 'deploy 1' }, { cursor: first.next }))).toMatch(/LimitError: invalid cursor/);
  expect(await rejection(konnect.searchMessages(ann, { query: 'deploy', in: '#general' }, { cursor: first.next }))).toMatch(/LimitError: invalid cursor/);
  expect(await rejection(konnect.searchMessages(bo, { query: 'deploy' }, { cursor: first.next }))).toMatch(/LimitError: invalid cursor/);
  for (const limit of [0, -1, 1.5]) expect(await rejection(konnect.searchMessages(ann, { query: 'deploy' }, { limit }))).toMatch(/LimitError: limit is a whole number from 1 to 50/);
  expect((await konnect.searchMessages(ann, { query: 'deploy' }, { limit: 3 })).items).toHaveLength(3);
});

test(`a session searches at most MAX_SEARCHES_PER_MINUTE (${MAX_SEARCHES_PER_MINUTE}) times a minute; another session has its own count, and a refused search counts nothing`, async () => {
  const { konnect, ann, bo } = await hub();
  konnect.searches.perMinute = 3;
  for (let i = 0; i < 3; i++) await konnect.searchMessages(ann, { query: 'deploy' });
  // A query refused before it runs counts nothing, and a search past the limit is refused.
  expect(await rejection(konnect.searchMessages(ann, { query: '   ' }))).toMatch(/give query/);
  expect(await rejection(konnect.searchMessages(ann, { query: 'deploy' }))).toMatch(/LimitError: this session searched 3 times in the last minute; the limit is 3 a minute. Wait \d+ seconds? before searching again/);
  await konnect.searchMessages(bo, { query: 'deploy' });
  // The window passes.
  konnect.searches.windowMs = 1;
  await new Promise((r) => setTimeout(r, 5));
  await konnect.searchMessages(ann, { query: 'deploy' });
});

test('a channel\'s list and a direct conversation\'s open at a message, half before it and half after, and page both ways from there; without around, as before', async () => {
  const { konnect, ann, bo, claude } = await hub();
  const chan: string[] = [];
  const dm: string[] = [];
  for (let i = 0; i < 12; i++) {
    chan.push((await konnect.sendChannelMessage(ann, 'general', `c${i}`)).id);
    dm.push((await (i % 2 ? konnect.sendMessage(bo, 'ann', `d${i}`) : konnect.sendMessage(ann, 'bo', `d${i}`))).id);
  }
  const ids = (items: { id: string }[]) => items.map((m) => m.id);
  const desc = (xs: string[]) => [...xs].reverse();
  // As before: newest first, next alone.
  const plain = await konnect.channelMessagesPage(ann, 'general', { limit: 5 });
  expect(Object.keys(plain).sort()).toStrictEqual(['channel', 'items', 'next']);
  expect(Object.keys(await konnect.messagesPage(ann, { with: 'bo' }, { limit: 5 })).sort()).toStrictEqual(['items', 'next']);

  type Page = { items: { id: string }[]; next: string | null; newer?: string | null };
  const lists: [string, (page: { around?: string; cursor?: string | null; limit?: number }) => Promise<Page>, string[]][] = [
    ['channel', (page) => konnect.channelMessagesPage(ann, 'general', page), chan],
    ['dm', (page) => konnect.messagesPage(ann, { with: 'bo' }, page), dm],
  ];
  for (const [what, list, all] of lists) {
    // Centred: two newer, the message, two older.
    const at = await list({ around: all[6], limit: 5 });
    expect([what, ids(at.items)]).toStrictEqual([what, desc(all.slice(4, 9))]);
    // Older from next, as any page; newer from newer, until there are none.
    const older = await list({ cursor: at.next, limit: 5 });
    expect([what, ids(older.items), older.newer]).toStrictEqual([what, desc(all.slice(0, 4)), undefined]);
    expect(older.next).toBeNull();
    const newer = await list({ cursor: at.newer, limit: 2 });
    expect([what, ids(newer.items)]).toStrictEqual([what, desc(all.slice(9, 11))]);
    expect((await list({ cursor: newer.next, limit: 1 })).items.map((m) => m.id)).toStrictEqual([all[8]]);
    const last = await list({ cursor: newer.newer, limit: 2 });
    expect([what, ids(last.items), last.newer]).toStrictEqual([what, [all[11]], null]);
    // Near an end, the other side fills the page.
    const newest = await list({ around: all[11], limit: 5 });
    expect([what, ids(newest.items), newest.newer]).toStrictEqual([what, desc(all.slice(7, 12)), null]);
    const oldest = await list({ around: all[0], limit: 5 });
    expect([what, ids(oldest.items), oldest.next]).toStrictEqual([what, desc(all.slice(0, 5)), null]);
    expect((await list({ around: all[3] })).items).toHaveLength(12);
    // Only a message of that conversation, and never with a cursor.
    const other = what === 'channel' ? dm[0] : chan[0];
    expect(await rejection(list({ around: other }))).toMatch(/LimitError: around names no message/);
    expect(await rejection(list({ around: 'nothing' }))).toMatch(/LimitError: around names no message/);
    expect(await rejection(list({ around: 'a\u0000' }))).toMatch(/LimitError: around names no message/);
    expect(await rejection(list({ around: all[0], cursor: at.next }))).toMatch(/LimitError: give around or cursor, not both/);
  }
  // A direct conversation's around needs with; another pair's message is none of the caller's.
  expect(await rejection(konnect.messagesPage(ann, {}, { around: dm[0] }))).toMatch(/LimitError: around opens one conversation at a message: give with=<member> too/);
  const theirs = await konnect.sendMessage(claude, 'bo', 'between us');
  expect(await rejection(konnect.messagesPage(ann, { with: 'bo' }, { around: theirs.id }))).toMatch(/LimitError: around names no message between ann and bo/);
  // The owner opens her agent's conversation at its message.
  const r = await konnect.agentMessagesPage(ann, 'claude', 'bo', { around: theirs.id });
  expect([ids(r.items), r.next, r.newer]).toStrictEqual([[theirs.id], null, null]);
});

test('a search reads a bounded number of messages, whether its words are rare or common, exact or a prefix: rare ones from their words\' index, common ones newest first', async () => {
  const { konnect, ann } = await hub();
  await konnect.createTeam('other', { owner: 'bo' });
  // Many messages in two teams, every one with the same few words and a few with a rare one: in this
  // team, in #general and to ann; in the other, as many. Their ids sort before any sent now, as older ones' do.
  const body = `case when g % 5000 = 0 then 'zebra crossing ' || g else 'nothing much ' || g end`;
  await konnect.db.query(`insert into channel_message(id, team_id, channel_id, sent_by, body, agent_run)
    select '00C' || lpad(g::text, 8, '0'), k, 'general:' || k, 'bo', ${body}, 0
      from generate_series(1, 40000) g cross join lateral (select case when g % 2 = 0 then 'hub' else 'other' end as k) z`);
  await konnect.db.query(`insert into message(id, team_id, sent_by, sent_to, body)
    select '00D' || lpad(g::text, 8, '0'), k, 'bo', case when k = 'hub' then 'ann' else 'cy' end, ${body}
      from generate_series(1, 40000) g cross join lateral (select case when g % 2 = 0 then 'hub' else 'other' end as k) z`);
  await konnect.sendChannelMessage(ann, 'general', 'zebras, again');
  await konnect.db.query('analyze channel_message');
  await konnect.db.query('analyze message');
  const cap = 500;
  konnect.searches.scanCap = cap;
  konnect.searches.perMinute = 1000;

  // The rows each table's scans read, from the plan Postgres ran: every row a scan returned or tested and dropped.
  type Plan = { 'Node Type': string; 'Relation Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number; 'Rows Removed by Filter'?: number; 'Rows Removed by Index Recheck'?: number; 'Index Name'?: string; Plans?: Plan[] };
  const run = async (q: string, channel: string | null) => {
    const [{ 'QUERY PLAN': [{ Plan: plan }] }] = (await konnect.db.query<{ 'QUERY PLAN': [{ Plan: Plan }] }>(`explain (analyze, format json) ${searchSql(1)}`,
      ['hub', q, true, channel, ['ann'], null, null, 6, cap + 1, 'ann'])).rows;
    const read: Record<string, number> = {};
    const indexes = new Set<string>();
    const walk = (n: Plan) => {
      if (n['Index Name']) indexes.add(n['Index Name']);
      if (n['Relation Name'] && n['Node Type'] !== 'Bitmap Index Scan') {
        read[n['Relation Name']] = (read[n['Relation Name']] ?? 0) + (n['Actual Rows'] ?? 0) * (n['Actual Loops'] ?? 1) + (n['Rows Removed by Filter'] ?? 0) + (n['Rows Removed by Index Recheck'] ?? 0);
      }
      n.Plans?.forEach(walk);
    };
    walk(plan);
    return { read, indexes: [...indexes].sort() };
  };
  const found = async (query: string, more: { in?: string; cursor?: string | null } = {}) => {
    const r = await konnect.searchMessages(ann, { query, in: more.in }, { limit: 5, cursor: more.cursor ?? undefined });
    return { items: r.items.map((x) => `${x.conversation.kind} ${x.message}`), next: r.next };
  };
  const much = (kind: string, from: number) => [0, 2, 4, 6, 8].map((d) => `${kind} nothing much ${from - d}`);
  const zebras = (kind: string, ...gs: number[]) => gs.map((g) => `${kind} zebra crossing ${g}`);

  for (const [query, q, rare] of [['"much"', `'much'`, false], ['"zebra"', `'zebra'`, true], ['no', `'no':*`, false], ['zeb', `'zeb':*`, true]] as const) {
    for (const channel of [null, 'general:hub']) {
      const { read, indexes } = await run(q, channel);
      // Never more than a few times the cap from a table of 40,000, whichever way it was read.
      expect([query, channel, Object.values(read).every((n) => n <= 3 * cap)]).toStrictEqual([query, channel, true]);
      // Rare words from their words' index; common ones newest first, by the team's or ann's own index, never every team's.
      if (rare) expect([query, channel, indexes.some((i) => i.endsWith('_body_search'))]).toStrictEqual([query, channel, true]);
      else {
        // (In #general, half of both tables, any walk of its ids is as short: which one is Postgres's to choose.)
        if (!channel) expect([query, indexes]).toStrictEqual([query, expect.arrayContaining(['channel_message_team', 'message_by', 'message_to'])]);
        expect([query, channel, indexes.filter((i) => /_pkey$|_team_key$/.test(i))]).toStrictEqual([query, channel, []]);
      }
    }
  }
  // And what they find is this team's alone, ann's to read, newest first, and paged.
  for (const query of ['"much"', 'no']) {
    const first = await found(query);
    expect([query, first.items]).toStrictEqual([query, much('dm', 39998)]);
    expect([query, (await found(query, { cursor: first.next })).items]).toStrictEqual([query, much('dm', 39988)]);
    const chan = await found(query, { in: '#general' });
    expect([query, chan.items]).toStrictEqual([query, much('channel', 39998)]);
    expect([query, (await found(query, { in: '#general', cursor: chan.next })).items]).toStrictEqual([query, much('channel', 39988)]);
  }
  const rare = await found('zeb');
  expect(rare.items).toStrictEqual(['channel zebras, again', ...zebras('dm', 40000, 35000, 30000, 25000)]);
  expect((await found('zeb', { cursor: rare.next })).items).toStrictEqual([...zebras('dm', 20000, 15000, 10000, 5000), ...zebras('channel', 40000)]);
  expect((await found('"zebra"', { in: '#general' })).items).toStrictEqual(zebras('channel', 40000, 35000, 30000, 25000, 20000));
});

test('a person with more agents than SEARCH_SPLIT_ACTORS finds the same: every agent\'s direct messages, once each, newest first, paged, whether its words are read from their index or walked to', async () => {
  const { konnect, ann } = await hub();
  const agents = Array.from({ length: SEARCH_SPLIT_ACTORS + 4 }, (_, i) => `ann-a${String(i + 1).padStart(2, '0')}`);
  for (const id of agents) {
    await konnect.addActor(id, { owner: 'ann' });
    await konnect.grant('hub', id, 'write');
  }
  // Each agent with Bo both ways, with Ann, and with the next agent (one message, two of hers); and some not hers.
  const rows: [string, string, string][] = [];
  agents.forEach((a, i) => {
    rows.push([a, 'bo', `deploy from ${a}`], ['bo', a, `deploy to ${a}`], ['ann', a, `deploy for ${a}`], [a, 'bo', `nothing from ${a}`]);
    if (i + 1 < agents.length) rows.push([a, agents[i + 1], `deploy between ${a}`]);
  });
  rows.push(['bo-claude', 'cy', 'deploy not hers'], ['bo', 'cy', 'deploy not hers either']);
  await konnect.db.query(`insert into message(id, team_id, sent_by, sent_to, body)
    select '00M' || lpad(n::text, 5, '0'), 'hub', r[1], r[2], r[3] from unnest($1::text[]) with ordinality as x(j, n), lateral (select string_to_array(j, '|') as r) y`,
  [rows.map((r) => r.join('|'))]);
  const expected = rows.map((r, n) => ({ r, id: `00M${String(n + 1).padStart(5, '0')}` }))
    .filter(({ r }) => r[2].startsWith('deploy') && !r[2].includes('not hers')).map(({ id }) => id).sort().reverse();
  expect(expected).toHaveLength(agents.length * 4 - 1);
  konnect.searches.perMinute = 1000;
  // Every page read with the cap's either side of the matches, and switching between them page to page.
  for (const caps of [[1000], [3], [1000, 3], [3, 1000]]) {
    const ids: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; ; page++) {
      konnect.searches.scanCap = caps[page % caps.length];
      const r = await konnect.searchMessages(ann, { query: 'deploy' }, { limit: 7, cursor });
      ids.push(...r.items.map((m) => m.id));
      if (!r.next) break;
      cursor = r.next;
    }
    expect([caps, ids]).toStrictEqual([caps, expected]);
  }
  // And in narrows it to her own conversation with one of them, as for anyone.
  konnect.searches.scanCap = 3;
  expect((await konnect.searchMessages(ann, { query: 'deploy', in: `@${agents.at(-1)}` })).items.map((m) => m.message)).toStrictEqual([`deploy for ${agents.at(-1)}`]);
});
