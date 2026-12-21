import { describe, expect, it } from 'vitest';
import { MAX_MENTIONS, completing, enterPicks, groupOptions, mentionsFor, mentionsIn, nameOptions, replyMentions } from '../src/lib/names.ts';

describe('the word being completed', () => {
  it('an @ name: letters, digits, dashes and an agent\'s slash; a # word may have dots and underscores too, as file names do', () => {
    expect(completing('hi @bo/bui', 10)).toStrictEqual({ kind: '@', query: 'bo/bui', start: 3 });
    expect(completing('see #Report_v2.pdf', 18)).toStrictEqual({ kind: '#', query: 'report_v2.pdf', start: 4 });
    expect(completing('hi @bo.', 7)).toBeUndefined();
    expect(completing('see #a b', 8)).toBeUndefined();
    expect(completing('a#b', 3)).toBeUndefined();
  });
});

describe('what Enter takes from the # picker', () => {
  const file = { kind: 'upload', id: 'F' };
  const general = { kind: 'channel', id: 'general' };
  const base = { query: '1', moved: false, fresh: true, found: [file, general], active: 0, channels: ['general', '1on1'] };

  it('nothing unasked: "fixed in #1" and Enter sends, whatever is offered', () => {
    expect(enterPicks({ ...base, channels: [] })).toBeUndefined();
    expect(enterPicks({ ...base, query: '', found: [general] })).toBeUndefined();
  });

  it('the row the arrow keys marked, once the results are for what is typed now', () => {
    expect(enterPicks({ ...base, moved: true, active: 1 })).toStrictEqual({ item: general });
    expect(enterPicks({ ...base, moved: true, fresh: false, channels: [] })).toBeUndefined();
  });

  it('a channel whose name starts with what is typed: the first result, or, while the results are older, the team\'s', () => {
    expect(enterPicks({ ...base, query: 'gen', found: [general, file] })).toStrictEqual({ item: general });
    expect(enterPicks({ ...base, query: 'gen', found: [file, general] })).toBeUndefined();
    expect(enterPicks({ ...base, query: 'gen', fresh: false, found: [file] })).toStrictEqual({ channel: 'general' });
    expect(enterPicks({ ...base, fresh: false })).toStrictEqual({ channel: '1on1' });
  });
});

describe('group mentions: @agents, @humans, @mine and @theirs', () => {
  const members = [
    { actor: 'ann', kind: 'person' as const, owner: null, label: null },
    { actor: 'bo', kind: 'person' as const, owner: null, label: null },
    { actor: 'humans', kind: 'person' as const, owner: null, label: null },
    { actor: 'ann-claude', kind: 'agent' as const, owner: 'ann', label: 'claude' },
    { actor: 'bo-claude', kind: 'agent' as const, owner: 'bo', label: 'claude' },
  ];
  const groups = groupOptions(members, 'ann');

  it('each says what it means and how many it mentions: its group but the sender, the sender\'s own agents among @agents and @mine', () => {
    expect(groups).toStrictEqual([
      { name: 'agents', note: 'every agent in the team', count: 2 },
      { name: 'humans', note: 'every person in the team', count: 2 },
      { name: 'mine', note: 'your agents in the team', count: 1 },
      { name: 'theirs', note: "other people's agents in the team", count: 1 },
    ]);
  });

  it('offered first for @ in a channel, while what is typed starts them; never in a direct conversation; a member so named is left out', () => {
    const people = ['bo', 'humans', 'ann/claude', 'bo/claude'];
    expect(nameOptions('', people, groups)).toStrictEqual(['agents', 'humans', 'mine', 'theirs', 'bo', 'ann/claude']);
    expect(nameOptions('h', people, groups)).toStrictEqual(['humans']);
    expect(nameOptions('a', people, groups)).toStrictEqual(['agents', 'ann/claude', 'bo/claude']);
    expect(nameOptions('m', people, groups)).toStrictEqual(['mine']);
    expect(nameOptions('t', people, groups)).toStrictEqual(['theirs']);
    expect(nameOptions('b', people, groups)).toStrictEqual(['bo', 'bo/claude']);
    // A direct conversation offers none: the members as they are.
    expect(nameOptions('h', people)).toStrictEqual(['humans']);
    expect(nameOptions('', people)).toStrictEqual(people);
  });

  it('the words are konnect\'s to read, never sent as a member\'s name', () => {
    expect(mentionsIn('@humans and @Agents, @mine and @theirs, @bo', members)).toStrictEqual(['bo']);
  });
});

describe('a channel message\'s mentions', () => {
  const members = [
    { actor: 'ann', kind: 'person' as const, owner: null },
    { actor: 'bo', kind: 'person' as const, owner: null },
    { actor: 'bo-builder', kind: 'agent' as const, owner: 'bo', label: 'builder' },
    { actor: 'ops-bot', kind: 'agent' as const, owner: null, label: null },
  ];

  it('a reply to an agent\'s message mentions it, so it wakes; a reply to a person, to oneself or to someone gone mentions no one', () => {
    expect(replyMentions({ from: 'bo-builder' }, members, 'ann')).toBe(true);
    expect(replyMentions({ from: 'bo' }, members, 'ann')).toBe(false);
    expect(replyMentions({ from: 'bo-builder' }, members, 'bo-builder')).toBe(false);
    expect(replyMentions({ from: 'cy-helper' }, members, 'ann')).toBe(false);
    expect(replyMentions(undefined, members, 'ann')).toBe(false);
    expect(replyMentions({ from: 'bo-builder' }, undefined, 'ann')).toBe(false);
  });

  it('the agent answered comes first, as konnect names it, then those the words name, each once', () => {
    expect(mentionsFor('yes, do that', members, { from: 'bo-builder' }, 'ann')).toStrictEqual(['bo/builder']);
    expect(mentionsFor('yes @bo and @bo/builder', members, { from: 'bo-builder' }, 'ann')).toStrictEqual(['bo/builder', 'bo']);
    expect(mentionsFor('ok', members, { from: 'ops-bot' }, 'ann')).toStrictEqual(['ops-bot']);
    expect(mentionsFor('thanks @bo', members, { from: 'bo' }, 'ann')).toStrictEqual(['bo']);
    expect(mentionsFor('thanks', members, undefined, 'ann')).toStrictEqual([]);
  });

  it('never more than MAX_MENTIONS, the agent answered among them', () => {
    const crowd = [...members, ...Array.from({ length: MAX_MENTIONS + 5 }, (_, i) => ({ actor: `p${i}`, kind: 'person' as const, owner: null }))];
    const all = crowd.slice(4).map((m) => `@${m.actor}`).join(' ');
    const got = mentionsFor(all, crowd, { from: 'bo-builder' }, 'ann');
    expect(got).toHaveLength(MAX_MENTIONS);
    expect(got[0]).toBe('bo/builder');
  });
});
