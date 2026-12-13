import { LAYERS, type InboxEvent, type Layer } from '@konjir/types';

/**
 * Resources an agent subscribes to. konnect signals them; their contents are read, never pushed.
 * Each is one team's (D50): a change in one team signals only that team's resources, and a
 * session may subscribe only to its own team's (ListenScope), so no team hears another's.
 */
export const inboxUri = (team: string, layer: Layer) => `konjir://inbox/${encodeURIComponent(team)}/${layer}`;
export const answersUri = (team: string, actor: string) => `konjir://answers/${encodeURIComponent(team)}/${encodeURIComponent(actor)}`;
export const uriOf = (e: InboxEvent) => e.inbox === 'layer' ? inboxUri(e.team, e.layer) : answersUri(e.team, e.actor);

/** Every resource a session of `actor` in `team` may subscribe to: each layer's inbox there, and its own answers there. */
export const subscribableBy = (team: string, actor: string) => [...LAYERS.map((l) => inboxUri(team, l)), answersUri(team, actor)];
