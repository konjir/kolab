<!--
  A team's table artifact, open (docs/plans/konnect-artifacts.md, "Tables"): its grid (TableGrid),
  editable at its latest version by whoever may edit it, each cell kept one edit
  (konjir_edit_table, over POST …/table) with what the cell held when it was opened.

  It is not drawn again for each version: when the artifact has a new one (an edit here, or anyone's,
  which artifactQuery reads every few seconds while a table is open), the new version's text is read
  and the grid shows it, an open cell staying open with what was typed. An edit shows at once, and
  the version it made once it is read; edits made one after another are sent one after another.
-->
<script lang="ts">
  import { useQueryClient } from '@tanstack/svelte-query';
  import { applyOps, tableFromCsv, TableError, type Table, type TableOp } from '@konjir/artifacts/table';
  import { ArtifactHttpError, type Artifact } from './api.ts';
  import { artifactsHost } from './context.ts';
  import type { EditOutcome } from './grid.ts';
  import { changed } from './queries.svelte.ts';
  import TableGrid from './TableGrid.svelte';
  import { textOnce } from './text.ts';

  interface Props {
    artifact: Artifact;
    /** The version's text once it is read, for Copy. */
    text?: string;
  }
  let { artifact, text = $bindable() }: Props = $props();
  const host = artifactsHost();
  const qc = useQueryClient();

  let table = $state<Table>();
  let problem = $state('');
  /** Edits sent and not yet answered: while there are any, a version read doesn't replace what they show. */
  let pending = $state(0);
  /** The version shown, so an older one read late never replaces a newer one. Not reactive: only the effect below reads and writes it. */
  let shown = 0;
  let shownId = '';

  const latest = $derived(artifact.version.n === artifact.latest_version);
  const editable = $derived(artifact.can_edit && latest);

  $effect(() => {
    const id = artifact.id;
    const n = artifact.version.n;
    const waiting = pending;
    if (id !== shownId) { shownId = id; shown = 0; table = undefined; }
    if (waiting > 0 || n === shown) return;
    let live = true;
    textOnce(host.api.contentUrl(id, n), () => host.api.text(id, n)).then((t) => {
      // Read late: a newer one is shown, or edits are on their way.
      if (!live || id !== shownId || n < shown || pending > 0) return;
      try {
        table = tableFromCsv(t);
        text = t;
        shown = n;
        problem = '';
      } catch (e) { problem = (e as Error).message; }
    }, (e: unknown) => { if (live) problem = e instanceof Error ? e.message : String(e); });
    return () => { live = false; };
  });

  /** Edits are sent one after another, each as soon as the one before is answered. */
  let queue: Promise<unknown> = Promise.resolve();

  function edit(ops: TableOp[]): Promise<EditOutcome> {
    const before = table;
    if (!before) return Promise.resolve({ problem: 'The table is still being read.' });
    // Shown at once; the version it makes replaces it once read.
    // Shown without its `was`: whether what it was made from has changed is the server's to say.
    try { table = applyOps(before, ops.map((op) => ({ ...op, was: undefined }) as TableOp)); } catch (e) {
      return Promise.resolve({ problem: e instanceof TableError ? e.message : String(e) });
    }
    pending += 1;
    const id = artifact.id;
    const run = queue.then(async (): Promise<EditOutcome> => {
      try {
        await host.api.editTable(id, ops);
        return undefined;
      } catch (e) {
        // Not kept: what is there now is read again, and shown.
        shown = 0;
        if (e instanceof ArtifactHttpError && e.conflict) return { conflict: e.conflict };
        return { problem: e instanceof Error ? e.message : String(e) };
      } finally {
        // The new version read, then shown: what was sent is shown until then.
        await changed(qc, host.team).catch(() => undefined);
        pending -= 1;
      }
    });
    queue = run.catch(() => undefined);
    return run;
  }

  const note = $derived(
    !latest ? `v${artifact.version.n} of ${artifact.latest_version}: an older version, which can't be edited. Go to the latest to edit.`
    : !artifact.can_edit ? `View only: ${artifact.edit === 'members' ? 'only whoever can send in its conversation' : `only ${host.nameOf(artifact.made_by)}, their owner and the team's owner`} can edit it.`
    : undefined);
</script>

{#if table}
  <TableGrid {table} {editable} onEdit={edit} confirm={(q) => host.ask(q)} {note} />
{:else if problem}
  <p class="state ka-problem" role="alert">Couldn't read it: {problem}</p>
{:else}
  <p class="state" role="status">Reading…</p>
{/if}

<style>
  .state { margin: 0; padding: 24px; color: var(--ink-muted); text-align: center; }
  .state.ka-problem { color: var(--boundary); }
</style>
