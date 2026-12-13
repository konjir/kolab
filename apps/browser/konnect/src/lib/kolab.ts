/**
 * konnect's live stream from Kolab: `subscriptions/listen` on the signed-in person's resources,
 * over the session's own connection (session.svelte.ts), with the cookie.
 */
import { session } from './session.svelte.ts';

/** Keeps the live stream open until the returned function is called (kolab-client's listen). */
export function listenTo(onUpdate: () => void, onState: (open: boolean) => void): () => void {
  let stop: (() => void) | undefined;
  let stopped = false;
  void import('@konjir/kolab-client/mcp').then((m) => { if (!stopped) stop = m.listen(() => session.client(), onUpdate, { onState }); });
  return () => { stopped = true; stop?.(); };
}
