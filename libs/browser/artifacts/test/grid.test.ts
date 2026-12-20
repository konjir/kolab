import { expect, test } from 'vitest';
import { compareCells, freshColumn, moved, nextSort, rowOrder } from '../src/grid.ts';

const t = { columns: ['item', 'qty'], rows: [['pear', '10'], ['apple', '9'], ['fig', ''], ['Banana', '9.5']] };

test('sorted in the view: numbers as numbers, text as people sort it, empty cells last both ways, ties as they were', () => {
  expect(rowOrder(t, null)).toStrictEqual([0, 1, 2, 3]);
  expect(rowOrder(t, { column: 'qty', dir: 1 })).toStrictEqual([1, 3, 0, 2]);
  expect(rowOrder(t, { column: 'qty', dir: -1 })).toStrictEqual([0, 3, 1, 2]);
  expect(rowOrder(t, { column: 'item', dir: 1 })).toStrictEqual([1, 3, 2, 0]);
  expect(rowOrder(t, { column: 'gone', dir: 1 })).toStrictEqual([0, 1, 2, 3]);
  expect(compareCells('item 2', 'item 10')).toBeLessThan(0);
  // The table itself is as it was.
  expect(t.rows[0][0]).toBe('pear');
});

test('a heading pressed sorts up, then down, then not', () => {
  expect(nextSort(null, 'qty')).toStrictEqual({ column: 'qty', dir: 1 });
  expect(nextSort({ column: 'qty', dir: 1 }, 'qty')).toStrictEqual({ column: 'qty', dir: -1 });
  expect(nextSort({ column: 'qty', dir: -1 }, 'qty')).toBeNull();
  expect(nextSort({ column: 'qty', dir: -1 }, 'item')).toStrictEqual({ column: 'item', dir: 1 });
});

test('keys move the cell picked within the grid; Tab runs on to the next row', () => {
  expect(moved({ r: 0, c: 0 }, 'up', 3, 2)).toStrictEqual({ r: 0, c: 0 });
  expect(moved({ r: 0, c: 1 }, 'down', 3, 2)).toStrictEqual({ r: 1, c: 1 });
  expect(moved({ r: 0, c: 1 }, 'next', 3, 2)).toStrictEqual({ r: 1, c: 0 });
  expect(moved({ r: 1, c: 0 }, 'previous', 3, 2)).toStrictEqual({ r: 0, c: 1 });
  expect(moved({ r: 2, c: 1 }, 'next', 3, 2)).toStrictEqual({ r: 2, c: 1 });
  expect(moved({ r: 1, c: 1 }, 'home', 3, 2)).toStrictEqual({ r: 1, c: 0 });
});

test('a new column\'s name is one the table hasn\'t', () => {
  expect(freshColumn({ columns: ['a', 'column 3'], rows: [] })).toBe('column 4');
});
