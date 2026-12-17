/**
 * What Activity's grid keeps of a team while the app is open (docs/plans/konnect-activity-grid.md),
 * apart from its rows (an infinite query, keys.activity): every message its rows have loaded, by id,
 * shared by every row of the conversation; each conversation's loaded stretches (activity-grid.ts's
 * Piece); and what each row shows and where it was scrolled to, kept while its DOM is let go and
 * while the person is in a conversation it opened. Loads more of a stretch at either end through the
 * conversation's own list, one load per conversation and side at a time.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { VirtualItem } from '@tanstack/virtual-core';
import { conversationPage, toMsg, type KonnectApi, type Msg, type PageAt } from '@konjir/konnect-client';
import type { ActivityRow } from '@konjir/types';
import { addPiece, convKey, convOf, grow, overlaps, pieceWith, shownSpan, type ConvKey, type Edge, type Piece } from './activity-grid.ts';

/** What a row shows of its stretch (from and to, activity-grid.ts's shownSpan), and which of its cards are opened whole. */
export interface RowView { from?: string; to?: string; open?: string[] }
/** Where a row was scrolled to: the card at its left edge, and how far past that card's start. */
export interface RowPos { id: string; dx: number }

export class ActivityStore {
  /** Every message loaded, by id. */
  readonly messages = new SvelteMap<string, Msg>();
  /** Each conversation's loaded stretches. */
  readonly stretches = new SvelteMap<ConvKey, Piece[]>();
  /** What each row shows, by row id. */
  readonly views = new SvelteMap<string, RowView>();
  /** Where each row was scrolled to, by row id: read as a row is drawn again, not drawn from. */
  readonly positions = new Map<string, RowPos>();
  /** Messages that came in live, at a stretch's newest end, for a moment: they slide in. */
  readonly arrived = new SvelteSet<string>();
  /** Loads under way, `<conversation><` toward older and `<conversation>>` toward newer. */
  readonly loading = new SvelteSet<string>();
  /** The grid's own scroll, kept for coming back to it. */
  scrollTop = 0;
  measurements: VirtualItem[] | undefined;

  constructor(private readonly api: () => Promise<KonnectApi>) {}

  /** The stretch that holds a row's anchor. */
  stretchOf(row: Pick<ActivityRow, 'conversation' | 'anchor'>): Piece | undefined {
    return pieceWith(this.stretches.get(convKey(row.conversation)), row.anchor);
  }

  private remember(messages: Msg[]) {
    for (const m of messages) {
      const had = this.messages.get(m.id);
      if (!had || JSON.stringify(had) !== JSON.stringify(m)) this.messages.set(m.id, m);
    }
  }

  private add(conv: ConvKey, piece: Piece, live = false) {
    const before = this.stretches.get(conv) ?? [];
    const after = addPiece(before, piece);
    // At a stretch's newest end, what wasn't there before came in live: it slides in.
    if (live) {
      const had = before.find((p) => overlaps(p, piece));
      const joined = pieceWith(after, piece.ids[0]!);
      if (had && joined && (had.newer === null || 'around' in had.newer)) for (const id of joined.ids) { if (id > had.ids[0]!) this.arrive(id); else break; }
    }
    this.stretches.set(conv, after);
  }

  private arrive(id: string) {
    this.arrived.add(id);
    setTimeout(() => this.arrived.delete(id), 1200);
  }

  /**
   * The rows' windows, as Activity's query read them (each its stretch), `live` when re-read after
   * a change. A stretch that was at its conversation's newest end and that no window read now
   * reaches there may have more since: its newer end is read again around its newest, when a row
   * shows it.
   */
  addRows(rows: readonly ActivityRow[], live: boolean) {
    const fresh = new Set<ConvKey>();
    for (const r of rows) {
      if (!r.window) continue;
      const conv = convKey(r.conversation);
      const msgs = r.window.messages.map(toMsg);
      this.remember(msgs);
      const piece: Piece = { ids: msgs.map((m) => m.id), newer: r.window.newer ? { cursor: r.window.newer } : null, older: r.window.next ? { cursor: r.window.next } : null };
      if (piece.newer === null) fresh.add(conv);
      this.add(conv, piece, live);
    }
    if (!live) return;
    for (const [conv, pieces] of this.stretches) {
      if (fresh.has(conv)) continue;
      if (pieces.some((p) => p.newer === null)) this.stretches.set(conv, pieces.map((p) => (p.newer === null ? { ...p, newer: { around: p.ids[0]! } } : p)));
    }
  }

  /** Whether a row's stretch is loading toward `side`. */
  isLoading(row: Pick<ActivityRow, 'conversation'>, side: 'newer' | 'older') {
    return this.loading.has(`${convKey(row.conversation)}${side === 'older' ? '<' : '>'}`);
  }

  /**
   * Shows more of a row's stretch toward `side`: what it holds already, else the next page of the
   * conversation that way, read once for every row of it. The row's span keeps to ROW_CAP.
   */
  async more(row: Pick<ActivityRow, 'id' | 'conversation' | 'anchor'>, side: 'newer' | 'older'): Promise<void> {
    const s = this.stretchOf(row);
    if (!s) return;
    const view = this.views.get(row.id) ?? {};
    const span = shownSpan(s.ids, view.from, view.to);
    const inside = side === 'newer' ? span[0] > 0 : span[1] < s.ids.length - 1;
    if (inside) { this.views.set(row.id, { ...view, ...grow(s.ids, span, side) }); return; }
    const edge: Edge = side === 'newer' ? s.newer : s.older;
    if (!edge) return;
    const conv = convKey(row.conversation);
    const key = `${conv}${side === 'older' ? '<' : '>'}`;
    if (this.loading.has(key)) return;
    this.loading.add(key);
    try {
      const { kind, name } = convOf(conv);
      const at: PageAt = 'cursor' in edge ? { cursor: edge.cursor } : { around: edge.around };
      const page = await conversationPage(await this.api(), kind, name, at);
      this.remember(page.messages);
      const ids = page.messages.map((m) => m.id);
      const now = this.stretchOf(row);
      if (!now) return;
      let piece: Piece;
      if ('around' in edge) piece = { ids, newer: page.newer ? { cursor: page.newer } : null, older: page.next ? { cursor: page.next } : null };
      // A page from a cursor runs on from the stretch's end, with nothing between: one stretch.
      else if (side === 'older') piece = { ids: [...now.ids, ...ids], newer: now.newer, older: page.next ? { cursor: page.next } : null };
      else piece = { ids: [...ids, ...now.ids], newer: page.newer ? { cursor: page.newer } : null, older: now.older };
      this.add(conv, piece, 'around' in edge);
      const grown = this.stretchOf(row);
      if (grown) {
        const v = this.views.get(row.id) ?? {};
        this.views.set(row.id, { ...v, ...grow(grown.ids, shownSpan(grown.ids, v.from, v.to), side) });
      }
    } catch {
      // Left as it was: the next scroll there asks again.
    } finally {
      this.loading.delete(key);
    }
  }

  /** Opens a card whole, or closes it. */
  toggleOpen(rowId: string, id: string) {
    const v = this.views.get(rowId) ?? {};
    const open = new Set(v.open ?? []);
    if (open.has(id)) open.delete(id); else open.add(id);
    this.views.set(rowId, { ...v, open: [...open] });
  }
}

const stores = new Map<string, ActivityStore>();

/** A team's Activity store, kept while the app is open. */
export function activityStore(team: string, api: () => Promise<KonnectApi>): ActivityStore {
  let s = stores.get(team);
  if (!s) { s = new ActivityStore(api); stores.set(team, s); }
  return s;
}
