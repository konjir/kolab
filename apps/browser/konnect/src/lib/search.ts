/**
 * Searching a team's messages (docs/plans/konnect-links-search-layers.md, part 2), as the app
 * shows it: konjir_search_messages' results grouped by where they were said, each excerpt cut into
 * the plain text and the words it matched, and where a result opens. Pure, so tested.
 */
import type { Member, SearchConversation, SearchResult } from '@konjir/types';
import type { GridRow } from './activity-grid.ts';
import { conversationHref } from './routes.ts';
import { at } from './names.ts';

export type { SearchConversation, SearchResult };

/** How long the search screen waits after the last key before it searches as the person types. */
export const SEARCH_AS_YOU_TYPE_MS = 300;

/**
 * Whether `query` is worth searching for as it is typed: it holds a word of two letters or digits
 * at least. A word of one is no prefix on the server, and would find little worth the search; Enter
 * still searches for it.
 */
export const searchable = (query: string | undefined) => /[\p{L}\p{N}]{2,}/u.test(query ?? '');


/**
 * Where a result opens: its conversation at it, marked. A result in one of the person's agents'
 * conversations (`as`) opens nowhere: no screen shows that conversation, so it is read where it was
 * found, in its context (matchRow).
 */
export function resultHref(team: string, r: Pick<SearchResult, 'id' | 'conversation'>): string | undefined {
  const c = r.conversation;
  if (c.kind === 'dm' && c.as) return undefined;
  return conversationHref(team, c.kind, c.name, { message: r.id });
}

/**
 * A result as a row of Activity's grid (activity-grid.ts's GridRow), for Show context: a `match`,
 * its id `search:<message>`, anchored on the result and marking it alone, by its sender, when sent.
 */
export function matchRow(r: SearchResult): GridRow {
  const c = r.conversation;
  const { conversation: _c, excerpt: _e, marks: _m, ...message } = r;
  return {
    id: `search:${r.id}`, kind: 'match',
    conversation: c.kind === 'channel' ? { kind: 'channel', name: c.name } : { kind: 'dm', with: c.name, ...(c.as ? { as: c.as } : {}) },
    anchor: r.id, marked: [r.id], by: r.from, at: r.sent_at, message,
  };
}

/** A conversation's own key among the results: one group each. */
export const conversationKey = (c: SearchConversation) => (c.kind === 'channel' ? `#${c.name}` : `@${c.as ? `${c.as}>` : ''}${c.name}`);

/** A group's heading, and a match's row's: `#channel`, `@member`, or `@agent and @member` for one of your agents' DMs. */
export function conversationTitle(c: SearchConversation, members: readonly Pick<Member, 'actor' | 'owner' | 'label'>[] | undefined): string {
  if (c.kind === 'channel') return `#${c.name}`;
  return c.as ? `${at(c.as, members)} and ${at(c.name, members)}` : at(c.name, members);
}

export interface ResultGroup { key: string; conversation: SearchConversation; results: SearchResult[] }

/**
 * The results grouped by conversation: the groups in the order their first result came (newest
 * first, as the server sends them), and each group's results in the order they came.
 */
export function groupResults(results: readonly SearchResult[]): ResultGroup[] {
  const groups = new Map<string, ResultGroup>();
  for (const r of results) {
    const key = conversationKey(r.conversation);
    const g = groups.get(key);
    if (g) { if (!g.results.some((x) => x.id === r.id)) g.results.push(r); } else groups.set(key, { key, conversation: r.conversation, results: [r] });
  }
  return [...groups.values()];
}

/**
 * The results of a search's pages, grouped page by page so that a page read later never moves a
 * row already shown: each page's results grouped as groupResults groups them, after the pages
 * before, and a page whose first group goes on with the conversation the last page ended with
 * joining that group at its end. A result read twice (the pages moved under the search) shows once.
 */
export function groupPages(pages: readonly (readonly SearchResult[])[]): ResultGroup[] {
  const seen = new Set<string>();
  const out: ResultGroup[] = [];
  for (const page of pages) {
    const fresh = page.filter((r) => !seen.has(r.id));
    fresh.forEach((r) => seen.add(r.id));
    for (const g of groupResults(fresh)) {
      const last = out[out.length - 1];
      if (last && last.key === g.key) last.results.push(...g.results);
      else out.push({ ...g, results: [...g.results] });
    }
  }
  return out;
}

export interface ExcerptPart { text: string; mark: boolean }

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/**
 * An excerpt as the text between its marks and the marked words, in order, for bold to be drawn
 * from: nothing in the excerpt is read as markup. Marks are [start, end) in UTF-16 code units. One
 * out of order, past either end, empty or overlapping another is taken as far as it is sound, and
 * one that would cut a character made of two code units (an emoji) takes the whole character.
 */
export function excerptParts(excerpt: string, marks: readonly (readonly [number, number])[] | undefined): ExcerptPart[] {
  const n = excerpt.length;
  const spans = (marks ?? [])
    .map(([a, b]) => [Math.max(0, Math.min(n, Math.floor(Number(a) || 0))), Math.max(0, Math.min(n, Math.floor(Number(b) || 0)))] as [number, number])
    .map(([a, b]) => {
      // Never between the two halves of a surrogate pair: out to the whole character.
      if (a > 0 && a < n && isLow(excerpt.charCodeAt(a)) && isHigh(excerpt.charCodeAt(a - 1))) a -= 1;
      if (b > 0 && b < n && isLow(excerpt.charCodeAt(b)) && isHigh(excerpt.charCodeAt(b - 1))) b += 1;
      return [a, b] as [number, number];
    })
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const merged: [number, number][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  const parts: ExcerptPart[] = [];
  let pos = 0;
  for (const [a, b] of merged) {
    if (a > pos) parts.push({ text: excerpt.slice(pos, a), mark: false });
    parts.push({ text: excerpt.slice(a, b), mark: true });
    pos = b;
  }
  if (pos < n || parts.length === 0) parts.push({ text: excerpt.slice(pos), mark: false });
  return parts;
}

/**
 * Searches as the person types, counted, so the app stays well under the server's 30 a minute
 * (MAX_SEARCHES_PER_MINUTE): at most `max` in a minute, and past that the next waits for the
 * oldest to leave the minute. Enter and paging aren't held back: the server's own refusal says so.
 */
export function searchBudget(max = 15, windowMs = 60_000) {
  let sent: number[] = [];
  return {
    /** How long until another search fits, from `now`: 0 when one does. */
    waitFor(now = Date.now()): number {
      sent = sent.filter((t) => now - t < windowMs);
      return sent.length < max ? 0 : sent[0]! + windowMs - now;
    },
    /** Counts a search made at `now`. */
    took(now = Date.now()) { sent.push(now); },
    /** Forgets every search counted. */
    clear() { sent = []; },
  };
}
