/**
 * The page's side of konnect's service worker (PROTOTYPE): taking a new version when the person
 * chooses to, following a tapped push to its address.
 */
import { goto } from '$app/navigation';
import type { KonnectApi } from '@konjir/konnect-client';

/**
 * Reloads into the newest version: a worker waiting with it is told to take over first, and the
 * page reloads once it has, so the page and the worker are one deployment.
 */
export async function reloadToNewest() {
  const reg = await navigator.serviceWorker?.getRegistration();
  await reg?.update().catch(() => undefined);
  const waiting = reg?.waiting ?? (reg?.installing ? await installed(reg.installing) : null);
  if (!waiting) return location.reload();
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  waiting.postMessage({ type: 'skip-waiting' });
}

const installed = (w: ServiceWorker) => new Promise<ServiceWorker | null>((done) => {
  w.addEventListener('statechange', () => {
    if (w.state === 'installed') done(w);
    if (w.state === 'redundant' || w.state === 'activated') done(null);
  });
});

/** Follows the worker's word that a push was tapped: Kit routes its address in this window. */
export function followTappedPushes(): () => void {
  if (!('serviceWorker' in navigator)) return () => {};
  const on = (e: MessageEvent) => {
    if (e.data?.type === 'open' && typeof e.data.href === 'string' && e.data.href.startsWith('/')) void goto(e.data.href);
  };
  navigator.serviceWorker.addEventListener('message', on);
  // A new deployment's worker is looked for whenever konnect comes back to the front.
  const look = () => { if (document.visibilityState === 'visible') void navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => undefined); };
  document.addEventListener('visibilitychange', look);
  return () => { navigator.serviceWorker.removeEventListener('message', on); document.removeEventListener('visibilitychange', look); };
}

/**
 * On signing out: konnect forgets this browser's push subscription, and the browser drops it, so the
 * next person to sign in here starts with none. Best effort, and never long: a push service that
 * doesn't answer (the iOS simulator's) holds up nobody's sign-out.
 */
export async function dropPush(api?: () => Promise<KonnectApi>): Promise<void> {
  const drop = async () => {
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
    if (!sub) return;
    // Without `api`, konnect has forgotten it already (the person's account is deleted): only the browser drops it.
    if (api) await (await api()).unregisterWebPush(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe();
  };
  await Promise.race([drop().catch(() => undefined), new Promise((r) => setTimeout(r, 3_000))]);
}
