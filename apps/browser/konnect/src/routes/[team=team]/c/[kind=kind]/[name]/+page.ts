import { redirect } from '@sveltejs/kit';
import { agentConversationHref } from '#lib/routes.ts';
import type { PageLoad } from './$types';

/** How many times this page's data has been loaded in this tab: a link to the page itself reloads it (Kit 3). A test hook, on the page as data-loads. */
let loads = 0;

/**
 * The conversation's address; its messages are konnect's, read by the page through TanStack Query.
 * A DM's address with `?as=<agent>` was one of the person's agents' conversations, which has a
 * screen of its own under the agent: an address someone kept opens it there. A DM's address that
 * someone shared (a message's Share) names them too, with `?and=<member>`: the page takes whoever
 * opened it to that conversation as they have it.
 */
export const load: PageLoad = ({ params, url }) => {
  const as = url.searchParams.get('as');
  if (params.kind === 'dm' && as) redirect(307, agentConversationHref(params.team, as, params.name, { message: url.searchParams.get('message') ?? undefined }));
  return { kind: params.kind, name: params.name, message: url.searchParams.get('message'), and: params.kind === 'dm' ? url.searchParams.get('and') : null, loads: ++loads };
};
