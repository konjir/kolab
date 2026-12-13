/**
 * konnect's app badge from the page (the Badging API: installed Chrome and Edge, Safari on the Home
 * Screen and Dock; nothing elsewhere). The service worker sets it from each push it shows; the page
 * clears it when konnect is opened or comes back to the front, and lowers it when the person's
 * unread drops (Lee, 2026-12-12), so a badge never outlasts what it counts.
 */
import type { MyTeams } from '@konjir/types';

type Badging = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

/** Sets the badge to `n`, clearing it at 0. */
export function showBadge(n: number): void {
  const nav = globalThis.navigator as Badging | undefined;
  try {
    void (n > 0 ? nav?.setAppBadge?.(n) : nav?.clearAppBadge?.())?.catch(() => undefined);
  } catch { /* no badge here */ }
}

/** What the person's teams add up to on the badge, as a push counts it. */
export const badgeOf = (t: MyTeams) => t.teams.reduce((n, team) => n + team.badge, 0);

/**
 * Follows the person's unread: `n` each time their teams are read again. The badge is cleared at
 * once (konnect is open: what it counted is in front of them), and set again only lower, to what
 * is left unread once that drops; a push the worker shows raises it.
 */
export function badgeFollower(): { opened(): void; unread(n: number | undefined): void } {
  let last: number | undefined;
  return {
    opened() { showBadge(0); },
    unread(n) {
      if (n === undefined) { last = undefined; return; }
      if (last !== undefined && n < last) showBadge(n);
      last = n;
    },
  };
}
