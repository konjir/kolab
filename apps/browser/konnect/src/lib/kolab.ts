/**
 * konnect's live stream from Kolab: `subscriptions/listen` on the signed-in person's resources,
 * over the session's own connection (session.svelte.ts), with the cookie.
 */
import { listen } from '@konjir/kolab-client/mcp';
import { session } from './session.svelte.ts';

/** Keeps the live stream open until the returned function is called (kolab-client's listen). */
export function listenTo(onUpdate: () => void, onState: (open: boolean) => void): () => void {
  return listen(() => session.client(), onUpdate, { onState });
}
