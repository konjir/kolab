// A table artifact's CSV and its edits (table.ts), on their own: pure, as the server and the app use them.
import { describe, expect, test } from '@jest/globals';
import {
  TABLE_LIMITS, TableError, applyOps, detect, parseCsv, readTable, rowObject, tableFromCsv, tableToCsv, toCsv, type Table, type TableOp,
} from '../src/index.js';

const thrown = (f: () => unknown): TableError => {
  try { f(); } catch (e) { if (e instanceof TableError) return e; throw e; }
  throw new Error('nothing was thrown');
};

describe('CSV', () => {
  test('quotes, commas, quotes in quotes, line breaks in a field, CRLF, LF and CR, and a byte-order mark', () => {
    const text = '﻿name,note\r\n"Smith, Ann","said ""hi""\r\nthen left"\nBo,plain\rCy,"",\r\n';
    expect(parseCsv(text)).toStrictEqual([['name', 'note'], ['Smith, Ann', 'said "hi"\r\nthen left'], ['Bo', 'plain'], ['Cy', '', '']]);
  });

  test('a blank line is no record; a record of one empty quoted field is one; no line end at the end is the same as one', () => {
    expect(parseCsv('a\n\n\nb')).toStrictEqual([['a'], ['b']]);
    expect(parseCsv('a\n""\nb\n')).toStrictEqual([['a'], [''], ['b']]);
    expect(parseCsv('')).toStrictEqual([]);
  });

  test('leniently: a quote inside an unquoted field, and text after a closing quote, are kept', () => {
    expect(parseCsv('5" pipe,"ab"cd\n')).toStrictEqual([['5" pipe', 'abcd']]);
  });

  test('a quote never closed is refused', () => {
    expect(thrown(() => parseCsv('a,b\n"open,c\n')).message).toMatch(/quote opened in row 2 is never closed/);
  });

  test('written: quoted only where a field must be, CRLF after each line, no byte-order mark, and read back the same', () => {
    const records = [['name', 'note'], ['Smith, Ann', 'said "hi"\nthen left'], ['Bo', ''], ['', 'x'], ['tab\there', ' spaced ']];
    const csv = toCsv(records);
    expect(csv).toBe('name,note\r\n"Smith, Ann","said ""hi""\nthen left"\r\nBo,\r\n,x\r\ntab\there, spaced \r\n');
    expect(parseCsv(csv)).toStrictEqual(records);
    // One column whose cell is empty is still a row.
    expect(parseCsv(toCsv([['only'], [''], ['x']]))).toStrictEqual([['only'], [''], ['x']]);
  });
});

describe('a table from CSV', () => {
  test('its header names the columns; a short row is padded, a long one adds a column; a name missing or said twice is made unique', () => {
    const t = tableFromCsv('a,,a\n1\n1,2,3,4\n');
    expect(t).toStrictEqual({ columns: ['a', 'column 2', 'a (2)', 'column 4'], rows: [['1', '', '', ''], ['1', '2', '3', '4']] });
    // Round-trips once read: what is written reads back the same.
    expect(tableFromCsv(tableToCsv(t))).toStrictEqual(t);
  });

  test('past its limits: refused, saying which', () => {
    const limits = { ...TABLE_LIMITS, rows: 2, columns: 3, cell: 5, name: 4 };
    expect(thrown(() => tableFromCsv('a\n1\n2\n3\n', limits)).message).toMatch(/at most 2 rows, and this has 3/);
    expect(thrown(() => tableFromCsv('a,b,c,d\n', limits)).message).toMatch(/at most 3 columns, and this has 4/);
    expect(thrown(() => tableFromCsv('a\n123456\n', limits)).message).toMatch(/at most 5 characters, and row 0's a has 6/);
    expect(thrown(() => tableFromCsv('abcde\n', limits)).message).toMatch(/name is at most 4 characters/);
    expect(TABLE_LIMITS).toMatchObject({ rows: 10_000, columns: 100 });
  });
});

describe('edits', () => {
  const t: Table = { columns: ['item', 'qty'], rows: [['apples', '3'], ['pears', '5']] };

  test('set, with what was seen; insert_row at an index or the end, by column; delete_row; add, rename and delete a column; in order', () => {
    const ops: TableOp[] = [
      { op: 'set', row: 0, column: 'qty', value: 4, was: '3' },
      { op: 'insert_row', values: { item: 'plums', qty: '7' } },
      { op: 'insert_row', at: 0, values: { item: 'figs' } },
      { op: 'delete_row', row: 2, was: { item: 'pears', qty: '5' } },
      { op: 'add_column', name: 'price', at: 1 },
      { op: 'set', row: 0, column: 'price', value: '2.50' },
      { op: 'rename_column', from: 'qty', to: 'count' },
      { op: 'add_column', name: 'note' },
      { op: 'delete_column', name: 'note' },
    ];
    const after = applyOps(t, ops);
    expect(after).toStrictEqual({ columns: ['item', 'price', 'count'], rows: [['figs', '2.50', ''], ['apples', '', '4'], ['plums', '', '7']] });
    // The table given is as it was.
    expect(t.rows[0]).toStrictEqual(['apples', '3']);
    expect(rowObject(after, 1)).toStrictEqual({ item: 'apples', price: '', count: '4' });
  });

  test('a set whose was is no longer so is a conflict naming the cell and what is there; nothing of the call applies', () => {
    const e = thrown(() => applyOps(t, [{ op: 'set', row: 1, column: 'item', value: 'x' }, { op: 'set', row: 0, column: 'qty', value: '9', was: '2' }]));
    expect(e.conflict).toStrictEqual({ op: 1, row: 0, column: 'qty', current: '3' });
    expect(e.message).toMatch(/operation 2: row 0's qty is now "3", not "2"/);
    expect(t.rows[1][0]).toBe('pears');
  });

  test('a delete_row whose row is not as it was seen is a conflict with the row as it is', () => {
    expect(thrown(() => applyOps(t, [{ op: 'delete_row', row: 0, was: { item: 'apples', qty: '4' } }])).conflict).toStrictEqual({ op: 0, row: 0, current: { item: 'apples', qty: '3' } });
  });

  test('with was, a row or column that is gone is a conflict (current null); without, a plain refusal', () => {
    expect(thrown(() => applyOps(t, [{ op: 'set', row: 5, column: 'qty', value: '1', was: '' }])).conflict).toStrictEqual({ op: 0, row: 5, current: null });
    expect(thrown(() => applyOps(t, [{ op: 'set', row: 0, column: 'price', value: '1', was: '' }])).conflict).toStrictEqual({ op: 0, row: 0, column: 'price', current: null });
    const plain = thrown(() => applyOps(t, [{ op: 'set', row: 5, column: 'qty', value: '1' }]));
    expect(plain.conflict).toBeUndefined();
    expect(plain.message).toMatch(/no row 5; the rows are 0 to 1/);
  });

  test('refused: an unknown op or column, a column name taken or empty, a place out of range, too many ops, rows or columns, a long cell', () => {
    const limits = { ...TABLE_LIMITS, rows: 2, columns: 2, cell: 3, ops: 2 };
    expect(thrown(() => applyOps(t, [{ op: 'drop' } as never])).message).toMatch(/op is one of set, insert_row/);
    expect(thrown(() => applyOps(t, [])).message).toMatch(/at least one operation/);
    expect(thrown(() => applyOps(t, [{ op: 'insert_row', values: { colour: 'red' } }])).message).toMatch(/no column "colour"/);
    expect(thrown(() => applyOps(t, [{ op: 'add_column', name: 'qty' }])).message).toMatch(/already a column "qty"/);
    expect(thrown(() => applyOps(t, [{ op: 'rename_column', from: 'qty', to: ' ' }])).message).toMatch(/has some words/);
    expect(thrown(() => applyOps(t, [{ op: 'insert_row', at: 9 }])).message).toMatch(/a row goes at 0 to 2, not 9/);
    expect(thrown(() => applyOps(t, [{ op: 'delete_column', name: 'qty' }, { op: 'delete_column', name: 'item' }, { op: 'add_column', name: 'x' }], limits)).message).toMatch(/at most 2 operations/);
    expect(thrown(() => applyOps(t, [{ op: 'insert_row' }], limits)).message).toMatch(/at most 2 rows/);
    expect(thrown(() => applyOps(t, [{ op: 'add_column', name: 'x' }], limits)).message).toMatch(/at most 2 columns/);
    expect(thrown(() => applyOps(t, [{ op: 'set', row: 0, column: 'qty', value: '1234' }], limits)).message).toMatch(/at most 3 characters/);
  });

  test('values: numbers and true/false as their words, null as empty', () => {
    expect(applyOps(t, [{ op: 'insert_row', values: { item: true, qty: null } }, { op: 'set', row: 0, column: 'qty', value: 1.5 }]).rows).toStrictEqual([['apples', '1.5'], ['pears', '5'], ['true', '']]);
  });
});

test('reading: rows that match every filter, with their indices, the columns asked for, a page of them, and how many', () => {
  const t = tableFromCsv('item,colour,qty\napple,red,3\npear,green,5\ncherry,red,9\nplum,purple,1\n');
  expect(readTable(t, { where: { colour: 'red' }, columns: ['item', 'qty'] })).toStrictEqual({
    columns: ['item', 'qty'], rows: [{ row: 0, values: { item: 'apple', qty: '3' } }, { row: 2, values: { item: 'cherry', qty: '9' } }], total: 4, matched: 2, offset: 0,
  });
  expect(readTable(t, { offset: 1, limit: 2 }).rows.map((r) => r.row)).toStrictEqual([1, 2]);
  expect(readTable(t, { where: { qty: 9 } }).rows.map((r) => r.row)).toStrictEqual([2]);
  expect(thrown(() => readTable(t, { where: { size: 'L' } })).message).toMatch(/no column "size"/);
});

test('detect: a .csv or text/csv is a table; a table is UTF-8 CSV', () => {
  expect(detect({ fileName: 'stock.csv' })).toStrictEqual({ kind: 'table', language: null });
  expect(detect({ contentType: 'text/csv; charset=utf-8' })).toStrictEqual({ kind: 'table', language: null });
  expect(detect({ kind: 'table' })).toStrictEqual({ kind: 'table', language: null });
  expect(detect({ fileName: 'stock.tsv' }).kind).toBe('file');
});
