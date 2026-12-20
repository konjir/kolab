/**
 * Versions' text, read once and kept in memory while the app is open: a version never changes, so
 * a card scrolled past and back, or a panel opened again, doesn't read it again (and the browser
 * and the service worker keep the bytes besides).
 */
const MAX = 40;
const kept = new Map<string, Promise<string>>();

/** `load`'s text, kept under `key` (a version's address); a failure is not kept. */
export function textOnce(key: string, load: () => Promise<string>): Promise<string> {
  const hit = kept.get(key);
  if (hit) {
    kept.delete(key);
    kept.set(key, hit);
    return hit;
  }
  const p = load();
  kept.set(key, p);
  p.catch(() => kept.delete(key));
  while (kept.size > MAX) kept.delete(kept.keys().next().value!);
  return p;
}

/** Whether a version is small enough for a card to read its first line. */
export const PREVIEW_BYTES = 16 * 1024;
