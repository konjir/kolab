import { McpGuard, McpScopeGuard } from '@onivoro/server-mcp';

/**
 * A tool only a person can use (docs/plans/konnect-streamline.md, 1.7): for a session with the
 * `person` scope, a person's (KonjirAuth); hidden from, and refused to, an agent's session and the
 * break-glass token. A tool is one when konnect already refuses it to every agent: the
 * invitations; making, leaving, archiving and erasing a team; a person's own agents, sessions and
 * hosts; deleting an account; the push registrations and preferences; reading one's own agents'
 * conversations and answering their questions; and the like. Its refusal stays in konnect: this
 * only keeps it off an agent's list.
 */
export const PersonOnly = () => (target: object, key: string, descriptor: PropertyDescriptor) => {
  McpGuard(McpScopeGuard, { scopes: ['person'] })(target, key, descriptor);
};
