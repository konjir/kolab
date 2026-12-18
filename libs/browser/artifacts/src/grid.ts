/**
 * A table artifact's grid, as rules apart from its drawing (TableGrid.svelte): the order rows are
 * shown in, sorted by a column in the view alone (never saved), and where a key moves the cell
 * picked. Plain TypeScript, so the rules are tested without a browser.
 */
import type { Table, TableConflict } from '@konjir/artifacts/table';

/** What an edit came to (TableGrid's onEdit): done, a conflict (what is there now), or refused (why). */
export type EditOutcome = { conflict?: TableConflict; problem?: string } | void;

export type Sort = { column: string; dir: 1 | -1 } | null;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const NUMBER = /^\s*[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?\s*$/;

/** How two cells compare: numbers as numbers, text as people sort it (numbers within it too), empty cells last. */
export function compareCells(a: string, b: string): number {
  if (a === '' || b === '') return a === b ? 0 : a === '' ? 1 : -1;
  if (NUMBER.test(a) && NUMBER.test(b)) return Number(a) - Number(b) || 0;
  return collator.compare(a, b);
}

/** The rows' indices in the order shown: as they are, or by `sort`'s column (ties as they are; empty cells last either way). */
export function rowOrder(t: Table, sort: Sort): number[] {
  const order = t.rows.map((_, i) => i);
  const j = sort ? t.columns.indexOf(sort.column) : -1;
  if (!sort || j < 0) return order;
  return order.sort((x, y) => {
    const a = t.rows[x][j];
    const b = t.rows[y][j];
    if (a === '' || b === '') return compareCells(a, b) || x - y;
    return sort.dir * compareCells(a, b) || x - y;
  });
}

/** The sort after a column's heading is pressed: up, then down, then none. */
export const nextSort = (sort: Sort, column: string): Sort =>
  sort?.column !== column ? { column, dir: 1 } : sort.dir === 1 ? { column, dir: -1 } : null;

export type Move = 'up' | 'down' | 'left' | 'right' | 'next' | 'previous' | 'home' | 'end';

/**
 * Where the cell at `at` (its place among the rows shown, and its column) goes by `move`, within
 * `rows` shown and `columns`: Tab (next) runs on to the next row's first cell, Shift+Tab back.
 */
export function moved(at: { r: number; c: number }, move: Move, rows: number, columns: number): { r: number; c: number } {
  const clamp = (r: number, c: number) => ({ r: Math.min(Math.max(r, 0), Math.max(rows - 1, 0)), c: Math.min(Math.max(c, 0), Math.max(columns - 1, 0)) });
  switch (move) {
    case 'up': return clamp(at.r - 1, at.c);
    case 'down': return clamp(at.r + 1, at.c);
    case 'left': return clamp(at.r, at.c - 1);
    case 'right': return clamp(at.r, at.c + 1);
    case 'home': return clamp(at.r, 0);
    case 'end': return clamp(at.r, columns - 1);
    case 'next': return at.c + 1 < columns ? { r: at.r, c: at.c + 1 } : at.r + 1 < rows ? { r: at.r + 1, c: 0 } : at;
    case 'previous': return at.c > 0 ? { r: at.r, c: at.c - 1 } : at.r > 0 ? { r: at.r - 1, c: columns - 1 } : at;
  }
}

/** A name for a new column that the table doesn't have yet: `column <n>`. */
export function freshColumn(t: Table): string {
  for (let n = t.columns.length + 1; ; n++) if (!t.columns.includes(`column ${n}`)) return `column ${n}`;
}
