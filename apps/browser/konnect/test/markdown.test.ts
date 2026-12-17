// An agent's markdown, into the blocks Markdown.svelte draws: tables, rules and nested lists among them.
import { expect, test } from 'vitest';
import { blocksOf, cellsOf } from '../src/lib/markdown.ts';

test('a table: its header, each column\'s alignment from its rule, and its rows, as wide as the header', () => {
  expect(blocksOf('Before\n\n| Day | Owner | Hours |\n|---|:-:|--:|\n| Fri | Bo | 3 |\n| Sat | Cy |\n\nAfter')).toStrictEqual([
    { type: 'p', text: 'Before' },
    { type: 'table', head: ['Day', 'Owner', 'Hours'], align: [null, 'center', 'right'], rows: [['Fri', 'Bo', '3'], ['Sat', 'Cy', '']] },
    { type: 'p', text: 'After' },
  ]);
  // Without its outer pipes, and with a pipe written as \|.
  expect(blocksOf('a | b\n:-- | ---\n1 \\| 2 | 3')).toStrictEqual([{ type: 'table', head: ['a', 'b'], align: ['left', null], rows: [['1 | 2', '3']] }]);
  expect(cellsOf('| x | y |')).toStrictEqual(['x', 'y']);
});

test('a line of pipes with no rule under it is words, and a rule of another width is no table', () => {
  expect(blocksOf('a | b')).toStrictEqual([{ type: 'p', text: 'a | b' }]);
  expect(blocksOf('a | b\n|---|---|---|')[0]!.type).toBe('p');
});

test('a horizontal rule, and lists nested by their indent', () => {
  expect(blocksOf('one\n\n---\n\n***\n- top\n  - under\n    1. deeper\n- back')).toStrictEqual([
    { type: 'p', text: 'one' },
    { type: 'hr' },
    { type: 'hr' },
    { type: 'li', ordered: false, n: 0, text: 'top', depth: 0 },
    { type: 'li', ordered: false, n: 0, text: 'under', depth: 1 },
    { type: 'li', ordered: true, n: 1, text: 'deeper', depth: 2 },
    { type: 'li', ordered: false, n: 0, text: 'back', depth: 0 },
  ]);
});
