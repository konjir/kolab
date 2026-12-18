import type { InboxEvent } from '@konjir/types';

/**
 * Resources an agent subscribes to. konnect signals them; their contents are read, never pushed.
 * Each is one team's (D50): a change in one team signals only that team's resources, and a
 * session may subscribe only to its own team's (ListenScope), so no team hears another's.
 */
export const answersUri = (team: string, actor: string) => `konjir://answers/${encodeURIComponent(team)}/${encodeURIComponent(actor)}`;

/**
 * A person's agents' traffic in a team (docs/plans/konnect-streamline.md, 1.4): signalled when a
 * message one of their agents sent or was sent changed nothing of their own. Read, it is
 * konjir_list_my_agents_status's answer.
 */
export const agentsUri = (team: string, owner: string) => `konjir://agents/${encodeURIComponent(team)}/${encodeURIComponent(owner)}`;

/** The resource an event signals: the actor's agents' resource for an event about their agents alone, else their answers. */
export const uriOf = (e: InboxEvent) => (e.agents ? agentsUri(e.team, e.actor) : answersUri(e.team, e.actor));

/**
 * Every resource a session of `actor` in `team` may subscribe to: its own answers there, and its
 * own agents' resource (an agent's is never signalled, since an agent owns no agents).
 */
export const subscribableBy = (team: string, actor: string) => [answersUri(team, actor), agentsUri(team, actor)];
