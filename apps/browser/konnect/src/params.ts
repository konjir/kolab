import { defineParams } from '@sveltejs/kit/params';
import { isTeamName, type Kind } from '#lib/routes.ts';

/**
 * konnect's param matchers: a team is any name but the root's own addresses
 * (KONNECT_ROOT_ADDRESSES), and a conversation is a channel or a DM.
 */
export const params = defineParams({
  team: (p) => (isTeamName(p) ? p : undefined),
  // Typed as Kind, so a route's params.kind is one (a literal return widens to string).
  kind: (p): Kind | undefined => (p === 'channel' || p === 'dm' ? p : undefined),
});
