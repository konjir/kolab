import { describe, expect, test } from '@jest/globals';
import type { Member, SearchResult } from '@konjir/types';
import { conversationTitle, excerptParts, groupPages, groupResults, resultHref, searchable, searchBudget, searchHref } from '../src/kolab/search';

const members = [
  { actor: 'ann', kind: 'person', owner: null },
  { actor: 'ann-helper', kind: 'agent', owner: 'ann', label: 'helper' },
  { actor: 'bo', kind: 'person', owner: null },
] as Member[];

const channel = (id: string, name: string): SearchResult =>
  ({ id, channel: name, from: 'bo', message: 'm', reply_to: null, mentions: [], sent_at: '2026-12-11T10:00:00Z', conversation: { kind: 'channel', name }, excerpt: 'm', marks: [] });
const dm = (id: string, name: string, as?: string): SearchResult =>
  ({ id, from: 'bo', to: 'ann', message: 'm', reply_to: null, sent_at: '2026-12-11T10:00:00Z', read_at: null, conversation: { kind: 'dm', name, ...(as ? { as } : {}) }, excerpt: 'm', marks: [] }) as unknown as SearchResult;

/** The parts, as text with the marked ones in brackets. */
const shown = (excerpt: string, marks: [number, number][]) => excerptParts(excerpt, marks).map((p) => (p.mark ? `[${p.text}]` : p.text)).join('');

describe('an excerpt\'s marks', () => {
  test('mark the words they name, in order, and nothing else', () => {
    expect(shown('ship the deploy today', [[9, 15]])).toBe('ship the [deploy] today');
    expect(shown('deploy and deploys', [[0, 6], [11, 18]])).toBe('[deploy] and [deploys]');
    expect(excerptParts('deploy it', [[0, 6]])).toEqual([{ text: 'deploy', mark: true }, { text: ' it', mark: false }]);
  });

  test('none: the excerpt as it is, and an empty one is one empty part', () => {
    expect(excerptParts('plain words', [])).toEqual([{ text: 'plain words', mark: false }]);
    expect(excerptParts('plain words', undefined)).toEqual([{ text: 'plain words', mark: false }]);
    expect(excerptParts('', [[0, 3]])).toEqual([{ text: '', mark: false }]);
  });

  test('at either edge, past it, or empty', () => {
    expect(shown('deploy', [[0, 6]])).toBe('[deploy]');
    expect(shown('a deploy', [[2, 99]])).toBe('a [deploy]');
    expect(shown('a deploy', [[-4, 1]])).toBe('[a] deploy');
    expect(shown('a deploy', [[3, 3], [8, 8], [9, 12]])).toBe('a deploy');
    expect(shown('a deploy', [[5, 2]])).toBe('a deploy'); // backwards: nothing
  });

  test('out of order, overlapping or touching, as one', () => {
    expect(shown('one two three', [[8, 13], [0, 3]])).toBe('[one] two [three]');
    expect(shown('roll-back plan', [[0, 9], [5, 9], [0, 4]])).toBe('[roll-back] plan');
    expect(shown('abcdef', [[0, 2], [2, 4]])).toBe('[abcd]ef');
  });

  test('never cut a character of two code units: an emoji, or a letter beyond the first plane', () => {
    // '🚀' is two UTF-16 code units, at 4 and 5.
    const e = 'go! 🚀 ship';
    expect(e.length).toBe(11);
    expect(shown(e, [[4, 6]])).toBe('go! [🚀] ship');
    expect(shown(e, [[4, 5]])).toBe('go! [🚀] ship'); // its first half: the whole of it
    expect(shown(e, [[5, 6]])).toBe('go! [🚀] ship'); // its second half
    expect(shown(e, [[5, 11]])).toBe('go! [🚀 ship]');
    // Offsets after an emoji count it as two, as the server's do.
    expect(shown('🎉🎉 deploy', [[5, 11]])).toBe('🎉🎉 [deploy]');
    expect(shown('𝒳 deploy', [[3, 9]])).toBe('𝒳 [deploy]');
    // No part holds a lone half.
    for (const p of excerptParts(e, [[5, 8], [1, 5]])) expect(p.text).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
  });

  test('nothing in the excerpt is read as markup', () => {
    expect(shown('<b>deploy</b> **now**', [[3, 9]])).toBe('<b>[deploy]</b> **now**');
  });
});

describe('grouping results', () => {
  test('by conversation, in the order each first came, each group\'s results in theirs', () => {
    const groups = groupResults([channel('9', 'general'), dm('8', 'bo'), channel('7', 'ops'), channel('6', 'general'), dm('5', 'bo', 'ann-helper'), dm('4', 'bo')]);
    expect(groups.map((g) => [g.key, g.results.map((r) => r.id)])).toEqual([
      ['#general', ['9', '6']],
      ['@bo', ['8', '4']],
      ['#ops', ['7']],
      ['@ann-helper>bo', ['5']],
    ]);
  });

  test('page by page: a later page never moves a row shown, and goes on with the group the last page ended with', () => {
    const groups = groupPages([
      [channel('9', 'general'), dm('8', 'bo'), channel('7', 'general')],
      [channel('6', 'general'), dm('5', 'bo'), channel('9', 'general')],
      [dm('4', 'bo'), channel('3', 'ops')],
    ]);
    expect(groups.map((g) => [g.key, g.results.map((r) => r.id)])).toEqual([
      ['#general', ['9', '7']],
      ['@bo', ['8']],
      ['#general', ['6']],
      ['@bo', ['5', '4']],
      ['#ops', ['3']],
    ]);
    // Every result in the order it is shown, each once.
    expect(groups.flatMap((g) => g.results.map((r) => r.id))).toEqual(['9', '7', '8', '6', '5', '4', '3']);
  });

  test('a result read twice (the pages moved under the search) is shown once', () => {
    expect(groupResults([channel('9', 'general'), channel('9', 'general')])[0]!.results).toHaveLength(1);
  });

  test('a group is headed #channel, @member, or @agent and @member for one of your agents\' DMs', () => {
    expect(conversationTitle({ kind: 'channel', name: 'general' }, members)).toBe('#general');
    expect(conversationTitle({ kind: 'dm', name: 'bo' }, members)).toBe('@bo');
    expect(conversationTitle({ kind: 'dm', name: 'ann-helper' }, members)).toBe('@ann/helper');
    expect(conversationTitle({ kind: 'dm', name: 'bo', as: 'ann-helper' }, members)).toBe('@ann/helper and @bo');
    expect(conversationTitle({ kind: 'dm', name: 'cy' }, undefined)).toBe('@cy');
  });
});

describe('addresses', () => {
  test('a result opens its conversation at it; an agent\'s DM as its owner', () => {
    expect(resultHref('hub', channel('01A', 'general'))).toEqual({ pathname: '/[team]/c/[kind]/[name]', params: { team: 'hub', kind: 'channel', name: 'general', message: '01A' } });
    expect(resultHref('hub', dm('01B', 'bo'))).toEqual({ pathname: '/[team]/c/[kind]/[name]', params: { team: 'hub', kind: 'dm', name: 'bo', message: '01B' } });
    expect(resultHref('hub', dm('01C', 'bo', 'ann-helper'))).toEqual({ pathname: '/[team]/c/[kind]/[name]', params: { team: 'hub', kind: 'dm', name: 'bo', message: '01C', as: 'ann-helper' } });
  });

  test('the search\'s holds its query, and its conversation when it has one', () => {
    expect(searchHref('hub', 'deploy')).toEqual({ pathname: '/[team]/search', params: { team: 'hub', q: 'deploy' } });
    expect(searchHref('hub', 'deploy', '#ops')).toEqual({ pathname: '/[team]/search', params: { team: 'hub', q: 'deploy', in: '#ops' } });
    expect(searchHref('hub', '')).toEqual({ pathname: '/[team]/search', params: { team: 'hub' } });
  });
});

describe('searching as one types', () => {
  test('waits for a word of two letters or digits', () => {
    expect(searchable('')).toBe(false);
    expect(searchable('d')).toBe(false);
    expect(searchable(' - " ')).toBe(false);
    expect(searchable('a b')).toBe(false);
    expect(searchable('de')).toBe(true);
    expect(searchable('"a 42')).toBe(true);
    expect(searchable('日本')).toBe(true);
  });

  test('stays within its budget a minute, and goes on as the oldest leaves the minute', () => {
    const b = searchBudget(3, 60_000);
    expect(b.waitFor(0)).toBe(0);
    b.took(0); b.took(1_000); b.took(2_000);
    expect(b.waitFor(3_000)).toBe(57_000);
    expect(b.waitFor(60_000)).toBe(0);
  });
});
