/**
 * konnect's service worker (PROTOTYPE, docs/plans/konnect-pwa-self-hosting.md part 0 items 6 and 7).
 *
 * The app shell, cached per deployment: Kit's built files (`immutable`, named by hash), `static/`'s
 * files (`assets`), and the fallback page (`/`), which every address of konnect's is. konnect is a
 * single-page app with no data of its own on this origin (it reads konnect's /mcp, on konnect's), so:
 * - a built file or asset comes from the cache;
 * - a page (a navigation) from the network, so a new deployment is seen at once, and from the
 *   cached shell when the network is away, so konnect starts offline;
 * - an artifact's version (`/api/teams/…/artifacts/<id>/content?v=<n>`, which never changes) from
 *   its own cache once read, so it opens offline (@konjir/browser-artifacts/offline); a live
 *   artifact's frame, a navigation of its <iframe>'s, always from the network, never the shell;
 * - anything else, another origin's or not a GET, is never touched.
 *
 * Updates: a new deployment's worker installs beside the running one and waits. The page offers to
 * reload when Kit sees the new version (`updated`), and tells the waiting worker to take over
 * (`skip-waiting`); it reloads when it does. A worker installed with no page open takes over at once.
 *
 * Push: shows the notification konnect pushed, sets the app badge to the unread count, and on a tap
 * opens the conversation at the message, in konnect's window if one is open. konnect pushes a browser
 * even while konnect is open in the team (Lee, 2026-12-12), so the worker shows nothing when a
 * konnect window in front, visible and focused, is on the push's very conversation (`seen`).
 */
import { self } from '$app/service-worker';
import { version } from '$app/env';
import { immutable, assets } from '$app/manifest';
import { asset, resolve } from '$app/paths';
import { isConversation, parsePush, pushHref } from '#lib/push.ts';
import { ARTIFACT_CACHE, cachedVersion, isFrame, isVersioned } from '@konjir/browser-artifacts/offline';

const CACHE = `konnect-${version}`;
const SHELL = resolve('/');
const FILES: string[] = [...immutable.map((f) => resolve(f.path)), ...assets.map((f) => resolve(f.path))];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll([...FILES, SHELL]);
    // No page of konnect's open: nothing runs the old version, so this one takes over now.
    if (!(await self.clients.matchAll({ type: 'window' })).length) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Artifacts' versions outlast a deployment: they never change.
    for (const key of await caches.keys()) if (key !== CACHE && key !== ARTIFACT_CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'skip-waiting') void self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (isVersioned(url)) {
    event.respondWith(cachedVersion(req));
    return;
  }
  if (isFrame(url)) return;
  if (FILES.includes(url.pathname)) {
    event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then((hit) => hit ?? fetch(req)));
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(req);
      } catch (e) {
        const shell = await caches.match(SHELL, { cacheName: CACHE });
        if (shell) return shell;
        throw e;
      }
    })());
  }
});

/** The app badge, where the browser has one (the Badging API: installed Chrome and Edge, Safari on the Home Screen and Dock). */
async function setBadge(n: number) {
  const nav = self.navigator as WorkerNavigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (n > 0) await nav.setAppBadge?.(n);
    else await nav.clearAppBadge?.();
  } catch { /* no badge here */ }
}

/**
 * Whether the person is looking at `href`'s conversation now: a konnect window, controlled or not,
 * visible and focused, at its address (its path; the `?message=` a push opens at aside). A browser
 * lets a push show nothing only while a page of the origin is in front, which this is.
 */
async function seen(href: string): Promise<boolean> {
  const path = new URL(href, self.location.origin).pathname;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return windows.some((w) => {
    const at = new URL(w.url);
    return at.origin === self.location.origin && w.visibilityState === 'visible' && w.focused && at.pathname === path;
  });
}

async function pushed(text: string | undefined) {
  const p = parsePush(text);
  // A push must show something (userVisibleOnly): one konnect can't read still says so.
  const title = p?.title ?? 'konnect';
  const href = p ? pushHref(p.data) : resolve('/');
  // On that conversation in front: it is there already, and the page keeps the badge (+layout.svelte).
  // A push about an agent with no message (stuck, a question) opens no conversation, and always shows.
  if (p && isConversation(href) && await seen(href)) return;
  await Promise.all([
    self.registration.showNotification(title, {
      body: p?.body ?? (p ? undefined : 'Something new in konnect.'),
      icon: asset('icons/konnect-192.png'),
      badge: asset('icons/konnect-192.png'),
      tag: p?.data.message_id ?? href,
      data: { href },
    }),
    p ? setBadge(p.badge) : Promise.resolve(),
  ]);
}

self.addEventListener('push', (event) => event.waitUntil(pushed(event.data?.text())));

/** Opens `href` in konnect: its open window, sent there (Kit routes it), or a new one. */
async function open(href: string) {
  const url = new URL(href, self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const mine = windows.find((w) => new URL(w.url).origin === self.location.origin);
  if (mine) {
    mine.postMessage({ type: 'open', href });
    await mine.focus().catch(() => undefined);
    return;
  }
  await self.clients.openWindow(url);
}

async function tapped(n: Notification) {
  n.close();
  await open((n.data as { href?: string } | null)?.href ?? resolve('/'));
}

self.addEventListener('notificationclick', (event) => event.waitUntil(tapped(event.notification)));

// PROTOTYPE test seam: a page asks the worker to tap one of its notifications, by tag, as a person
// would; automated browsers can't click a system notification. The real thing drops this.
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'tap-notification') return;
  event.waitUntil((async () => {
    const [n] = await self.registration.getNotifications({ tag: String(event.data.tag) });
    if (n) await tapped(n);
  })());
});
