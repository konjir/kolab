/**
 * The finder's opening and closing, and its recents (docs/plans/konnect-streamline.md, 3).
 *
 * Opening is a shallow navigation, `goto(page.url.href, { state: { finder: true }, shallow: true })`,
 * and the finder shows while `page.state.finder` is set, so a phone's Back closes it. Escape,
 * Cancel and a click outside go back one entry. Taking a row goes back past the finder's entry
 * first, then to the row, so Back from where it led doesn't open the finder again. (The plan's
 * `goto(href, { replace: true })` would leave the row's page and the entry before the finder's
 * with one navigation index, which Kit 3.5 then takes Back between as shallow: the address would
 * change and the page wouldn't.)
 *
 * Recents are the conversations opened in a team, as keys (`channel:general`, `dm:bo`), the latest
 * first, at most RECENT_KEPT, in localStorage (`konnect.recent.<team>`, cleared at sign-out). The
 * team's layout records each conversation opened; the finder shows the last RECENT_SHOWN but the
 * one open now, each looked up in the team's channels and members, so one that is gone isn't shown.
 * A browser that refuses storage keeps them for this visit.
 */
import { untrack } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import type { ConversationKey, Target } from './rank.ts';

/** How many conversations are kept, and how many shown. */
export const RECENT_KEPT = 20;
export const RECENT_SHOWN = 8;

export const recentKey = (team: string) => `konnect.recent.${team}`;

/** The key of the conversation an address opens, if it opens one of the person's own: not an agent's (`?as=`). */
export function conversationKeyOf(team: string, url: { pathname: string; searchParams: { get(name: string): string | null } }): ConversationKey | undefined {
  if (url.searchParams.get('as')) return undefined;
  const parts = url.pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (parts.length !== 4 || parts[0] !== team || parts[1] !== 'c' || !parts[3]) return undefined;
  return parts[2] === 'channel' ? `channel:${parts[3]}` : parts[2] === 'dm' ? `dm:${parts[3]}` : undefined;
}

/** `list` with `key` first, once, and at most `max`. */
export const pushRecent = (list: readonly string[], key: string, max = RECENT_KEPT): string[] => [key, ...list.filter((k) => k !== key)].slice(0, max);

/** The keys kept, read from `storage`: none when it holds nothing readable, or refuses. */
export function readRecent(storage: Pick<Storage, 'getItem'> | undefined, team: string): string[] | undefined {
  try {
    const v: unknown = JSON.parse(storage?.getItem(recentKey(team)) ?? 'null');
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string').slice(0, RECENT_KEPT) : [];
  } catch {
    return undefined;
  }
}

/** Whether `storage` took them. */
export function writeRecent(storage: Pick<Storage, 'setItem'> | undefined, team: string, list: readonly string[]): boolean {
  try { if (!storage) return false; storage.setItem(recentKey(team), JSON.stringify(list)); return true; } catch { return false; }
}

/** The targets of the keys that still name one, but `current`, the latest first, at most `max`. */
export function recentTargets(keys: readonly string[], targets: readonly Target[], current?: string, max = RECENT_SHOWN): Target[] {
  const byKey = new Map(targets.map((t) => [t.key as string, t]));
  const out: Target[] = [];
  for (const k of keys) {
    if (k === current) continue;
    const t = byKey.get(k);
    if (t) out.push(t);
    if (out.length === max) break;
  }
  return out;
}

const storage = (): Storage | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

/** Recents, read again each time one is recorded; kept here for a visit when storage refuses them. */
class Recents {
  #version = $state(0);
  #memory = new Map<string, string[]>();
  list(team: string): string[] {
    void this.#version;
    return this.#memory.get(team) ?? readRecent(storage(), team) ?? [];
  }
  record(team: string, key: string): void {
    const now = untrack(() => this.list(team));
    if (now[0] === key) return;
    const next = pushRecent(now, key);
    if (writeRecent(storage(), team, next)) this.#memory.delete(team);
    else this.#memory.set(team, next);
    this.#version++;
  }
}
export const recents = new Recents();

/** Whether the finder is open. */
export const finderOpen = () => !!page.state.finder;

/** What had the focus when the finder opened, to have it again when it closes, with a field's caret. */
let returnTo: { el: HTMLElement; caret?: [number, number, 'forward' | 'backward' | 'none'] } | undefined;

/**
 * The finder's own steps through history, one at a time: Back is answered by a popstate a moment
 * later, so ⌘K pressed straight after Escape, or after a row is taken, waits for it rather than
 * finding the finder still open, or having its entry undone.
 */
let moving: Promise<void> = Promise.resolve();
const step = (fn: () => Promise<void>): Promise<void> => (moving = moving.then(fn, fn));
const back = () => new Promise<void>((done) => {
  addEventListener('popstate', () => done(), { once: true });
  // Should the browser never answer, the next step isn't held up for good.
  setTimeout(done, 1000);
  history.back();
});

export function openFinder(): Promise<void> {
  const a = document.activeElement;
  const field = a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement ? a : undefined;
  const caret = field && field.selectionStart !== null ? [field.selectionStart, field.selectionEnd ?? field.selectionStart, field.selectionDirection ?? 'none'] as const : undefined;
  return step(async () => {
    if (finderOpen()) return;
    returnTo = a instanceof HTMLElement && a !== document.body ? { el: a, caret: caret ? [...caret] : undefined } : undefined;
    await goto(page.url.href, { state: { finder: true }, shallow: true });
  });
}

/** Closes it, going back past the entry that opened it. */
export function closeFinder(): Promise<void> {
  return step(async () => { if (finderOpen()) await back(); });
}

/** Takes a row: the finder's entry goes, and where the row leads takes its place. */
export function takeRow(href: string): Promise<void> {
  returnTo = undefined;
  return step(async () => {
    if (finderOpen()) await back();
    await goto(href);
  });
}

/** Gives the focus back to what had it: the composer's caret stays where it was. */
export function giveFocusBack(): void {
  const r = returnTo;
  returnTo = undefined;
  if (!r?.el.isConnected) return;
  r.el.focus({ preventScroll: true });
  if (r.caret && (r.el instanceof HTMLTextAreaElement || r.el instanceof HTMLInputElement)) {
    try { r.el.setSelectionRange(...r.caret); } catch { /* a field that has no caret */ }
  }
}

/** Whether `e` is the shortcut: ⌘K on a Mac, Ctrl+K elsewhere (either, wherever). */
export const isShortcut = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K');

/** A Mac's keyboard: the hint and aria-keyshortcuts say ⌘K there, Ctrl K elsewhere. */
export const onMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
