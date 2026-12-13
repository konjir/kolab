import type { InboxEvent } from '@konjir/types';

/**
 * Resources an agent subscribes to. konnect signals them; their contents are read, never pushed.
 * Each is one team's (D50): a change in one team signals only that team's resources, and a
 * session may subscribe only to its own team's (ListenScope), so no team hears another's.
 */
export const answersUri = (team: string, actor: string) => `konjir://answers/${encodeURIComponent(team)}/${encodeURIComponent(actor)}`;
export const uriOf = (e: InboxEvent) => answersUri(e.team, e.actor);

/** Every resource a session of `actor` in `team` may subscribe to: its own answers there. */
export const subscribableBy = (team: string, actor: string) => [answersUri(team, actor)];
