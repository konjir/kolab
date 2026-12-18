/**
 * A table artifact (docs/plans/konnect-artifacts.md, "Tables"): UTF-8 CSV as RFC 4180 has it, its
 * first row the columns' names, which people and agents change a cell, a row or a column at a time.
 * Pure, with no Node and no DOM, so the server applies edits with it and konnect's app draws and
 * edits the grid with the same rules (`@konjir/artifacts/table`).
 *
 * - **Reading** (tableFromCsv) takes CRLF, LF or CR line ends, a byte-order mark, quoted fields with
 *   commas, quotes ("") and line breaks, and ragged rows: a short row is padded with empty cells, a
 *   long one adds columns. A column with no name is `column <n>`; a name said twice is `<name> (2)`.
 *   A line with nothing on it is no row.
 * - **Writing** (tableToCsv) quotes a field only when it must (a comma, a quote or a line break), ends
 *   every line with CRLF, and writes no byte-order mark.
 * - **Edits** (applyOps) are operations on the latest version, applied in order, all or none. Each
 *   that says what its caller saw (`was`) is refused, as a conflict naming what is there now, when
 *   that has changed.
 */

/** How big a table may be: rows below the header, columns, characters in a cell and a column's name, and operations in one edit. */
export const TABLE_LIMITS = { rows: 10_000, columns: 100, cell: 10_000, name: 200, ops: 500 } as const;
export type TableLimits = { readonly [K in keyof typeof TABLE_LIMITS]: number };

/** A table: its columns' names, and its rows below the header, each as wide as the columns. */
export interface Table { columns: string[]; rows: string[][] }

/** What a conflicting operation found: which (its place in the call), where, and what is there now (null: the row or column is gone). */
export interface TableConflict {
  op: number;
  row?: number;
  column?: string;
  current: string | Record<string, string> | null;
}

/** An edit or a CSV refused: why, and, for a conflict, what is there now. Nothing of the edit was applied. */
export class TableError extends Error {
  override name = 'TableError';
  constructor(message: string, readonly conflict?: TableConflict) { super(message); }
}

/** A cell's value as an operation gives it: text as it is, a number or true/false as its words, nothing (null) as empty. */
export type CellInput = string | number | boolean | null;

export type TableOp =
  | { op: 'set'; row: number; column: string; value: CellInput; was?: CellInput }
  | { op: 'insert_row'; at?: number; values?: Record<string, CellInput> }
  | { op: 'delete_row'; row: number; was?: Record<string, CellInput> }
  | { op: 'add_column'; name: string; at?: number }
  | { op: 'rename_column'; from: string; to: string }
  | { op: 'delete_column'; name: string };

export const TABLE_OPS = ['set', 'insert_row', 'delete_row', 'add_column', 'rename_column', 'delete_column'] as const;

// ---- CSV

/**
 * CSV's records, each a list of fields, as RFC 4180 has them, and leniently where it doesn't say:
 * a quote inside an unquoted field is kept, as is text after a closing quote. A line with nothing
 * on it is no record. A quote opened and never closed is refused.
 */
export function parseCsv(text: string): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  // Whether the record has anything yet (a field, or a quote): a blank line has nothing.
  let started = false;
  let i = 0;
  const endField = () => { record.push(field); field = ''; };
  const endRecord = () => {
    if (started) { endField(); records.push(record); }
    record = []; field = ''; started = false;
  };
  while (i < s.length) {
    const c = s[i];
    if (c === '"' && field === '' && !fieldQuotedBefore(s, i)) {
      // A quoted field: to its closing quote, "" a quote within.
      started = true;
      let j = i + 1;
      let value = '';
      for (;;) {
        const q = s.indexOf('"', j);
        if (q < 0) throw new TableError(`a quote opened in row ${records.length + 1} is never closed`);
        value += s.slice(j, q);
        if (s[q + 1] === '"') { value += '"'; j = q + 2; continue; }
        j = q + 1;
        break;
      }
      field = value;
      i = j;
      continue;
    }
    if (c === ',') { started = true; endField(); i++; continue; }
    if (c === '\r' || c === '\n') {
      endRecord();
      i += c === '\r' && s[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    started = true;
    field += c;
    i++;
  }
  endRecord();
  return records;
}

/** Whether position `i` follows text of the same field (so a quote there is a quote, not an opening). */
function fieldQuotedBefore(s: string, i: number): boolean {
  return i > 0 && s[i - 1] !== ',' && s[i - 1] !== '\n' && s[i - 1] !== '\r';
}

const NEEDS_QUOTES = /[",\r\n]/;
const field = (v: string) => (NEEDS_QUOTES.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Records as CSV: fields quoted where they must be, every line ending CRLF. A record of one empty field is `""`, so it is still a line. */
export function toCsv(records: string[][]): string {
  return records.map((r) => (r.length === 1 && r[0] === '' ? '""' : r.map(field).join(','))).join('\r\n') + (records.length ? '\r\n' : '');
}

// ---- Tables

/** Columns' names made usable: one with none is `column <n>`, one said again `<name> (2)`. */
function namesOf(header: string[], width: number): string[] {
  const out: string[] = [];
  const taken = new Set<string>();
  for (let i = 0; i < width; i++) {
    const given = header[i] ?? '';
    let name = given.trim() ? given : `column ${i + 1}`;
    if (taken.has(name)) {
      let n = 2;
      while (taken.has(`${name} (${n})`)) n++;
      name = `${name} (${n})`;
    }
    taken.add(name);
    out.push(name);
  }
  return out;
}

/** The table a CSV holds: its first record the columns' names; refused past the limits. */
export function tableFromCsv(text: string, limits: TableLimits = TABLE_LIMITS): Table {
  const records = parseCsv(text);
  const [header = [], ...body] = records;
  if (body.length > limits.rows) throw new TableError(`a table has at most ${limits.rows.toLocaleString('en')} rows, and this has ${body.length.toLocaleString('en')}`);
  const width = records.reduce((w, r) => Math.max(w, r.length), 0);
  if (width > limits.columns) throw new TableError(`a table has at most ${limits.columns} columns, and this has ${width}`);
  const columns = namesOf(header, width);
  for (const c of columns) if (c.length > limits.name) throw new TableError(`a column's name is at most ${limits.name} characters: ${c.slice(0, 40)}… is longer`);
  const rows = body.map((r) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill('')] : r));
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < width; j++) {
      if (rows[i][j].length > limits.cell) throw new TableError(`a cell holds at most ${limits.cell.toLocaleString('en')} characters, and row ${i}'s ${columns[j]} has ${rows[i][j].length.toLocaleString('en')}`);
    }
  }
  return { columns, rows };
}

/** A table as CSV, its header first. */
export const tableToCsv = (t: Table): string => toCsv(t.columns.length || t.rows.length ? [t.columns, ...t.rows] : []);

/** A row as its columns name it. */
export const rowObject = (t: Table, i: number): Record<string, string> => Object.fromEntries(t.columns.map((c, j) => [c, t.rows[i][j]]));

const text = (v: CellInput | undefined): string => (v === null || v === undefined ? '' : String(v));

/**
 * `ops` applied to `t` in order, as a new table (`t` is left as it was). All or none: the first
 * that can't apply throws, a TableError, with its conflict when what its caller saw has changed.
 */
export function applyOps(t: Table, ops: readonly TableOp[], limits: TableLimits = TABLE_LIMITS): Table {
  if (!Array.isArray(ops) || !ops.length) throw new TableError('give at least one operation');
  if (ops.length > limits.ops) throw new TableError(`one edit takes at most ${limits.ops} operations, and this has ${ops.length}`);
  const columns = [...t.columns];
  const rows = t.rows.map((r) => [...r]);
  const now: Table = { columns, rows };
  const col = (name: unknown, k: number, seen?: { row?: number; was: boolean }) => {
    const j = typeof name === 'string' ? columns.indexOf(name) : -1;
    if (j >= 0) return j;
    const msg = `operation ${k + 1}: there is no column ${JSON.stringify(name)}; the columns are ${columns.map((c) => JSON.stringify(c)).join(', ') || 'none'}`;
    throw seen?.was ? new TableError(msg, { op: k, row: seen.row, column: String(name), current: null }) : new TableError(msg);
  };
  const rowAt = (row: unknown, k: number, was: boolean) => {
    if (typeof row === 'number' && Number.isInteger(row) && row >= 0 && row < rows.length) return row;
    const msg = `operation ${k + 1}: there is no row ${JSON.stringify(row)}; the rows are 0 to ${rows.length - 1} (${rows.length})`;
    throw was && typeof row === 'number' ? new TableError(msg, { op: k, row, current: null }) : new TableError(msg);
  };
  const cell = (v: CellInput | undefined, k: number) => {
    if (v !== null && v !== undefined && !['string', 'number', 'boolean'].includes(typeof v)) throw new TableError(`operation ${k + 1}: a cell's value is text`);
    const s = text(v);
    if (s.length > limits.cell) throw new TableError(`operation ${k + 1}: a cell holds at most ${limits.cell.toLocaleString('en')} characters`);
    return s;
  };
  const newName = (name: unknown, k: number) => {
    if (typeof name !== 'string' || !name.trim()) throw new TableError(`operation ${k + 1}: a column's name has some words`);
    if (name.length > limits.name) throw new TableError(`operation ${k + 1}: a column's name is at most ${limits.name} characters`);
    if (columns.includes(name)) throw new TableError(`operation ${k + 1}: there is already a column ${JSON.stringify(name)}`);
    return name;
  };
  const place = (at: unknown, max: number, k: number, what: string) => {
    if (at === undefined || at === null) return max;
    if (typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at > max) throw new TableError(`operation ${k + 1}: ${what} goes at 0 to ${max}, not ${JSON.stringify(at)}`);
    return at;
  };

  ops.forEach((o, k) => {
    switch (o?.op) {
      case 'set': {
        const was = 'was' in o && o.was !== undefined;
        const i = rowAt(o.row, k, was);
        const j = col(o.column, k, { row: i, was });
        const value = cell(o.value, k);
        if (was && rows[i][j] !== text(o.was)) {
          throw new TableError(`operation ${k + 1}: row ${i}'s ${columns[j]} is now ${JSON.stringify(rows[i][j])}, not ${JSON.stringify(text(o.was))} as you saw it`, { op: k, row: i, column: columns[j], current: rows[i][j] });
        }
        rows[i][j] = value;
        return;
      }
      case 'insert_row': {
        if (rows.length >= limits.rows) throw new TableError(`operation ${k + 1}: a table has at most ${limits.rows.toLocaleString('en')} rows`);
        const at = place(o.at, rows.length, k, 'a row');
        const row = Array<string>(columns.length).fill('');
        if (o.values !== undefined && (typeof o.values !== 'object' || o.values === null || Array.isArray(o.values))) throw new TableError(`operation ${k + 1}: values are by column, as {"column": "value"}`);
        for (const [c, v] of Object.entries(o.values ?? {}) as [string, CellInput][]) row[col(c, k)] = cell(v, k);
        rows.splice(at, 0, row);
        return;
      }
      case 'delete_row': {
        const was = o.was !== undefined && o.was !== null;
        const i = rowAt(o.row, k, was);
        if (was) {
          if (typeof o.was !== 'object' || Array.isArray(o.was)) throw new TableError(`operation ${k + 1}: was is the row as you saw it, by column`);
          const differs = (Object.entries(o.was!) as [string, CellInput][]).some(([c, v]) => { const j = columns.indexOf(c); return j < 0 || rows[i][j] !== text(v); });
          if (differs) throw new TableError(`operation ${k + 1}: row ${i} is not as you saw it now`, { op: k, row: i, current: rowObject(now, i) });
        }
        rows.splice(i, 1);
        return;
      }
      case 'add_column': {
        if (columns.length >= limits.columns) throw new TableError(`operation ${k + 1}: a table has at most ${limits.columns} columns`);
        const name = newName(o.name, k);
        const at = place(o.at, columns.length, k, 'a column');
        columns.splice(at, 0, name);
        for (const r of rows) r.splice(at, 0, '');
        return;
      }
      case 'rename_column': {
        const j = col(o.from, k);
        if (o.to === o.from) return;
        columns[j] = newName(o.to, k);
        return;
      }
      case 'delete_column': {
        const j = col(o.name, k);
        columns.splice(j, 1);
        for (const r of rows) r.splice(j, 1);
        return;
      }
      default:
        throw new TableError(`operation ${k + 1}: op is one of ${TABLE_OPS.join(', ')}`);
    }
  });
  return now;
}

/** What reading a table gives: its columns (those asked for), its rows that match, each with its index, and how many there are. */
export interface TableRead {
  columns: string[];
  rows: { row: number; values: Record<string, string> }[];
  /** Rows in the table. */
  total: number;
  /** Rows that match `where` (all of them, without one). */
  matched: number;
  offset: number;
}

/** At most this many rows in one read. */
export const READ_MAX = 1000;

/**
 * Rows of `t`: those whose cells equal each of `where` (as text), with only `columns` (else all),
 * from `offset` (0), `limit` of them (100, at most READ_MAX). Each row keeps its index in the
 * table, which an edit names it by.
 */
export function readTable(t: Table, q: { where?: Record<string, CellInput> | null; columns?: string[] | null; offset?: number | null; limit?: number | null } = {}): TableRead {
  const known = (c: string) => { if (!t.columns.includes(c)) throw new TableError(`there is no column ${JSON.stringify(c)}; the columns are ${t.columns.map((x) => JSON.stringify(x)).join(', ') || 'none'}`); return t.columns.indexOf(c); };
  const filters = Object.entries(q.where ?? {}).map(([c, v]) => [known(c), text(v)] as const);
  const shown = q.columns?.length ? q.columns.map((c) => [c, known(c)] as const) : t.columns.map((c, j) => [c, j] as const);
  const offset = Math.max(0, Math.trunc(Number(q.offset ?? 0)) || 0);
  const limit = Math.min(Math.max(Math.trunc(Number(q.limit ?? 100)) || 100, 1), READ_MAX);
  const matching: number[] = [];
  t.rows.forEach((r, i) => { if (filters.every(([j, v]) => r[j] === v)) matching.push(i); });
  return {
    columns: shown.map(([c]) => c),
    rows: matching.slice(offset, offset + limit).map((i) => ({ row: i, values: Object.fromEntries(shown.map(([c, j]) => [c, t.rows[i][j]])) })),
    total: t.rows.length,
    matched: matching.length,
    offset,
  };
}
