/**
 * konnect's live stream from konnect: `subscriptions/listen` on the signed-in person's resources in a
 * team, over the session's connection there (session.svelte.ts), with the cookie.
 */
import { listen } from '@konjir/konnect-client/mcp';
import { session } from './session.svelte.ts';

/** Keeps `team`'s live stream open until the returned function is called (konnect-client's listen): `onUpdate` hears which resource changed, or none when a stream opens. */
export function listenTo(team: string, onUpdate: (uri?: string) => void, onState: (open: boolean) => void): () => void {
  return listen(() => session.client(team), onUpdate, { onState });
}
