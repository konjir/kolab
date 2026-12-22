<!--
  A table artifact's grid (docs/plans/konnect-artifacts.md, "Tables"): its columns' names in a header
  that stays at the top, each row's number in a column that stays at the left, scrolling both ways,
  so it works at a phone's width.

  - **Picking and moving.** A click picks a cell, and in a table the person may edit, opens it. Arrows,
    Home and End move; Tab and Shift+Tab run along the row and on to the next; Enter opens the cell
    picked. Open, Enter (Shift+Enter or Alt+Enter, a new line) and Tab keep what was typed and move
    on; Escape leaves it as it was.
  - **Edits.** Each cell kept is one edit (`onEdit`), with what the cell held when it was opened
    (`was`). A row's ⋯ inserts a row above or below or deletes it; a column's ⋯ sorts, renames,
    inserts a column beside it or deletes it; Add row and + (a column) are at the ends.
  - **A row whole.** A row's ⋯, View row (in any table, read-only too), shows it in a dialog, each
    column's name over its value, long ones wrapped (RowDialog.svelte); its arrows step through the
    rows in the grid's order without closing it. In a table the person may edit it is a form, saved
    as one edit.
  - **Sorting** is the view's alone, never saved: a heading pressed sorts up, then down, then not.
  - **When the table changes** under an open cell (someone else's edit), the cell stays open with what
    was typed. Kept, an edit whose cell changed meanwhile is a conflict: the grid says what is there
    now, and the person keeps theirs or takes it.
  - Without `onEdit` (or `editable` false) it is read-only: picking, moving and sorting alone.

  The first ROWS_SHOWN rows are drawn, then Show more: a table holds up to 10,000.
-->
<script module lang="ts">
  /** Puts the focus in a column's name as it opens, all of it chosen. */
  function focusInput(node: HTMLInputElement) {
    node.focus();
    node.select();
  }
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { rowObject, type Table, type TableOp } from '@konjir/artifacts/table';
  import Glyph from './Glyph.svelte';
  import { freshColumn, moved, nextSort, rowOrder, type EditOutcome, type Move, type Sort } from './grid.ts';
  import Menu from './Menu.svelte';
  import RowDialog from './RowDialog.svelte';

  interface Props {
    table: Table;
    editable?: boolean;
    /** Applies an edit; resolves once it is kept, or with why it wasn't. */
    onEdit?: (ops: TableOp[]) => Promise<EditOutcome>;
    /** Asks before deleting a column; true for yes. */
    confirm?: (q: { title: string; message: string; yes: string }) => Promise<boolean>;
    /** Said under the grid (who may edit, an older version). */
    note?: string;
  }
  let { table, editable = false, onEdit, confirm, note }: Props = $props();
  const canEdit = $derived(editable && !!onEdit);

  const ROWS_SHOWN = 200;
  let shownRows = $state(ROWS_SHOWN);
  let sort = $state<Sort>(null);
  const order = $derived(rowOrder(table, sort));
  const visible = $derived(order.slice(0, shownRows));

  /** The cell picked: its row's index in the table, and its column's name. */
  let active = $state<{ row: number; column: string } | null>(null);
  /** The cell open, and what it held when opened; `draft`, what is typed. */
  let editing = $state<{ row: number; column: string; seen: string } | null>(null);
  let draft = $state('');
  /** A column being named: an existing one (`from`) or a new one at `at`; `nameDraft`, what is typed. */
  let naming = $state<{ from?: string; at: number } | null>(null);
  let nameDraft = $state('');
  let conflict = $state<{ row: number; column: string; mine: string; current: string | null } | null>(null);
  let problem = $state('');
  let busy = $state(false);
  let root = $state<HTMLElement>();
  /** The row shown whole in the dialog, by its index in the table. */
  let viewing = $state<number | null>(null);

  /** Keeps an edit from the row dialog, which says itself what came of it. */
  async function saveRow(ops: TableOp[]): Promise<EditOutcome> {
    const out = await apply(ops);
    problem = '';
    return out;
  }

  /** Closes the row dialog, and picks a cell of the row it last showed, drawing it if it isn't yet. */
  function closeRow() {
    const r = viewing;
    viewing = null;
    if (r === null || r >= table.rows.length || !table.columns.length) return;
    const i = order.indexOf(r);
    if (i >= shownRows) shownRows = Math.ceil((i + 1) / ROWS_SHOWN) * ROWS_SHOWN;
    active = { row: r, column: active?.column && table.columns.includes(active.column) ? active.column : table.columns[0] };
    void focusCell(active.row, active.column);
  }

  const valueAt = (row: number, column: string) => {
    const j = table.columns.indexOf(column);
    return j >= 0 && row < table.rows.length ? table.rows[row][j] : undefined;
  };

  async function apply(ops: TableOp[]): Promise<EditOutcome> {
    if (!onEdit) return;
    problem = '';
    busy = true;
    try {
      const out = await onEdit(ops);
      if (out?.problem) problem = out.problem;
      return out;
    } finally { busy = false; }
  }

  async function focusCell(row: number, column: string) {
    await tick();
    root?.querySelector<HTMLElement>(`[data-cell="${row}:${CSS.escape(column)}"]`)?.focus();
  }

  function pick(row: number, column: string, open = canEdit) {
    if (editing && (editing.row !== row || editing.column !== column)) void keep();
    active = { row, column };
    if (open && canEdit) openCell(row, column);
    else void focusCell(row, column);
  }

  function openCell(row: number, column: string, typed?: string) {
    const seen = valueAt(row, column);
    if (seen === undefined || !canEdit) return;
    active = { row, column };
    editing = { row, column, seen };
    draft = typed ?? seen;
  }

  /**
   * Keeps what was typed in the open cell, as one edit; then, given a move (Enter, Tab), moves on.
   * Without one (the focus went elsewhere), the focus is left where it went.
   */
  async function keep(then?: Move) {
    const e = editing;
    if (!e) return;
    const value = draft;
    editing = null;
    if (then) go(then, e);
    if (value === e.seen) return;
    const out = await apply([{ op: 'set', row: e.row, column: e.column, value, was: e.seen }]);
    if (out?.conflict) conflict = { row: e.row, column: e.column, mine: value, current: typeof out.conflict.current === 'string' ? out.conflict.current : null };
  }

  function cancel() {
    const e = editing;
    editing = null;
    if (e) void focusCell(e.row, e.column);
  }

  function go(move: Move, from = active) {
    if (!from || !visible.length || !table.columns.length) return;
    const at = { r: Math.max(visible.indexOf(from.row), 0), c: Math.max(table.columns.indexOf(from.column), 0) };
    const to = moved(at, move, visible.length, table.columns.length);
    active = { row: visible[to.r], column: table.columns[to.c] };
    void focusCell(active.row, active.column);
  }

  function onGridKey(e: KeyboardEvent) {
    if (editing || naming || !active) return;
    const keys: Record<string, Move> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Home: 'home', End: 'end' };
    if (keys[e.key]) { e.preventDefault(); go(keys[e.key]); return; }
    if (e.key === 'Tab') {
      // Tab leaves the grid at its last cell, as it would anywhere.
      const at = { r: visible.indexOf(active.row), c: table.columns.indexOf(active.column) };
      const last = e.shiftKey ? at.r <= 0 && at.c <= 0 : at.r >= visible.length - 1 && at.c >= table.columns.length - 1;
      if (last) return;
      e.preventDefault();
      go(e.shiftKey ? 'previous' : 'next');
      return;
    }
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); openCell(active.row, active.column); return; }
    // Typing on a picked cell starts it afresh, as a spreadsheet does.
    if (canEdit && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openCell(active.row, active.column, e.key); }
  }

  function onEditorKey(e: KeyboardEvent) {
    // The grid's own keys are for a cell picked, not one open: none of these goes on to it.
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); cancel(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); void keep('down'); return; }
    if (e.key === 'Tab') { e.preventDefault(); void keep(e.shiftKey ? 'previous' : 'next'); }
  }

  /** Puts the caret at the end of a cell opened, and the focus in it. */
  function editor(node: HTMLTextAreaElement) {
    node.focus();
    node.setSelectionRange(node.value.length, node.value.length);
  }

  // ---- Rows and columns

  async function addRow(at = table.rows.length) {
    const out = await apply([{ op: 'insert_row', at }]);
    if (out?.conflict || out?.problem) return;
    sort = null;
    if (table.columns.length) { active = { row: at, column: table.columns[0] }; openCell(at, table.columns[0]); }
  }

  async function deleteRow(row: number) {
    if (editing?.row === row) editing = null;
    const out = await apply([{ op: 'delete_row', row, was: rowObject(table, row) }]);
    if (out?.conflict) problem = `Row ${row + 1} changed since you saw it, so it wasn't deleted: it is shown as it is now.`;
    else if (active?.row === row) active = null;
  }

  function startNaming(o: { from?: string; at: number }) {
    naming = o;
    nameDraft = o.from ?? freshColumn(table);
  }

  async function keepName() {
    const n = naming;
    if (!n) return;
    naming = null;
    const name = nameDraft.trim() ? nameDraft : '';
    if (!name || name === n.from) return;
    if (n.from !== undefined) {
      const out = await apply([{ op: 'rename_column', from: n.from, to: name }]);
      if (!out?.problem && !out?.conflict && sort?.column === n.from) sort = { ...sort, column: name };
    } else await apply([{ op: 'add_column', name, at: n.at }]);
  }

  function onNameKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); naming = null; }
    if (e.key === 'Enter') { e.preventDefault(); void keepName(); }
  }

  async function deleteColumn(column: string) {
    if (table.columns.length <= 1) { problem = 'A table keeps at least one column.'; return; }
    if (confirm && !(await confirm({ title: `Delete the column ${column}?`, message: 'Its cells go from the table. Earlier versions keep them.', yes: 'Delete' }))) return;
    if (editing?.column === column) editing = null;
    await apply([{ op: 'delete_column', name: column }]);
    if (sort?.column === column) sort = null;
  }

  // ---- A conflict: keep theirs, or put mine over it.

  async function keepMine() {
    const c = conflict;
    if (!c) return;
    conflict = null;
    if (c.current === null) return;
    // Over what the conflict said is there now, which the grid may not show yet.
    const out = await apply([{ op: 'set', row: c.row, column: c.column, value: c.mine, was: c.current }]);
    if (out?.conflict) conflict = { ...c, current: typeof out.conflict.current === 'string' ? out.conflict.current : null };
  }

  const sortWords = (column: string) => (sort?.column !== column ? 'none' : sort.dir === 1 ? 'ascending' : 'descending');
</script>

<div class="kt" data-testid="table-grid" data-editable={canEdit} data-rows={table.rows.length} data-busy={busy}>
  {#if conflict}
    {@const c = conflict}
    <div class="kt-bar conflict" role="alert" data-testid="table-conflict">
      <span>
        {#if c.current === null}Row {c.row + 1}'s {c.column} is gone: someone changed the table while you edited it.
        {:else}Someone changed row {c.row + 1}'s <strong>{c.column}</strong> while you edited it: it is now <q data-testid="table-conflict-current">{c.current}</q>. Yours: <q>{c.mine}</q>.{/if}
      </span>
      <span class="kt-actions">
        {#if c.current !== null}<button type="button" class="kb fill small" onclick={() => void keepMine()} data-testid="table-keep-mine">Keep yours</button>{/if}
        <button type="button" class="kb line small" onclick={() => { conflict = null; }} data-testid="table-take-theirs">{c.current === null ? 'OK' : 'Take theirs'}</button>
      </span>
    </div>
  {/if}
  {#if problem}<p class="kt-bar ka-problem" role="alert" data-testid="table-problem">{problem}</p>{/if}

  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div class="scroll" bind:this={root} role="grid" aria-label="Table" aria-rowcount={table.rows.length + 1} aria-colcount={table.columns.length + 1} tabindex="-1" onkeydown={onGridKey}>
    <div class="row head" role="row">
      <div class="corner" role="columnheader" aria-label="Row"></div>
      {#each table.columns as column, j (column)}
        <div class="th" role="columnheader" aria-sort={sortWords(column)} data-testid="table-column" data-column={column}>
          {#if naming?.from === column}
            <input class="name-input" aria-label="Column name" bind:value={nameDraft} onkeydown={onNameKey} onblur={() => void keepName()} use:focusInput data-testid="table-column-name" />
          {:else}
            <button type="button" class="th-name" title="Sort by {column}" onclick={() => { sort = nextSort(sort, column); }} data-testid="table-sort">
              <span class="label">{column}</span>
              {#if sort?.column === column}<span class="dir" aria-hidden="true">{sort.dir === 1 ? '▲' : '▼'}</span>{/if}
            </button>
            <Menu label="Column {column}" testid="table-column-menu" align={j === 0 ? 'start' : 'end'} class="th-menu">
              {#snippet button()}<Glyph name="down" size={14} />{/snippet}
              {#snippet children(close)}
                <button type="button" class="ka-item" onclick={() => { close(); sort = { column, dir: 1 }; }} data-testid="table-sort-up"><Glyph name="sort" />Sort A to Z</button>
                <button type="button" class="ka-item" onclick={() => { close(); sort = { column, dir: -1 }; }} data-testid="table-sort-down"><Glyph name="sort" />Sort Z to A</button>
                {#if sort}<button type="button" class="ka-item" onclick={() => { close(); sort = null; }}>Unsorted</button>{/if}
                {#if canEdit}
                  <div class="ka-sep"></div>
                  <button type="button" class="ka-item" onclick={() => { close(); startNaming({ from: column, at: j }); }} data-testid="table-rename-column">Rename</button>
                  <button type="button" class="ka-item" onclick={() => { close(); startNaming({ at: j }); }} data-testid="table-insert-column-left">Insert a column left</button>
                  <button type="button" class="ka-item" onclick={() => { close(); startNaming({ at: j + 1 }); }} data-testid="table-insert-column-right">Insert a column right</button>
                  <div class="ka-sep"></div>
                  <button type="button" class="ka-item ka-danger" onclick={() => { close(); void deleteColumn(column); }} data-testid="table-delete-column"><Glyph name="delete" />Delete column</button>
                {/if}
              {/snippet}
            </Menu>
          {/if}
        </div>
      {/each}
      {#if canEdit}
        <div class="th add" role="columnheader">
          {#if naming && naming.from === undefined}
            <input class="name-input" aria-label="New column's name" bind:value={nameDraft} onkeydown={onNameKey} onblur={() => void keepName()} use:focusInput data-testid="table-new-column-name" />
          {:else}
            <button type="button" class="ka-tool" aria-label="Add a column" title="Add a column" onclick={() => startNaming({ at: table.columns.length })} data-testid="table-add-column"><Glyph name="add" size={16} /></button>
          {/if}
        </div>
      {/if}
    </div>

    {#each visible as row (row)}
      <div class="row" role="row" data-testid="table-row" data-row={row}>
        <div class="rn" role="rowheader">
          <span class="n">{row + 1}</span>
          <Menu label="Row {row + 1}" testid="table-row-menu" align="start" class="rn-menu">
            {#snippet button()}<Glyph name="more" size={14} />{/snippet}
            {#snippet children(close)}
              <button type="button" class="ka-item" onclick={() => { close(); if (editing) void keep(); viewing = row; }} data-testid="table-view-row"><Glyph name="expand" />View row</button>
              {#if canEdit}
                <div class="ka-sep"></div>
                <button type="button" class="ka-item" onclick={() => { close(); void addRow(row); }} data-testid="table-insert-above">Insert a row above</button>
                <button type="button" class="ka-item" onclick={() => { close(); void addRow(row + 1); }} data-testid="table-insert-below">Insert a row below</button>
                <div class="ka-sep"></div>
                <button type="button" class="ka-item ka-danger" onclick={() => { close(); void deleteRow(row); }} data-testid="table-delete-row"><Glyph name="delete" />Delete row</button>
              {/if}
            {/snippet}
          </Menu>
        </div>
        {#each table.columns as column, j (column)}
          {@const open = editing?.row === row && editing.column === column}
          {@const picked = active?.row === row && active.column === column}
          {#if open}
            <div class="td open" role="gridcell" aria-selected="true" data-testid="table-cell" data-row={row} data-column={column}>
              <textarea class="cell-input" rows="1" aria-label="{column}, row {row + 1}" bind:value={draft} onkeydown={onEditorKey} onblur={() => void keep()} use:editor data-testid="table-cell-input"></textarea>
            </div>
          {:else}
            <!-- A cell: picked by a click, by keys once the grid has the focus. -->
            <div class="td" class:picked role="gridcell" tabindex={picked || (!active && row === visible[0] && j === 0) ? 0 : -1} aria-selected={picked}
              data-testid="table-cell" data-row={row} data-column={column} data-cell="{row}:{column}"
              onclick={() => pick(row, column)} onkeydown={() => undefined}>{table.rows[row][j]}</div>
          {/if}
        {/each}
        {#if canEdit}<div class="td filler" role="presentation"></div>{/if}
      </div>
    {/each}
  </div>

  <div class="foot">
    {#if canEdit}<button type="button" class="kb line small" disabled={busy} onclick={() => void addRow()} data-testid="table-add-row"><Glyph name="add" size={14} />Add row</button>{/if}
    {#if order.length > shownRows}
      <button type="button" class="kb line small" onclick={() => { shownRows += ROWS_SHOWN; }} data-testid="table-show-more">Show {Math.min(ROWS_SHOWN, order.length - shownRows)} more</button>
    {/if}
    <span class="count">{table.rows.length.toLocaleString()} {table.rows.length === 1 ? 'row' : 'rows'} · {table.columns.length} {table.columns.length === 1 ? 'column' : 'columns'}{sort ? ` · sorted by ${sort.column} here only` : ''}</span>
    {#if note}<span class="note" data-testid="table-note">{note}</span>{/if}
  </div>
</div>

<RowDialog {table} {order} row={viewing} onClose={closeRow} onStep={(r) => { viewing = r; }} onSave={canEdit ? saveRow : undefined} {confirm} />


<style>
  .kt { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--surface); }
  .kt-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 0; padding: 8px 12px; border-bottom: 1px solid var(--line); font-size: var(--fs-sm); }
  .kt-bar.conflict { background: var(--accent-soft); }
  .kt-bar q { font-weight: 700; }
  .kt-actions { display: inline-flex; gap: 6px; margin-left: auto; }
  /* Scrolled to, a cell is clear of the header and the rows' numbers, which stay over it. */
  .scroll { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; scroll-padding: 36px 0 0 52px; font-size: var(--fs-sm); outline: none; }
  .row { display: flex; width: max-content; min-width: 100%; }
  .head { position: sticky; top: 0; z-index: 3; }
  .th, .corner, .rn, .td { box-sizing: border-box; flex: none; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); }
  .corner, .rn { position: sticky; left: 0; z-index: 2; width: 52px; background: var(--surface-raised, var(--surface)); }
  .head .corner { z-index: 4; }
  /* A row's number cell, sticky, is a layer of its own: while its menu is open it goes over the
     rows below it and the header, or they would cover the menu. */
  .rn:has(:global(.pop)) { z-index: 5; }
  .th { display: flex; align-items: center; width: 160px; min-height: 36px; background: var(--surface-raised, var(--surface)); font-weight: 700; }
  .th.add { width: 48px; justify-content: center; }
  .th-name { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; height: 100%; min-height: 36px; padding: 0 4px 0 10px; border: 0; background: none; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
  .th-name .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dir { font-size: 10px; color: var(--accent); }
  .th :global(.th-menu) { min-width: 28px; padding: 0 4px; }
  .rn { display: flex; align-items: center; justify-content: space-between; padding-left: 8px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
  .rn :global(.rn-menu) { min-width: 24px; padding: 0 2px; opacity: 0.5; }
  .rn:hover :global(.rn-menu), .rn :global(.rn-menu[aria-expanded='true']) { opacity: 1; }
  .td { width: 160px; min-height: 34px; padding: 7px 10px; overflow: hidden; text-overflow: ellipsis; white-space: pre; cursor: default; outline: none; }
  .td.filler { width: 48px; }
  .td.picked { box-shadow: inset 0 0 0 2px var(--accent); }
  .td.open { padding: 0; box-shadow: inset 0 0 0 2px var(--accent); background: var(--surface-raised, var(--surface)); }
  .cell-input { display: block; box-sizing: border-box; width: 100%; height: 100%; min-height: 34px; margin: 0; padding: 7px 10px; border: 0; background: none; color: var(--ink); font: inherit; resize: none; outline: none; }
  .name-input { flex: 1; min-width: 0; height: 30px; margin: 3px; padding: 0 6px; border: 1px solid var(--accent); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); font: inherit; }
  .foot { flex: none; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 12px; border-top: 1px solid var(--line); font-size: var(--fs-xs); color: var(--ink-muted); }
  .foot .kb { display: inline-flex; align-items: center; gap: 4px; }
  .count { margin-left: auto; }
  .note { flex-basis: 100%; }
  @media (pointer: coarse) { .td, .th { width: 140px; } .td { min-height: 40px; padding: 10px; } .cell-input { padding: 10px; } }
</style>
