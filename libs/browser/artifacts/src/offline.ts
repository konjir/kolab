/**
 * Artifacts offline (docs/plans/konnect-artifacts.md, "Offline"): a version never changes, so the
 * app's service worker keeps each version's bytes once opened (`?v=<n>`), and they open with no
 * network. A live artifact's frame is never kept: the server serves it `no-cache`, and only to an
 * <iframe> (Sec-Fetch-Dest), so a page or a diagram needs the network.
 * Versions are kept in a cache of their own, which a new deployment of the app
 * leaves alone, and which is emptied when the person signs out or another signs in, since the
 * service worker can't tell who is asking.
 */

/** The service worker's cache of artifacts' versions. */
export const ARTIFACT_CACHE = 'konnect-artifacts';
/** At most this many responses are kept: the oldest go first. */
export const ARTIFACT_CACHE_MAX = 300;

const VERSIONED = /^\/api\/teams\/[^/]+\/artifacts\/[0-9A-HJKMNP-TV-Z]{26}\/content$/;

/** Whether a request's address is one version's bytes, which never change: not a download, which is the same bytes again. */
export function isVersioned(url: URL): boolean {
  if (!VERSIONED.test(url.pathname)) return false;
  const v = url.searchParams.get('v');
  return !!v && /^\d{1,6}$/.test(v) && !url.searchParams.has('download');
}

/**
 * The service worker's answer to such a request: the cached one, else the network's, kept when it
 * is a whole, successful answer of the same origin's.
 */
export async function cachedVersion(req: Request, store: CacheStorage = caches): Promise<Response> {
  const cache = await store.open(ARTIFACT_CACHE);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.status === 200 && res.type === 'basic') {
    await cache.put(req, res.clone()).catch(() => undefined);
    void trim(cache);
  }
  return res;
}

async function trim(cache: Cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - ARTIFACT_CACHE_MAX))) await cache.delete(k);
}

/** Forgets every artifact kept offline: on signing out, or when someone else signs in on this browser. */
export async function forgetOfflineArtifacts(store: CacheStorage | undefined = globalThis.caches): Promise<void> {
  await store?.delete(ARTIFACT_CACHE).catch(() => false);
}

/**
 * Whether a request is for a live artifact's frame (a team's or a public link's): the service
 * worker leaves it to the network, and never answers it with the app's own page, offline or not.
 */
export const isFrame = (url: URL) => /^\/api\/(teams\/[^/]+|public)\/artifacts\/[^/]+\/frame$/.test(url.pathname);
