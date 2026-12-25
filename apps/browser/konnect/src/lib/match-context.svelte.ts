/**
 * Show context: the conversation around a message of a list, one row of Activity's grid under it
 * (MatchContext.svelte), as Search has under a result and a message's replies under a reply. Which
 * are open is the list's own; what is read is the person's Activity store's, so each is read once.
 */
import { tick } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { GridRow } from './activity-grid.ts';
import type { ActivityStore } from './activity-store.svelte.ts';

/** How reading a context went: `gone` when konnect no longer gives the message there. */
export type ContextState = 'reading' | 'ready' | 'gone' | 'failed';

/** The id of a message's context on the page: a reply's apart from a result's, which it may be shown over. */
export const contextId = (row: Pick<GridRow, 'kind' | 'anchor'>) => `ctx-${row.kind === 'answer' ? 'answer-' : ''}${row.anchor}`;

export class MatchContexts {
  private readonly opened = new SvelteMap<string, ContextState>();
  constructor(private readonly store: () => ActivityStore) {}

  /** Whether a message's context is open, and how its reading went. */
  state(message: string): ContextState | undefined { return this.opened.get(message); }

  /** Opens a message's context, or closes it. Opened by the keyboard (`e`, a click of no pointer), its card takes the focus once it is drawn. */
  async toggle(row: GridRow, e?: MouseEvent) {
    const id = row.anchor;
    if (this.opened.has(id)) { this.opened.delete(id); return; }
    await this.read(row);
    if (e?.detail !== 0) return;
    await tick();
    document.querySelector<HTMLElement>(`#${CSS.escape(contextId(row))} [data-card="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }

  private async read(row: GridRow) {
    const s = this.store();
    if (s.stretchOf(row)) { this.opened.set(row.anchor, 'ready'); return; }
    this.opened.set(row.anchor, 'reading');
    let said: ContextState;
    try { said = (await s.seed(row)) ? 'ready' : 'gone'; } catch { said = 'failed'; }
    if (this.opened.has(row.anchor)) this.opened.set(row.anchor, said);
  }
}
