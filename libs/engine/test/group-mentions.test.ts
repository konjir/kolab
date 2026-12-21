// Group mentions (docs/plans/konnect-group-mentions.md): in a channel message a person sends,
// `@agents` mentions every agent, `@humans` every person, `@mine` their own agents and `@theirs`
// everyone else's, but the sender, however many; in an agent's message and in a DM they are words.
// Stored as any mention is (channel_mention), so answers, wakes, Activity and pushes see them as
// they see a name.
import { expect, test } from '@jest/globals';
import { MAX_MENTIONS, groupMentionOf, groupMentionsIn } from '@konjir/types';
import { openKonnect, rejection } from '@konjir/engine/testing';

/** Ann owns `hub`; Bo and Cy write there; Ann and Bo each have an agent. Everyone has a session. */
async function hub() {
  const k = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'ann-claude', 'bo-claude']) await k.grant('hub', id, 'write');
  const s = {
    ann: await k.openSession('ann', { team: 'hub' }),
    bo: await k.openSession('bo', { team: 'hub' }),
    cy: await k.openSession('cy', { team: 'hub' }),
    annAgent: await k.openSession('ann-claude', { team: 'hub' }),
    boAgent: await k.openSession('bo-claude', { team: 'hub' }),
  };
  await k.unreadChannels(s.annAgent);
  await k.unreadChannels(s.boAgent);
  return { konnect: k, ...s };
}

test('the words: all four groups standing alone, any case; not inside another word or name', () => {
  expect([...groupMentionsIn('@agents look, @Humans too, @MINE and @theirs.')].sort()).toStrictEqual(['agents', 'humans', 'mine', 'theirs']);
  expect([...groupMentionsIn('(@agents), @humans: @mine! @theirs?')].sort()).toStrictEqual(['agents', 'humans', 'mine', 'theirs']);
  for (const not of ['a@agents', '@agents-team', '@agents/x', '@agentsx', 'x.@humans', '@humans.io', '@@humans', 'agents humans', 'a@mine', '@mine-team', '@theirs/x', '@minex']) {
    expect([...groupMentionsIn(not)]).toStrictEqual([]);
  }
  expect([groupMentionOf('@agents'), groupMentionOf(' HUMANS '), groupMentionOf(' @Mine '), groupMentionOf('THEIRS'), groupMentionOf('agent'), groupMentionOf('bo')]).toStrictEqual(['agents', 'humans', 'mine', 'theirs', undefined, undefined]);
});

test('from a person, @agents mentions every agent of the team and @humans every person, but the sender; each wakes or counts as a mention', async () => {
  const { konnect, ann, bo, cy, annAgent, boAgent } = await hub();
  // The sender's own agents are among @agents; only the sender is left out.
  expect((await konnect.sendChannelMessage(ann, 'general', '@agents please look')).mentions).toStrictEqual(['ann-claude', 'bo-claude']);
  expect((await konnect.sendChannelMessage(ann, 'general', 'hello @humans')).mentions).toStrictEqual(['bo', 'cy']);
  expect((await konnect.sendChannelMessage(bo, 'general', '@humans and @agents')).mentions).toStrictEqual(['ann', 'ann-claude', 'bo-claude', 'cy']);
  // With names besides: each once.
  expect((await konnect.sendChannelMessage(cy, 'general', '@humans, @bo especially', { mentions: ['bo', 'ann/claude'] })).mentions).toStrictEqual(['ann', 'ann-claude', 'bo']);
  // Given in mentions rather than words (a client that resolves them itself): the same.
  expect((await konnect.sendChannelMessage(cy, 'general', 'all of you', { mentions: ['@agents'] })).mentions).toStrictEqual(['ann-claude', 'bo-claude']);

  // Each agent has it as a mention that wakes it; each person counts it among their mentions.
  const general = (await konnect.unreadChannels(boAgent))[0];
  expect(general.items.find((m) => m.message === '@agents please look')).toMatchObject({ mentions_you: true, wakes: true });
  expect((await konnect.channelsPage(cy)).items[0]).toMatchObject({ channel: 'general', mentions: 2 });
  expect((await konnect.activityPage(cy)).rows.filter((r) => r.kind === 'mention').map((r) => r.message.message)).toStrictEqual(['@humans and @agents', 'hello @humans']);
  expect((await konnect.channelsPage(annAgent)).items[0]).toMatchObject({ mentions: 4 });
});

test('from a person, @mine is their own agents and @theirs everyone else\'s, from words or mentions; from an agent they are words', async () => {
  const { konnect, ann, bo, annAgent } = await hub();
  expect((await konnect.sendChannelMessage(ann, 'general', '@mine check')).mentions).toStrictEqual(['ann-claude']);
  expect((await konnect.sendChannelMessage(ann, 'general', '@theirs check')).mentions).toStrictEqual(['bo-claude']);
  expect((await konnect.sendChannelMessage(bo, 'general', '@mine check')).mentions).toStrictEqual(['bo-claude']);
  expect((await konnect.sendChannelMessage(bo, 'general', '@theirs check')).mentions).toStrictEqual(['ann-claude']);
  // Given in mentions rather than words, with or without the @.
  expect((await konnect.sendChannelMessage(ann, 'general', 'all of you', { mentions: ['@mine'] })).mentions).toStrictEqual(['ann-claude']);
  expect((await konnect.sendChannelMessage(ann, 'general', 'all of you', { mentions: ['theirs'] })).mentions).toStrictEqual(['bo-claude']);
  // From an agent, neither group nor a member named after one is mentioned.
  expect((await konnect.sendChannelMessage(annAgent, 'general', '@mine @theirs wake up', { mentions: ['mine', '@theirs'] })).mentions).toStrictEqual([]);
});

test('in a channel nobody else follows, @humans reaches every person: each is signalled, and the channel shows its mention', async () => {
  const { konnect, ann, cy } = await hub();
  await konnect.makeChannel(ann, 'deploys');
  const signalled: string[] = [];
  konnect.onEvent((e) => { if ('actor' in e && e.actor) signalled.push(e.actor); });
  await konnect.sendChannelMessage(ann, 'deploys', 'release at five, @humans');
  expect([...new Set(signalled)].sort()).toStrictEqual(['bo', 'cy']);
  expect((await konnect.unreadChannels(cy)).map((c) => [c.channel, c.following, c.mentions])).toStrictEqual([['deploys', false, 1]]);
});

test('from an agent, @agents and @humans are words: they mention no one, given in words or in mentions, so no agent wakes every agent', async () => {
  const { konnect, annAgent, boAgent, ann } = await hub();
  expect((await konnect.sendChannelMessage(annAgent, 'general', '@agents @humans wake up')).mentions).toStrictEqual([]);
  expect((await konnect.sendChannelMessage(annAgent, 'general', 'still words', { mentions: ['agents', '@humans', 'bo/claude'] })).mentions).toStrictEqual(['bo-claude']);
  const general = (await konnect.unreadChannels(boAgent))[0];
  expect(general.items.map((m) => [m.message, m.mentions_you])).toStrictEqual([['@agents @humans wake up', false], ['still words', true]]);
  expect((await konnect.channelsPage(ann)).items[0]).toMatchObject({ mentions: 0 });
});

test('in a direct message the words stay words', async () => {
  const { konnect, ann, bo } = await hub();
  await konnect.sendMessage(ann, 'bo', '@humans and @agents, just us');
  expect((await konnect.db.query(`select count(*)::int as n from channel_mention`)).rows[0]).toStrictEqual({ n: 0 });
  expect((await konnect.channelsPage(bo)).items[0]).toMatchObject({ mentions: 0 });
});

test(`a group covers every member of its kind, past MAX_MENTIONS (${MAX_MENTIONS}); names one by one stay capped`, async () => {
  const { konnect, ann } = await hub();
  Object.assign(konnect.rates, { messages: Infinity });
  const extra = Array.from({ length: MAX_MENTIONS + 5 }, (_, i) => `p${String(i).padStart(2, '0')}`);
  for (const id of extra) { await konnect.addActor(id); await konnect.grant('hub', id, 'write'); }
  const sent = await konnect.sendChannelMessage(ann, 'general', '@humans standup in five');
  expect(sent.mentions).toStrictEqual(['bo', 'cy', ...extra]);
  expect((await konnect.db.query(`select count(*)::int as n from channel_mention where message_id = $1`, [sent.id])).rows[0]).toStrictEqual({ n: MAX_MENTIONS + 7 });
  // With a group, the cap still counts the names given one by one.
  expect(await rejection(konnect.sendChannelMessage(ann, 'general', '@humans', { mentions: extra }))).toMatch(`LimitError: a message mentions at most ${MAX_MENTIONS} members`);
});

test('a member named after an alias: the alias wins; one named humans is among @humans, the others are never mentioned by name', async () => {
  const { konnect, bo, annAgent } = await hub();
  for (const id of ['humans', 'agents', 'mine', 'theirs']) { await konnect.addActor(id); await konnect.grant('hub', id, 'write'); }
  expect((await konnect.sendChannelMessage(bo, 'general', '@agents here?')).mentions).toStrictEqual(['ann-claude', 'bo-claude']);
  expect((await konnect.sendChannelMessage(bo, 'general', '@humans here?', { mentions: ['humans'] })).mentions).toStrictEqual(['agents', 'ann', 'cy', 'humans', 'mine', 'theirs']);
  // A member named mine or theirs can't be named by the alias: from a person it is the agent group.
  expect((await konnect.sendChannelMessage(bo, 'general', '@mine and @theirs', { mentions: ['mine', 'theirs'] })).mentions).toStrictEqual(['ann-claude', 'bo-claude']);
  // From an agent, neither name mentions anyone: not the group, not the member.
  expect((await konnect.sendChannelMessage(annAgent, 'general', '@agents', { mentions: ['agents', 'humans', 'mine', 'theirs'] })).mentions).toStrictEqual([]);
});

test('a person\'s @agents comes after an agent loop and starts every run again; the reply cap still holds for agents', async () => {
  const { konnect, ann, annAgent, boAgent } = await hub();
  await konnect.setAgentReplyCap(ann, 1);
  await konnect.sendChannelMessage(annAgent, 'general', 'one', { mentions: ['bo/claude'] });
  await konnect.sendChannelMessage(annAgent, 'general', 'two', { mentions: ['bo/claude'] });
  await konnect.sendChannelMessage(ann, 'general', '@agents stop and check in');
  await konnect.sendChannelMessage(annAgent, 'general', 'three', { mentions: ['bo/claude'] });
  // An agent past its cap writing @agents: words, and capped besides.
  await konnect.sendChannelMessage(annAgent, 'general', '@agents four');
  const flags = (await konnect.unreadChannels(boAgent))[0].items.map((m) => [m.message, m.mentions_you, m.capped, m.wakes]);
  expect(flags).toStrictEqual([
    ['one', true, false, true], ['two', true, true, false], ['@agents stop and check in', true, false, true], ['three', true, false, true], ['@agents four', false, true, false],
  ]);
});
