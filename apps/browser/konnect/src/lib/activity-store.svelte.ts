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
import { KonnectRefused, conversationPage, toMsg, type KonnectApi, type Msg, type PageAt } from '@konjir/konnect-client';
import type { ActivityRow } from '@konjir/types';
import { DockedReplies } from './reply-dock.svelte.ts';
import { addPiece, convKey, convOf, grow, overlaps, pieceWith, shownSpan, type ConvKey, type Edge, type GridConversation, type GridRow, type Piece } from './activity-grid.ts';

/** What a row shows of its stretch (from and to, activity-grid.ts's shownSpan), and which of its cards are opened whole. */
export interface RowView { from?: string; to?: string; open?: string[] }
/** Where a row was scrolled to: the card at its left edge, and how far past that card's start. */
export interface RowPos { id: string; dx: number }

/** The lists, other than the grid, a message is answered from. */
export type ReplyPlace = 'search' | 'replies' | 'capped';

export class ActivityStore {
  /** Every message loaded, by id. */
  readonly messages = new SvelteMap<string, Msg>();
  /** The messages known to have replies: konnect said so (has_replies), or one was loaded. A reply that comes live is one, so nothing is read again for it. */
  readonly replied = new SvelteSet<string>();
  /** Each conversation's loaded stretches. */
  readonly stretches = new SvelteMap<ConvKey, Piece[]>();
  /** What each row shows, by row id. */
  readonly views = new SvelteMap<string, RowView>();
  /** Where each row was scrolled to, by row id: read as a row is drawn again, not drawn from. */
  readonly positions = new Map<string, RowPos>();
  /** Messages that came in live, at a stretch's newest end, for a moment: they fade in. */
  readonly arrived = new SvelteSet<string>();
  /** Loads under way, `<conversation><` toward older and `<conversation>>` toward newer. */
  readonly loading = new SvelteSet<string>();
  /** The grid's own scroll, kept for coming back to it: as a number, and as the row at its top (and how far into it), which a return goes back to though rows came or went above it. */
  scrollTop = 0;
  topRow: RowPos | undefined;
  /** The newest row shown while the grid was scrolled down: newer ones wait behind its pill, coming back too. */
  held: string | undefined;
  measurements: VirtualItem[] | undefined;
  /** The reply being written from the grid. */
  readonly reply = new DockedReplies();
  /** The replies being written from the other lists that have a dock, by which: each its own, as the grid's is. */
  private readonly elsewhere = new Map<ReplyPlace, DockedReplies>();

  constructor(private readonly api: () => Promise<KonnectApi>) {}

  /** The reply being written from a list other than the grid: Search, a message's replies, the list past the reply cap. */
  replyAt(where: ReplyPlace): DockedReplies {
    let r = this.elsewhere.get(where);
    if (!r) this.elsewhere.set(where, r = new DockedReplies());
    return r;
  }

  /** The stretch that holds a row's anchor. */
  stretchOf(row: Pick<GridRow, 'conversation' | 'anchor'>): Piece | undefined {
    return pieceWith(this.stretches.get(convKey(row.conversation)), row.anchor);
  }

  private remember(messages: Msg[]) {
    for (const m of messages) {
      const had = this.messages.get(m.id);
      if (!had || JSON.stringify(had) !== JSON.stringify(m)) this.messages.set(m.id, m);
      if (m.has_replies) this.replied.add(m.id);
      if (m.reply_to) this.replied.add(m.reply_to);
    }
  }

  private add(conv: ConvKey, piece: Piece, live = false) {
    const before = this.stretches.get(conv) ?? [];
    const after = addPiece(before, piece);
    // At a stretch's newest end, what wasn't there before came in live: it fades in.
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
   * a change. A stretch that was at its conversation's newest end may have more since, unless a
   * window read now reaches that end from its own newest message: every other stretch that says it
   * ends there (one no window reached now, or one older than the newest a window now reached) has its
   * newer end read again around its newest, when a row shows it, so nothing between is skipped.
   */
  addRows(rows: readonly ActivityRow[], live: boolean) {
    // Each conversation's newest message, as a window read now at its newest end says.
    const newest = new Map<ConvKey, string>();
    for (const r of rows) {
      if (!r.window) continue;
      const conv = convKey(r.conversation);
      const msgs = r.window.messages.map(toMsg);
      this.remember(msgs);
      const piece: Piece = { ids: msgs.map((m) => m.id), newer: r.window.newer ? { cursor: r.window.newer } : null, older: r.window.next ? { cursor: r.window.next } : null };
      if (piece.newer === null && piece.ids.length) {
        const had = newest.get(conv);
        if (!had || piece.ids[0]! > had) newest.set(conv, piece.ids[0]!);
      }
      this.add(conv, piece, live);
    }
    if (!live) return;
    for (const [conv, pieces] of this.stretches) {
      const top = newest.get(conv);
      const stale = (p: Piece) => p.newer === null && p.ids.length > 0 && (top === undefined || p.ids[0]! < top);
      if (pieces.some(stale)) this.stretches.set(conv, pieces.map((p) => (stale(p) ? { ...p, newer: { around: p.ids[0]! } } : p)));
    }
  }

  /** Whether a row's stretch is loading toward `side`. */
  isLoading(row: Pick<GridRow, 'conversation'>, side: 'newer' | 'older') {
    return this.loading.has(`${convKey(row.conversation)}${side === 'older' ? '<' : '>'}`);
  }

  /**
   * Shows more of a row's stretch toward `side`: what it holds already, else the next page of the
   * conversation that way, read once for every row of it. The row's span keeps to ROW_CAP.
   */
  async more(row: Pick<GridRow, 'id' | 'conversation' | 'anchor'>, side: 'newer' | 'older'): Promise<void> {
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
      const { kind, name, as } = convOf(conv);
      const at: PageAt = 'cursor' in edge ? { cursor: edge.cursor } : { around: edge.around };
      const page = await conversationPage(await this.api(), kind, name, at, as);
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

  /** Reads under way of a stretch around an anchor (seed), by `<conversation>@<anchor>`, so a second ask waits for the first. */
  private readonly seeding = new Map<string, Promise<boolean>>();

  /**
   * A stretch for a row that came with none (a search's match): if its anchor's stretch isn't loaded,
   * one page of its conversation around it, added as a stretch, not as messages arriving live
   * (nothing fades in). Moves no read position. Says whether the anchor's stretch is there: false
   * when konnect says the message isn't in the conversation, or the conversation can't be read any
   * more (cleared, its channel deleted), which adds nothing. Another failure (offline) throws.
   */
  async seed(row: Pick<GridRow, 'conversation' | 'anchor'>): Promise<boolean> {
    if (this.stretchOf(row)) return true;
    const conv = convKey(row.conversation);
    const key = `${conv}@${row.anchor}`;
    const under = this.seeding.get(key);
    if (under) return under;
    const read = (async () => {
      const { kind, name, as } = convOf(conv);
      let page;
      try {
        page = await conversationPage(await this.api(), kind, name, { around: row.anchor }, as);
      } catch (e) {
        if (e instanceof KonnectRefused) return false;
        throw e;
      }
      if (page.opened !== 'around' || !page.messages.some((m) => m.id === row.anchor)) return false;
      this.remember(page.messages);
      this.add(conv, { ids: page.messages.map((m) => m.id), newer: page.newer ? { cursor: page.newer } : null, older: page.next ? { cursor: page.next } : null });
      return true;
    })();
    this.seeding.set(key, read);
    try {
      return await read;
    } finally {
      this.seeding.delete(key);
    }
  }

  /**
   * Reads again the newest end of each of the person's agents' conversations held (`as:` keys): for
   * an update on the agents' resource (docs/plans/konnect-streamline.md, 1.4), which says only that
   * one of their agents' conversations changed. Each stretch that was at its conversation's newest
   * end is read around its newest message, what came since joining it as live arrivals; at most one
   * read a conversation, none while one is under way toward its newer end.
   */
  async refreshAgentConversations(): Promise<void> {
    await Promise.all([...this.stretches.keys()].filter((conv) => conv.startsWith('as:')).map((conv) => this.readNewestEnd(conv)));
  }

  /** Reads a conversation's newest end again, around the newest message of the stretch that was there (the newest of them: an older one may say so still, stale), unless none was, or a read toward it is under way. */
  private async readNewestEnd(conv: ConvKey): Promise<void> {
    const end = this.stretches.get(conv)?.filter((p) => p.ids.length > 0 && (p.newer === null || 'around' in p.newer))
      .reduce<Piece | undefined>((a, p) => (a && a.ids[0]! > p.ids[0]! ? a : p), undefined);
    const key = `${conv}>`;
    if (!end || this.loading.has(key)) return;
    this.loading.add(key);
    try {
      const { kind, name, as } = convOf(conv);
      const page = await conversationPage(await this.api(), kind, name, { around: end.ids[0]! }, as);
      if (page.opened !== 'around') return;
      this.remember(page.messages);
      this.add(conv, { ids: page.messages.map((m) => m.id), newer: page.newer ? { cursor: page.newer } : null, older: page.next ? { cursor: page.next } : null }, true);
    } catch {
      // Left as it was: the next update, or a scroll to that end, reads it again.
    } finally {
      this.loading.delete(key);
    }
  }

  /**
   * A message the person sent from the grid, or another list's dock: konnect needn't signal a sender of their own message, so
   * the stretch at its conversation's newest end is read on to it here, with whatever came before
   * it. Where that can't be read just now, the end is left stale, and read once a row shows it.
   */
  async sent(conversation: GridConversation, m: Msg): Promise<void> {
    const conv = convKey(conversation);
    // What it answers has a reply now, whether or not anything of the conversation is held.
    if (m.reply_to) this.replied.add(m.reply_to);
    const pieces = this.stretches.get(conv);
    if (!pieces) return;
    this.stretches.set(conv, pieces.map((p) => (p.newer === null && p.ids.length > 0 && p.ids[0]! < m.id ? { ...p, newer: { around: p.ids[0]! } } : p)));
    await this.readNewestEnd(conv);
  }

  /** Opens a card whole, or closes it. */
  toggleOpen(rowId: string, id: string) {
    const v = this.views.get(rowId) ?? {};
    const open = new Set(v.open ?? []);
    if (open.has(id)) open.delete(id); else open.add(id);
    this.views.set(rowId, { ...v, open: [...open] });
  }
}

/** The stores kept, by person and team, the most recently used last. */
const stores = new Map<string, ActivityStore>();
/** How many teams' stores are kept at once: past it, the one used longest ago goes. */
const STORES_KEPT = 4;

/**
 * A person's Activity store in a team, kept while the app is open and they stay signed in: a store
 * holds their direct messages, so it is theirs alone, and is let go when someone else signs in or
 * nobody is (forgetActivity).
 */
export function activityStore(person: string, team: string, api: () => Promise<KonnectApi>): ActivityStore {
  const key = `${person}\u0000${team}`;
  let s = stores.get(key);
  if (s) stores.delete(key);
  else s = new ActivityStore(api);
  stores.set(key, s);
  while (stores.size > STORES_KEPT) stores.delete(stores.keys().next().value!);
  return s;
}

/** Lets go of every Activity store but `person`'s (everyone's when null): on signing out, or another person signing in (session.svelte.ts). */
export function forgetActivity(person: string | null = null) {
  for (const key of [...stores.keys()]) if (person === null || !key.startsWith(`${person}\u0000`)) stores.delete(key);
}
