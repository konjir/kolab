<!--
  One row of a table artifact, in a dialog (a row's ⋯, View row): each column's name over its value,
  top to bottom, with room for a long value to wrap and be read whole, as the grid's narrow cells
  can't. The arrows, or ← and → outside a field, step to the row before or after it in the grid's
  order (its sort included) without closing. Escape, Close or a click outside closes it.

  In a table the person may edit (`onSave`), it is a form: each value a field, and Save (or Ctrl or
  ⌘ + Enter) keeps the fields changed as one edit, each against what the form showed (`was`), as a
  cell kept in the grid is. Stepping saves first, and the row stepped to says so (a save that fails
  keeps the form where it is); closing with changes unsaved asks before dropping
  them. A field someone else changed meanwhile is a conflict: the form says what is there now, keeps
  what was typed, and Save again puts it over theirs. A field not touched follows the table as it
  changes; a row deleted under the form closes it.
-->
<script lang="ts">
  import type { Table, TableOp } from '@konjir/artifacts/table';
  import Glyph from './Glyph.svelte';
  import type { EditOutcome } from './grid.ts';

  interface Props {
    table: Table;
    /** The rows' indexes in the order the grid shows them, which stepping follows. */
    order: number[];
    /** The row shown, by its index in the table; null, the dialog is closed. */
    row: number | null;
    onClose: () => void;
    /** Moves to another row, by its index in the table. */
    onStep: (row: number) => void;
    /** Keeps an edit, in a table the person may edit; resolves once kept, or with why it wasn't. */
    onSave?: (ops: TableOp[]) => Promise<EditOutcome>;
    /** Asks before dropping changes unsaved; true for yes. */
    confirm?: (q: { title: string; message: string; yes: string }) => Promise<boolean>;
  }
  let { table, order, row, onClose, onStep, onSave, confirm }: Props = $props();
  let dialog = $state<HTMLDialogElement>();

  const at = $derived(row === null ? -1 : order.indexOf(row));
  const before = $derived(at > 0 ? order[at - 1] : undefined);
  const after = $derived(at >= 0 && at < order.length - 1 ? order[at + 1] : undefined);
  const valueOf = (r: number, column: string) => {
    const j = table.columns.indexOf(column);
    return j >= 0 && r < table.rows.length ? table.rows[r][j] : '';
  };

  // ---- The form: for each column, what it showed (`seen`, which a save is checked against) and what is typed.
  type Field = { seen: string; draft: string };
  let fields = $state<Record<string, Field>>({});
  let loaded = $state<number | null>(null);
  let saving = $state(false);
  let problem = $state('');
  let conflict = $state<{ column: string; current: string | null } | null>(null);
  let saved = $state(false);
  /** Said on the row stepped to, when stepping saved the one left: so its fields' changes aren't thought dropped. */
  let carried = $state('');
  let carrying = '';

  const dirty = $derived(Object.values(fields).some((f) => f.draft !== f.seen));
  $effect(() => { if (dirty) carried = ''; });

  // A row loaded afresh; then, as the table changes, each field not touched follows it.
  $effect(() => {
    if (row === null || row >= table.rows.length) { loaded = null; return; }
    if (loaded !== row) {
      fields = Object.fromEntries(table.columns.map((c) => [c, { seen: valueOf(row, c), draft: valueOf(row, c) }]));
      loaded = row;
      problem = '';
      conflict = null;
      saved = false;
      carried = carrying;
      carrying = '';
      return;
    }
    const next: Record<string, Field> = {};
    for (const c of table.columns) {
      const f = fields[c];
      const now = valueOf(row, c);
      next[c] = !f ? { seen: now, draft: now } : f.draft === f.seen && f.seen !== now ? { seen: now, draft: now } : f;
    }
    if (table.columns.length !== Object.keys(fields).length || table.columns.some((c) => next[c] !== fields[c])) fields = next;
  });

  $effect(() => {
    if (!dialog) return;
    if (row !== null && !dialog.open) dialog.showModal();
    if (row === null && dialog.open) dialog.close();
  });
  // Gone from under it (deleted, or the table shrank): nothing to show.
  $effect(() => { if (row !== null && row >= table.rows.length) onClose(); });

  /** Keeps the fields changed as one edit; whether the form may move on. */
  async function save(): Promise<boolean> {
    if (!onSave || row === null || !dirty) return true;
    const r = row;
    const changed = table.columns.filter((c) => fields[c] && fields[c].draft !== fields[c].seen);
    const ops: TableOp[] = changed.map((c) => ({ op: 'set', row: r, column: c, value: fields[c].draft, was: fields[c].seen }));
    saving = true;
    problem = '';
    conflict = null;
    try {
      const out = await onSave(ops);
      if (out?.conflict) {
        const c = out.conflict;
        const column = c.column ?? changed[0];
        const current = typeof c.current === 'string' ? c.current : null;
        conflict = { column, current };
        // Saved again, it goes over what is there now.
        if (current !== null && fields[column]) fields[column] = { ...fields[column], seen: current };
        return false;
      }
      if (out?.problem) { problem = out.problem; return false; }
      // Kept: what was typed is what the table holds.
      for (const c of changed) if (fields[c]) fields[c] = { seen: fields[c].draft, draft: fields[c].draft };
      saved = true;
      return true;
    } finally {
      saving = false;
    }
  }

  async function step(to: number | undefined) {
    if (to === undefined || saving) return;
    const left = row;
    const had = dirty;
    if (!(await save())) return;
    if (had && left !== null) carrying = `Your changes to row ${left + 1} were saved.`;
    onStep(to);
  }

  async function requestClose() {
    if (dirty && row !== null) {
      const drop = confirm ? await confirm({ title: `Drop your changes to row ${row + 1}?`, message: 'They haven\'t been saved.', yes: 'Drop them' }) : true;
      if (!drop) return;
    }
    onClose();
  }

  function revert() {
    for (const c of Object.keys(fields)) fields[c] = { ...fields[c], draft: fields[c].seen };
    problem = '';
    conflict = null;
  }

  // On the window while it is open: an arrow button disabled at the first or last row drops the focus out of the dialog.
  $effect(() => {
    if (row === null) return;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onSave) { e.preventDefault(); void save(); return; }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // Arrows step rows, unless they move in a field.
    if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'ArrowLeft' && before !== undefined) { e.preventDefault(); void step(before); }
    if (e.key === 'ArrowRight' && after !== undefined) { e.preventDefault(); void step(after); }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="ka-row" aria-labelledby="ka-row-title"
  oncancel={(e) => { e.preventDefault(); void requestClose(); }}
  onclose={() => { if (row !== null) onClose(); }}
  onclick={(e) => { if (e.target === dialog) void requestClose(); }}
  data-testid="table-row-dialog" data-row={row} data-dirty={dirty}>
  {#if row !== null && row < table.rows.length && loaded === row}
    <header>
      <button type="button" class="ka-tool" aria-label="Previous row" title={dirty ? 'Save, and go to the previous row (←)' : 'Previous row (←)'} disabled={before === undefined || saving}
        onclick={() => void step(before)} data-testid="table-row-prev"><Glyph name="prev" size={18} /></button>
      <h2 id="ka-row-title">Row {row + 1}</h2>
      <span class="where" data-testid="table-row-position">{at + 1} of {order.length}</span>
      <button type="button" class="ka-tool" aria-label="Next row" title={dirty ? 'Save, and go to the next row (→)' : 'Next row (→)'} disabled={after === undefined || saving}
        onclick={() => void step(after)} data-testid="table-row-next"><Glyph name="next" size={18} /></button>
      <button type="button" class="ka-tool close" aria-label="Close" title="Close" onclick={() => void requestClose()} data-testid="table-row-close"><Glyph name="close" size={18} /></button>
    </header>

    {#if onSave}
      <form class="body" onsubmit={(e) => { e.preventDefault(); void save(); }}>
        {#if conflict}
          <p class="bar conflict" role="alert" data-testid="table-row-conflict">
            {#if conflict.current === null}Someone changed this row while you edited it, so nothing was saved.
            {:else}Someone changed <strong>{conflict.column}</strong> while you edited it: it is now <q data-testid="table-row-conflict-current">{conflict.current}</q>. Yours is kept below: save again to put it over theirs, or Revert.{/if}
          </p>
        {/if}
        {#if problem}<p class="bar ka-problem" role="alert" data-testid="table-row-problem">{problem}</p>{/if}
        {#each table.columns as column (column)}
          {#if fields[column]}
            <label class="field" data-testid="table-row-field" data-column={column} data-changed={fields[column].draft !== fields[column].seen}>
              <span class="name">{column}</span>
              <textarea rows="1" bind:value={fields[column].draft} disabled={saving} data-testid="table-row-input"></textarea>
            </label>
          {/if}
        {/each}
        <footer>
          {#if saved && !dirty}<span class="saved" role="status" data-testid="table-row-saved">Saved</span>
          {:else if carried}<span class="saved" role="status" data-testid="table-row-carried">{carried}</span>{/if}
          <button type="submit" class="kb fill" disabled={!dirty || saving} data-testid="table-row-save">{saving ? 'Saving…' : 'Save'}</button>
          <button type="button" class="kb line" disabled={!dirty || saving} onclick={revert} data-testid="table-row-revert">Revert</button>
        </footer>
      </form>
    {:else}
      <dl class="body">
        {#each table.columns as column, j (column)}
          <div class="field" data-testid="table-row-field" data-column={column}>
            <dt class="name">{column}</dt>
            <dd data-testid="table-row-value">{#if table.rows[row][j]}{table.rows[row][j]}{:else}<span class="empty">Empty</span>{/if}</dd>
          </div>
        {/each}
      </dl>
    {/if}
  {/if}
</dialog>

<style>
  .ka-row { box-sizing: border-box; width: min(640px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .ka-row[open] { display: flex; flex-direction: column; }
  .ka-row::backdrop { background: rgba(10, 9, 6, 0.55); }
  header { flex: none; display: flex; align-items: center; gap: 8px; padding: 12px 12px 12px 8px; border-bottom: 1px solid var(--line); }
  h2 { margin: 0; font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; }
  .where { color: var(--ink-muted); font-size: var(--fs-sm); font-variant-numeric: tabular-nums; }
  .close { margin-left: auto; }
  .body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; margin: 0; padding: 16px 20px 20px; display: flex; flex-direction: column; gap: 14px; }
  .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .name { font-size: var(--fs-sm); font-weight: 600; color: var(--ink-muted); overflow-wrap: anywhere; }
  .field[data-changed='true'] .name::after { content: ' · changed'; font-weight: 400; color: var(--accent); }
  dd, textarea { box-sizing: border-box; margin: 0; padding: 8px 12px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised, var(--surface)); color: var(--ink); font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.5; }
  dd { user-select: text; }
  /* A field grows with what it holds, to a point; then it scrolls. */
  textarea { width: 100%; min-height: 2.75em; max-height: 40vh; field-sizing: content; resize: vertical; }
  textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .empty { color: var(--ink-muted); font-style: italic; }
  .bar { margin: 0; padding: 8px 12px; border-radius: var(--r-md); font-size: var(--fs-sm); }
  .bar.conflict { background: var(--accent-soft); }
  .bar q { font-weight: 700; }
  footer { position: sticky; bottom: -20px; display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin: 0 -20px -20px; padding: 12px 20px; border-top: 1px solid var(--line); background: var(--surface); }
  .saved { margin-right: auto; color: var(--ink-muted); font-size: var(--fs-sm); }
  /* A phone: a sheet over the whole screen. */
  @media (max-width: 600px) {
    .ka-row { width: 100vw; max-width: 100vw; height: 100dvh; max-height: 100dvh; margin: 0; border: 0; border-radius: 0; }
    header { padding-top: max(12px, env(safe-area-inset-top, 0px)); }
    .body { padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px)); }
    footer { bottom: calc(-20px - env(safe-area-inset-bottom, 0px)); margin-bottom: calc(-20px - env(safe-area-inset-bottom, 0px)); padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }
    textarea { font-size: 16px; }
  }
</style>
